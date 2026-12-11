// v2 store: reports are observations, not acknowledgements. Pending edits
// never cross the exact ready Frame identity.
import { createStateStore } from '@json-render/core';
import { acceptsArg } from '../../../packages/construct-core/src/arg-targets';
import {
  acceptsSetting,
  type CanvasApplied,
  type RuntimeControls,
  type Scalar,
} from '../../../packages/construct-core/src/canvas-bridge';
import type { CanvasCommand } from '../../../packages/construct-core/src/canvas-client';
import { canonicalJson } from '../../../packages/construct-core/src/identity';
import type { Json } from '../../../packages/construct-core/src/wire';
import { type Bar, type BarItem, validateBar } from '../../../shared/storyBar';
import { visible } from '../storyBarModel';
import type { WidgetItem } from '../Widget';

type Binding = Extract<BarItem, { bind: string }>;
type ValueGroup = 'args' | 'settings';
type Live = {
  id: string;
  memberId: string;
  documentId: string;
  generation: number;
  state: CanvasApplied;
  busy: boolean;
};
type Write = { group: ValueGroup; key: string; value: Json; item?: Binding };
type Target = { control: string | null; options?: Scalar[]; min?: number; max?: number; step?: number };
const split = (binding: string) => binding.split('.') as [ValueGroup, string];

export function canvasDefaultBar(runtime?: RuntimeControls): Bar {
  const items = (runtime?.settings ?? [])
    .flatMap((s, i) => {
      const common = { id: `setting-${i}`, label: s.label.slice(0, 64), bind: `settings.${s.key}` };
      if (s.type === 'select') return [{ ...common, type: 'Segmented' }];
      if (s.type === 'boolean') return [{ ...common, type: 'Toggle' }];
      if (s.type === 'number' && s.min !== undefined && s.max !== undefined)
        return [{ ...common, type: 'Stepper', min: s.min, max: s.max, step: s.step ?? 1 }];
      return [];
    })
    .slice(0, 2);
  const result = validateBar([{ id: 'bar', type: 'Bar', children: items.map((i) => i.id) }, ...items], '');
  return result.state === 'ok' ? result.bar : [{ id: 'bar', type: 'Bar', children: [] }];
}
export function canvasWidgetItems(state?: CanvasApplied): WidgetItem[] {
  if (!state) return [];
  const runtime: WidgetItem[] = state.runtime.settings.map((s) => ({
    ...s,
    section: 'Runtime',
    id: `setting:${s.key}`,
    kind: 'setting',
    control: s.type,
    value: state.runtime.appliedSettings[s.key],
  }));
  const actions: WidgetItem[] = state.runtime.actions.map((a) => ({
    ...a,
    section: 'Actions',
    id: `action:${a.key}`,
    kind: 'action',
    control: 'button',
    disabled: a.enabled === false,
  }));
  const args: WidgetItem[] = Object.entries(state.argTargets).map(([key, t]) => ({
    ...t,
    key,
    label: t.name,
    section: 'Args',
    id: `arg:${key}`,
    kind: 'arg',
    value: state.args[key],
    control:
      t.control === 'radio'
        ? 'select'
        : t.control === 'range'
          ? 'number'
          : t.control === 'object' || t.control === null
            ? 'json'
            : t.control,
    disabled: t.control === null,
  }));
  return [...runtime, ...actions, ...args];
}

export class CanvasBarModel {
  private state = createStateStore({});
  readonly store = {
    ...this.state,
    set: (path: string, value: unknown) => this.writePath(path, value),
    update: (updates: Record<string, unknown>) => {
      for (const [path, value] of Object.entries(updates)) this.writePath(path, value);
    },
  };
  private target: Live | null = null;
  private signature = '';
  private argsLocked = false;
  setArgsLocked(locked: boolean) {
    if (this.argsLocked !== locked) {
      this.argsLocked = locked;
      this.state.set('/argsLocked', locked);
    }
  }
  private active: object | null = null;
  private waiting = new Map<string, Write>();
  private bindings = new Map<string, Binding>();

