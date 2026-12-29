import {
  type Application,
  BridgeError,
  bindScript,
  collectControls,
  collectFixtures,
  createFrame,
  type FixtureSlot,
  type Frame,
  type FrameControls,
  type FrameEnvironment,
  frameControls,
  hasSceneContribution,
  initialSelection,
  isProvisionedEnvironment,
  overrideSelection,
  type PlayMode,
  resolveSelection,
  type ScriptHandle,
  type SlotSelection,
  STORY_PROBE,
  type StoryProbe,
} from '@construct/core';
import { ScrollSurfaceContext } from '@construct/runtime/react';
import { RegistryContext, scheduleTask } from '@effect/atom-react';
import { Component, type ReactNode } from 'react';
import { ScrollRegistry } from './scroll';
import type { Decorator, StoryContext } from './story';

const frameKey = Symbol('construct/frame-binding');

export interface FrameBinding {
  readonly frame: Frame;
  readonly slots: readonly FixtureSlot[];
  readonly selection: readonly SlotSelection[];
  readonly controls: FrameControls;
  readonly scroll: ScrollRegistry;
  readonly context: StoryContext;
  readonly onError: (error: unknown) => void;
  script?: ScriptHandle;
}
export interface MountBinding {
  readonly mode: PlayMode;
  readonly fixture?: string;
  readonly selection?: readonly SlotSelection[];
  readonly selectionOverrides?: readonly SlotSelection[];
  readonly requireScene?: boolean;
  readonly signal: AbortSignal;
  readonly onFrame: (binding: FrameBinding) => void;
  readonly onError: (error: unknown) => void;
}
class Boundary extends Component<{ children: ReactNode; onError: (error: unknown) => void }, { error?: unknown }> {
  state: { error?: unknown } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  componentDidCatch(error: unknown) {
    this.props.onError(error);
  }
  render() {
    if (this.state.error !== undefined) {
      const error = this.state.error;
      return (
        <div role="alert" data-construct-render-error>
          {error instanceof Error ? error.message : String(error)}
        </div>
      );
    }
    return this.props.children;
  }
}

// The P2 renderer discovers the one actual preview hook associated with its
// provisioned environment; it never constructs a second app runtime.
const documentLifecycles = new WeakMap<FrameEnvironment, unknown>();
let installed: { readonly env: FrameEnvironment; readonly lifecycle: unknown } | undefined;
// One instance per document; no ambient Registry, no second runtime wrapper.
export function reactLifecycle<R, E>(
  app: Application<R, E>,
  env: FrameEnvironment,
  observe?: (binding: FrameBinding | undefined) => void,
) {
  let pending: MountBinding | undefined;
  let current: FrameBinding | undefined;
  const probe: StoryProbe = {
    busy: () => (current ? [...current.frame.work.busy(), ...current.frame.pendingAtoms()] : []),
    missing: () => current?.frame.missing() ?? [],
  };
  Reflect.set(globalThis, STORY_PROBE, probe);
  function begin(binding: MountBinding) {
    if (pending) throw new Error('Concurrent mount in one document');
    pending = binding;
    return () => {
      if (pending === binding) pending = undefined;
    };
  }
  async function beforeEach(context: StoryContext) {
    const request = pending;
    const signal = request?.signal ?? context.abortSignal;
    signal.throwIfAborted();
    // Never leave an earlier Registry live.
    if (current) {
      await env.drive(current.frame.dispose(), 'previous Frame cleanup');
      current = undefined;
    }
    signal.throwIfAborted();
    if (request?.requireScene && !hasSceneContribution(context.loaded))
      throw new BridgeError('InvalidFlowScene', 'Flow requires an actual scene() loader contribution');
    const slots = collectFixtures(context.loaded);
    const controls = collectControls(context.loaded);
    const selected = overrideSelection(
      request?.selection ?? initialSelection(slots, request?.fixture),
      request?.selectionOverrides,
    );
    const resolved = resolveSelection(slots, selected);
    const frame = createFrame(app, { ...resolved, clock: env.effectClock, scheduleTask });
    // The Frame type is erased only here, after typed Model/Layer construction.
    const binding: FrameBinding = {
      frame,
      slots,
      selection: resolved.selection,
      controls: frameControls(frame, controls),
      scroll: new ScrollRegistry(),
      context,
      onError: request?.onError ?? reportError,
    };
    current = binding;
    env.observeRoot(context.canvasElement);
    Reflect.set(context.loaded, frameKey, binding);
    bindScript(context.loaded, {
      mode: request?.mode ?? 'auto',
      signal,
      awaitIdle: (commandSignal) =>
        env.awaitIdle(context.canvasElement, () => frame, undefined, commandSignal ?? signal),
      bind: (runner) => {
        binding.script = runner;
      },
    });
    request?.onFrame(binding);
    observe?.(binding);
    // Hold synchronous setting atoms for this Frame lifetime, including
    // settings not currently consumed by a visible Connector.
    const unsubscribe = binding.controls.watch(() => undefined);
    return async () => {
      unsubscribe();
      binding.scroll.dispose();
      await env.drive(frame.dispose(), 'Frame Scope cleanup');
      if (current === binding) {
        current = undefined;
        env.observeRoot(undefined);
        observe?.(undefined);
      }
    };
  }
  const decorator: Decorator = (Story, context) => {
    const binding = Reflect.get(context.loaded, frameKey) as FrameBinding | undefined;
    if (!binding) throw new Error('Construct preview lifecycle did not bind a Frame');
    return (
      <RegistryContext.Provider value={binding.frame.registry}>
        <Boundary onError={binding.onError}>
          <ScrollSurfaceContext.Provider value={binding.scroll}>
            <Story />
          </ScrollSurfaceContext.Provider>
        </Boundary>
      </RegistryContext.Provider>
    );
  };

  // Document setup/release are not part of an individual story cleanup.
  function beforeAll(setup: () => void | (() => void | Promise<void>) | Promise<void | (() => void | Promise<void>)>) {
    return async () => {
      const release = await env.drive(Promise.resolve().then(setup), 'beforeAll');
      let closing: Promise<void> | undefined;
      return () =>
        (closing ??= env.drive(
          Promise.resolve().then(() => release?.()),
          'beforeAll release',
        ));
    };
  }

  const lifecycle = { begin, beforeEach, decorator, beforeAll, current: () => current };
  if (isProvisionedEnvironment(env)) {
    if (documentLifecycles.has(env)) throw new Error('More than one Construct preview lifecycle in a document');
    documentLifecycles.set(env, lifecycle);
  }
  installed = { env, lifecycle };
  return lifecycle;
}
export type ReactLifecycle = ReturnType<typeof reactLifecycle>;
// A page of a built site has no Host to provision its environment: the
// preview's own prelude installs it, and this is the lifecycle bound to it. A
// preview without one shows its Stories on the real clock.
export function installedLifecycle():
  | { readonly env: FrameEnvironment; readonly lifecycle: ReactLifecycle }
  | undefined {
  return installed as { readonly env: FrameEnvironment; readonly lifecycle: ReactLifecycle } | undefined;
}
export function documentLifecycle(env: FrameEnvironment): ReactLifecycle {
  const lifecycle = documentLifecycles.get(env);
  if (!lifecycle) throw new Error('Preview did not bind its actual Construct lifecycle to the document environment');
  return lifecycle as ReactLifecycle;
}
