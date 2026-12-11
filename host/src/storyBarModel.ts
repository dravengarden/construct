import { createStateStore } from '@json-render/core';
import { type ArgTypeLite, isJson, type Json, type RuntimeSchema } from '../../shared/protocol';
import { type Bar, type BarItem, validateBar } from '../../shared/storyBar';

type Binding = Extract<BarItem, { bind: string }>;
type Group = 'args' | 'settings';
type Scalar = string | number | boolean;
type Target = { control: string | null; options?: Scalar[]; min?: number; max?: number; step?: number };
export type BarIdentity = { origin: string; buildId: string | null; storyId: string };
// The existing inline and overflow renderer is shared by the v1 store and
// the generation-scoped v2 store; neither wire format is translated.
export type StoryBarViewModel = Pick<
  StoryBarModel,
  'store' | 'configure' | 'enabled' | 'settingPending' | 'read' | 'writePath' | 'available' | 'press'
> & {
  options(bind: string): { value: Scalar | null; label: string }[];
};
const parseBind = (bind: string) => bind.split('.') as [Group, string];
const pointer = (key: string) => key.replaceAll('~', '~0').replaceAll('/', '~1');

export function defaultBar(schema: RuntimeSchema | null): Bar {
  const controls = (schema?.settings ?? [])
    .filter(
      (s) =>
        s.type === 'select' ||
        s.type === 'boolean' ||
        (s.type === 'number' && s.min !== undefined && s.max !== undefined),
    )
    .flatMap((s, i) => {
      const item = {
        id: `setting-${i}`,
        bind: `settings.${s.key}`,
        label: s.label.slice(0, 64),
        ...(s.type === 'select'
          ? { type: 'Segmented' }
          : s.type === 'boolean'
            ? { type: 'Toggle' }
            : { type: 'Stepper', min: s.min, max: s.max, step: s.step ?? 1 }),
      };
      const result = validateBar([{ id: 'bar', type: 'Bar', children: [item.id] }, item], '');
      return result.state === 'ok' ? result.bar.slice(1) : [];
    })
    .slice(0, 2);
  return [{ id: 'bar', type: 'Bar', children: controls.map((s) => s.id) }, ...controls];
}

export function visible(item: BarItem, read: (bind: string) => unknown): boolean {
  if (!('visibleWhen' in item) || !item.visibleWhen) return true;
  const condition = item.visibleWhen;
  const value = read(condition.bind);
  return 'eq' in condition ? value === condition.eq : value !== condition.neq;
}

const danger = (item: BarItem) => item.type === 'Action' && item.tone === 'danger';

export function barLayout(items: BarItem[], width: number, widths: ReadonlyMap<string, number>, overflow: number) {
  if (width < 160) return { collapsed: true, ids: [] as string[] };
  const candidates = items.filter(
    (item) => !('pin' in item && item.pin === 'menu') && !danger(item) && widths.has(item.id),
  );
  const weight = (item: BarItem) =>
    ('pin' in item && item.pin === 'bar' ? 0 : 10) + ('priority' in item ? (item.priority ?? 3) : 3);
  candidates.sort((a, b) => weight(a) - weight(b));
  let available = width - overflow;
  const selected = new Set<string>();
  for (const item of candidates) {
    const size = widths.get(item.id)!;
    if (size <= available) {
      available -= size;
      selected.add(item.id);
    }
  }
  return { collapsed: false, ids: items.filter((item) => selected.has(item.id)).map((item) => item.id) };
}

export class StoryBarModel {
  private state = createStateStore({});
  readonly store = {
    ...this.state,
    set: (path: string, value: unknown) => this.writePath(path, value),
    update: (updates: Record<string, unknown>) => {
      for (const [path, value] of Object.entries(updates)) this.store.set(path, value);
    },
  };
  private args: Record<string, ArgTypeLite> | null = null;
  private runtime: RuntimeSchema | null | undefined;
  private identity: BarIdentity | null = null;
  private generation = -1;
  private active: { bind: string; value: Json } | null = null;
  private waiting = new Map<string, { group: Group; key: string; item?: Binding; value: Json }>();
  private bindings = new Map<string, Binding>();

  constructor(
    private current: () => { identity: BarIdentity | null; generation: number },
    private send: (group: Group, key: string, value: Json) => void,
    private dispatch: (key: string) => void,
  ) {}

  reset() {
    this.identity = null;
    this.generation = -1;
    this.args = null;
    this.runtime = undefined;
    this.active = null;
    this.waiting.clear();
    this.state.update({ '/applied': {}, '/pending': {}, '/options': {}, '/ready': false });
  }

  ready(identity: BarIdentity, generation: number) {
    this.identity = identity;
    this.generation = generation;
    this.state.set('/ready', true);
  }

  configure(bar: Bar) {
    this.bindings = new Map(bar.flatMap((item) => ('bind' in item ? [[item.bind, item]] : [])));
  }

  writePath(path: string, value: unknown, item?: Binding) {
    const match = /^\/pending\/(args|settings)\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    if (!match) return;
    const bind = `${match[1]}.${match[2]}`;
    if (!item || item.bind === bind) this.write(item ?? this.bindings.get(bind), value);
  }

  get enabled() {
    const { identity, generation } = this.current();
    return (
      !!identity &&
      !!this.identity &&
      generation === this.generation &&
      this.args !== null &&
      this.runtime !== undefined &&
      identity.origin === this.identity.origin &&
      identity.buildId === this.identity.buildId &&
      identity.storyId === this.identity.storyId
    );
  }

