import type { Effect } from 'effect';
import type { Atom, AtomRegistry } from 'effect/reactivity';
import {
  type ActionTarget,
  acceptsSetting,
  actionSchema,
  type RuntimeControls,
  type Scalar,
  type SettingTarget,
  settingSchema,
} from './canvas-bridge';
import type { Frame } from './runtime';
import { BridgeError } from './wire';

type Registry = AtomRegistry.AtomRegistry;
type SelectTarget<A> = Omit<Extract<SettingTarget, { type: 'select' }>, 'options'> & {
  options: readonly A[];
};
// The atom determines the accepting value type, not the descriptor's
// options. An enum atom cannot accidentally become an arbitrary text box.
type TypedTarget<A> =
  | SelectTarget<A>
  | (boolean extends A ? Extract<SettingTarget, { type: 'boolean' }> : never)
  | (number extends A ? Extract<SettingTarget, { type: 'number' }> : never)
  | (string extends A ? Extract<SettingTarget, { type: 'text' }> : never);

class SettingBinding {
  constructor(
    readonly target: SettingTarget,
    readonly read: (registry: Registry) => Scalar,
    readonly write: (registry: Registry, value: Scalar) => void,
    readonly watch: (registry: Registry, callback: () => void) => () => void,
  ) {}
}
class ActionBinding {
  constructor(
    readonly target: ActionTarget,
    readonly run: (frame: Frame, signal: AbortSignal) => Promise<unknown>,
  ) {}
}
export interface ControlBindings {
  readonly settings?: readonly SettingBinding[];
  readonly actions?: readonly ActionBinding[];
}

export function bindSetting<A extends Scalar>(atom: Atom.Writable<A>, descriptor: TypedTarget<NoInfer<A>>) {
  const target = settingSchema.parse(descriptor);
  if (target.type === 'select') Object.freeze(target.options);
  return Object.freeze(
    new SettingBinding(
      Object.freeze(target),
      (registry) => registry.get(atom),
      (registry, value) => {
        if (!acceptsSetting(target, value)) throw new BridgeError('InvalidTarget', `Invalid setting: ${target.key}`);
        // Type erasure is confined to this validated scalar boundary.
        registry.set(atom, value as A);
      },
      (registry, callback) => registry.subscribe(atom, callback),
    ),
  );
}

export function bindAction<A, E, R>(
  descriptor: ActionTarget,
  operation: (registry: Registry) => Effect.Effect<A, E, R>,
) {
  const target = Object.freeze(actionSchema.parse(descriptor));
  return Object.freeze(
    new ActionBinding(target, (frame, signal) =>
      frame.runOperation(`action:${target.key}`, operation(frame.registry), signal),
    ),
  );
}

export function validateControls(bindings?: ControlBindings): ControlBindings | undefined {
  if (bindings === undefined) return;
  if (Reflect.ownKeys(bindings).some((key) => key !== 'settings' && key !== 'actions'))
    throw new BridgeError('InvalidTarget', 'Unknown Fixture control namespace');
  const settings = [...(bindings.settings ?? [])],
    actions = [...(bindings.actions ?? [])];
  if (
    settings.length > 64 ||
    actions.length > 64 ||
    settings.some((binding) => !(binding instanceof SettingBinding)) ||
    actions.some((binding) => !(binding instanceof ActionBinding)) ||
    new Set(settings.map((b) => b.target.key)).size !== settings.length ||
    new Set(actions.map((b) => b.target.key)).size !== actions.length
  )
    throw new BridgeError('InvalidTarget', 'Invalid or duplicate Fixture control binding');
  return Object.freeze({ settings: Object.freeze(settings), actions: Object.freeze(actions) });
}

export function mergeControls(levels: readonly (ControlBindings | undefined)[]) {
  const settings = new Map<string, SettingBinding>(),
    actions = new Map<string, ActionBinding>();
  for (const level of levels) {
    for (const binding of level?.settings ?? []) settings.set(binding.target.key, binding);
    for (const binding of level?.actions ?? []) actions.set(binding.target.key, binding);
  }
  if (settings.size > 64 || actions.size > 64)
    throw new BridgeError('InvalidTarget', 'Too many composed Frame controls');
  return { settings: [...settings.values()], actions: [...actions.values()] };
}
export type MergedControls = ReturnType<typeof mergeControls>;

export function frameControls(frame: Frame, bindings: MergedControls) {
  const { registry } = frame;
  const settings = new Map(bindings.settings.map((b) => [b.target.key, b])),
    actions = new Map(bindings.actions.map((b) => [b.target.key, b]));
  function snapshot(): RuntimeControls {
    const applied: RuntimeControls = {
      settings: [],
      actions: [...actions.values()].map((b) => b.target),
      appliedSettings: {},
    };
    for (const binding of settings.values()) {
      const value = binding.read(registry);
      // A local Model can invalidate its own target. Do not report a
      // fabricated value or keep an incompatible remote control enabled.
      if (!acceptsSetting(binding.target, value)) continue;
      applied.settings.push(binding.target);
      Object.defineProperty(applied.appliedSettings, binding.target.key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return applied;
  }
  return {
    snapshot,
    watch(callback: () => void) {
      const remove = [...settings.values()].map((binding) => binding.watch(registry, callback));
      return () => {
        for (const stop of remove) stop();
      };
    },
    write(key: string, value: Scalar) {
      const binding = settings.get(key);
      if (frame.disposed || !binding || !acceptsSetting(binding.target, binding.read(registry)))
        throw new BridgeError('InvalidTarget', `Setting target unavailable: ${key}`);
      binding.write(registry, value);
      if (!acceptsSetting(binding.target, binding.read(registry)))
        throw new BridgeError('InvalidAppliedState', `Setting returned an incompatible value: ${key}`);
    },
    invoke(key: string, signal: AbortSignal) {
      const binding = actions.get(key);
      if (frame.disposed || !binding || binding.target.enabled === false)
        throw new BridgeError('InvalidTarget', `Action target unavailable: ${key}`);
      return binding.run(frame, signal);
    },
  };
}
export type FrameControls = ReturnType<typeof frameControls>;