  constructor(
    private current: () => Live | null,
    private send: (target: Live, command: CanvasCommand) => Promise<unknown>,
    private status: (message: string) => void,
  ) {}
  sync(next: Live | null) {
    if (next?.id !== this.target?.id) {
      this.active = null;
      this.waiting.clear();
      this.status('');
      this.state.set('/pending', {});
    }
    this.target = next;
    const value = next?.state;
    const signature = canonicalJson([
      next?.id ?? null,
      next?.busy ?? false,
      value?.args ?? null,
      value?.argTargets ?? null,
      value?.runtime ?? null,
    ]);
    if (signature !== this.signature) {
      this.signature = signature;
      const options = (targets: Record<string, { options?: Scalar[] }>) =>
        Object.fromEntries(
          Object.entries(targets).map(([k, t]) => [k, t.options?.map((v) => ({ value: v, label: String(v) })) ?? []]),
        );
      this.state.update({
        '/ready': !!next,
        '/applied': { args: value?.args ?? {}, settings: value?.runtime.appliedSettings ?? {} },
        '/options': {
          args: options(value?.argTargets ?? {}),
          settings: options(
            Object.fromEntries(
              (value?.runtime.settings ?? []).map((s) => [
                s.key,
                { options: s.type === 'select' ? s.options : undefined },
              ]),
            ),
          ),
        },
        '/busy': next?.busy || !!this.active,
      });
    }
    if (!this.active && !next?.busy) this.drain();
  }
  get enabled() {
    return !!this.target && this.current()?.id === this.target.id;
  }
  get settingPending() {
    return !!this.active || !!this.target?.busy;
  }
  configure(bar: Bar) {
    this.bindings = new Map(bar.flatMap((item) => ('bind' in item ? [[item.bind, item]] : [])));
  }
  read(bind: string) {
    const [group, key] = split(bind);
    const values = group === 'args' ? this.target?.state.args : this.target?.state.runtime.appliedSettings;
    return values && Object.hasOwn(values, key) ? values[key] : undefined;
  }
  options(bind: string): { value: Scalar; label: string }[] {
    const target = this.liveTarget(...split(bind));
    return target?.options?.map((value) => ({ value, label: String(value) })) ?? [];
  }
  private liveTarget(group: ValueGroup, key: string): Target | undefined {
    const value = this.target?.state;
    if (!value) return;
    if (group === 'args') return Object.hasOwn(value.argTargets, key) ? value.argTargets[key] : undefined;
    const s = value.runtime.settings.find((s) => s.key === key);
    return s ? { ...s, control: s.type } : undefined;
  }
  available(item: BarItem) {
    if (item.type === 'Action')
      return (
        this.enabled && !!this.target?.state.runtime.actions.some((a) => a.key === item.action && a.enabled !== false)
      );
    if (!('bind' in item)) return true;
    if (this.argsLocked && item.bind.startsWith('args.')) return false;
    const t = this.liveTarget(...split(item.bind));
    if (!this.enabled || !t) return false;
    if (item.type === 'Toggle') return t.control === 'boolean' && typeof this.read(item.bind) === 'boolean';
    if (item.type === 'Stepper')
      return (t.control === 'number' || t.control === 'range') && typeof this.read(item.bind) === 'number';
    return (t.control === 'select' || t.control === 'radio') && !!t.options?.length;
  }
  private valid(group: ValueGroup, key: string, value: unknown): value is Json {
    if (!this.enabled || !this.target || (group === 'args' && this.argsLocked)) return false;
    const state = this.target.state;
    if (group === 'args') {
      const t = Object.hasOwn(state.argTargets, key) ? state.argTargets[key] : undefined;
      return !!t && acceptsArg(t, value);
    }
    const t = state.runtime.settings.find((s) => s.key === key);
    return !!t && acceptsSetting(t, value);
  }
  writePath(path: string, value: unknown, item?: Binding) {
    const matched = /^\/pending\/(args|settings)\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    if (!matched) return;
    const bind = `${matched[1]}.${matched[2]}`;
    const binding = item ?? this.bindings.get(bind);
    if (!binding || binding.bind !== bind || !this.available(binding) || !visible(binding, (b) => this.read(b))) return;
    const [group, key] = split(bind),
      t = this.liveTarget(group, key)!;
    let applied = value;
    if (binding.type === 'Stepper') {
      if (typeof value !== 'number' || !Number.isFinite(value)) return;
      const min = Math.max(binding.min, t.min ?? binding.min),
        max = Math.min(binding.max, t.max ?? binding.max);
      const first = Math.ceil((min - binding.min) / binding.step - 1e-8),
        last = Math.floor((max - binding.min) / binding.step + 1e-8);
      if (first > last) return;
      applied = Number(
        (
          binding.min +
          Math.max(first, Math.min(last, Math.round((value - binding.min) / binding.step))) * binding.step
        ).toPrecision(14),
      );
    }
    if (this.valid(group, key, applied)) this.submit({ group, key, value: applied, item: binding });
  }
  legacy(group: ValueGroup, key: string, value: unknown) {
    if (this.valid(group, key, value)) this.submit({ group, key, value });
  }
  private submit(write: Write) {
    if (!this.enabled) return;
    if (this.settingPending) {
      if (this.waiting.size < 128 || this.waiting.has(`${write.group}.${write.key}`))
        this.waiting.set(`${write.group}.${write.key}`, write);
      return;
    }
    this.dispatch(
      write.group === 'args'
        ? { type: 'updateArgs', args: { [write.key]: write.value } }
        : { type: 'setSetting', key: write.key, value: write.value as Scalar },
    );
  }
  press(item: BarItem) {
    if (item.type === 'Action' && this.available(item) && visible(item, (b) => this.read(b))) this.action(item.action);
  }
  action(key: string) {
    if (
      this.enabled &&
      !this.settingPending &&
      this.target?.state.runtime.actions.some((a) => a.key === key && a.enabled !== false)
    )
      this.dispatch({ type: 'invokeAction', action: key });
  }
  private dispatch(command: CanvasCommand) {
    const target = this.target;
    if (!target || !this.enabled || this.active || target.busy) return;
    const ticket = {};
    this.active = ticket;
    this.status('Applying…');
    this.state.set('/busy', true);
    void this.send(target, command)
      .then(
        () => {
          if (this.active === ticket && this.current()?.id === target.id) this.status('');
        },
        (error) => {
          if (this.active === ticket && this.current()?.id === target.id) this.status(String(error).slice(0, 1024));
        },
      )
      .finally(() => {
        if (this.active !== ticket) return;
        this.active = null;
        this.state.set('/busy', !!this.current()?.busy);
        if (this.current()?.id !== target.id) this.waiting.clear();
        else this.drain();
      });
  }
  private drain() {
    if (!this.enabled || this.settingPending) return;
    for (const [key, next] of this.waiting) {
      this.waiting.delete(key);
      if (next.item && (!this.available(next.item) || !visible(next.item, (b) => this.read(b)))) continue;
      if (this.valid(next.group, next.key, next.value)) this.submit(next);
      if (this.active) return;
    }
  }
}
export type CanvasControlTarget = Live;