  read(bind: string) {
    const [group, key] = parseBind(bind);
    const values = this.store.get(`/applied/${group}`) as Record<string, unknown> | undefined;
    return values && Object.hasOwn(values, key) ? values[key] : undefined;
  }

  options(bind: string): { value: Scalar; label: string }[] {
    return (this.store.get(`/options/${bind.replace('.', '/')}`) ?? []) as { value: Scalar; label: string }[];
  }

  story(args: Record<string, ArgTypeLite>, values: Record<string, Json>) {
    this.args = args;
    this.report('args', values, Object.entries(args));
  }

  settings(schema: RuntimeSchema | null, values: Record<string, Json>) {
    this.runtime = schema;
    const completed = this.active;
    this.active = null;
    this.report(
      'settings',
      values,
      (schema?.settings ?? []).map((setting) => [setting.key, setting]),
    );
    if (completed) this.drain();
  }

  get settingPending() {
    return this.active !== null;
  }

  settingsFailed() {
    this.active = null;
    this.waiting.clear();
    this.state.set('/pending/settings', {});
  }

  private report(group: Group, values: Record<string, Json>, targets: [string, { options?: Scalar[] }][]) {
    const options = Object.fromEntries(
      targets.map(([key, target]) => [key, target.options?.map((value) => ({ value, label: String(value) })) ?? []]),
    );
    this.state.update({ [`/applied/${group}`]: values, [`/options/${group}`]: options, [`/pending/${group}`]: {} });
  }

  private target(group: Group, key: string): Target | undefined {
    if (group === 'args') return this.args && Object.hasOwn(this.args, key) ? this.args[key] : undefined;
    const setting = this.runtime?.settings.find((s) => s.key === key);
    return setting && { ...setting, control: setting.type };
  }

  available(item: BarItem): boolean {
    if (item.type === 'Action') return this.enabled && !!this.runtime?.actions.some((a) => a.key === item.action);
    if (!('bind' in item)) return true;
    const target = this.target(...parseBind(item.bind));
    if (!this.enabled || !target) return false;
    if (item.type === 'Toggle') return target.control === 'boolean' && typeof this.read(item.bind) === 'boolean';
    if (item.type === 'Stepper')
      return (target.control === 'range' || target.control === 'number') && typeof this.read(item.bind) === 'number';
    return (target.control === 'select' || target.control === 'radio') && !!target.options?.length;
  }

  press(item: BarItem) {
    if (item.type === 'Action' && this.available(item) && visible(item, (bind) => this.read(bind)))
      this.action(item.action);
  }

  write(item: Binding | undefined, value: unknown) {
    if (!item || !this.available(item) || !visible(item, (bind) => this.read(bind))) return;
    const target = this.target(...parseBind(item.bind))!;
    let validated: Json;
    if (item.type === 'Stepper') {
      if (typeof value !== 'number' || !Number.isFinite(value)) return;
      const min = Math.max(item.min, target.min ?? item.min);
      const max = Math.min(item.max, target.max ?? item.max);
      if (min > max) return;
      const first = Math.ceil((min - item.min) / item.step - 1e-8);
      const last = Math.floor((max - item.min) / item.step + 1e-8);
      if (first > last) return;
      const steps = Math.min(last, Math.max(first, Math.round((value - item.min) / item.step)));
      validated = Number((item.min + steps * item.step).toPrecision(14));
      if (
        validated > max ||
        validated < min ||
        (target.step &&
          Math.abs(
            (validated - (target.min ?? 0)) / target.step - Math.round((validated - (target.min ?? 0)) / target.step),
          ) > 1e-8)
      )
        return;
    } else if (item.type === 'Toggle') {
      if (typeof value !== 'boolean') return;
      validated = value;
    } else {
      const option = target.options?.find((option) => option === value);
      if (option === undefined) return;
      validated = option;
    }
    this.submit(...parseBind(item.bind), validated, item);
  }

  action(key: string) {
    if (this.enabled && !this.active && this.runtime?.actions.some((a) => a.key === key)) this.dispatch(key);
  }

  legacy(group: Group, key: string, value: unknown) {
    const target = this.target(group, key);
    if (!this.enabled || !target || !isJson(value)) return;
    const { control, options, min, max, step } = target;
    if (options?.length) {
      if (!options.some((option) => option === value)) return;
    } else if (control === 'boolean') {
      if (typeof value !== 'boolean') return;
    } else if (control === 'number' || control === 'range') {
      if (typeof value !== 'number' || value < (min ?? -Infinity) || value > (max ?? Infinity)) return;
      if (step && Math.abs((value - (min ?? 0)) / step - Math.round((value - (min ?? 0)) / step)) > 1e-8) return;
    } else if ((control === 'text' || control === 'color') && typeof value !== 'string') return;
    this.submit(group, key, value);
  }

  private submit(group: Group, key: string, value: Json, item?: Binding) {
    const bind = `${group}.${key}`;
    if (group === 'settings' && this.active) {
      this.waiting.set(bind, { group, key, item, value });
    } else {
      if (group === 'settings') this.active = { bind, value };
      this.send(group, key, value);
    }
    this.state.set(`/pending/${group}/${pointer(key)}`, value);
  }

  private drain() {
    for (const [bind, next] of this.waiting) {
      this.waiting.delete(bind);
      if (next.item) this.write(next.item, next.value);
      else this.legacy(next.group, next.key, next.value);
      if (this.active) return;
    }
  }
}
