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
  MissingService,
  overrideSelection,
  type PlayMode,
  RenderCause,
  resolveSelection,
  type ScriptHandle,
  type SlotSelection,
} from '@construct/core';
import { RegistryContext, scheduleTask, useAtomValue } from '@effect/atom-react';
import type { Decorator, StoryContext } from '@storybook/react';
import { Cause, Option } from 'effect';
import type { Atom } from 'effect/reactivity';
import { AsyncResult } from 'effect/reactivity';
import { Component, type ReactNode } from 'react';
import { STORY_RENDER_PHASE_CHANGED, STORY_UNCHANGED } from 'storybook/internal/core-events';
import { addons } from 'storybook/preview-api';
import { ScrollContext, ScrollRegistry } from './scroll';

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

// Expected domain errors remain ordinary AsyncResult view states. Missing
// service failures and defects are render failures with the full Effect Cause.
export function useConstructResult<A, E>(atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>) {
  const result = useAtomValue(atom);
  if (AsyncResult.isFailure(result)) {
    const error = Option.getOrUndefined(Cause.findErrorOption(result.cause));
    if (
      error instanceof MissingService ||
      result.cause.reasons.some(
        (r) => Cause.isDieReason(r) || (Cause.isFailReason(r) && r.error instanceof MissingService),
      )
    )
      throw new RenderCause(result.cause);
  }
  return result;
}

// The P2 renderer discovers the one actual preview hook associated with its
// provisioned environment; it never constructs a second app runtime.
const documentLifecycles = new WeakMap<FrameEnvironment, unknown>();
// One instance per document; no ambient Registry, no second runtime wrapper.
export function reactLifecycle<R, E>(
  app: Application<R, E>,
  env: FrameEnvironment,
  observe?: (binding: FrameBinding | undefined) => void,
) {
  let pending: MountBinding | undefined;
  let current: FrameBinding | undefined;
  let reportNative: (error: unknown) => void = () => {};
  function begin(binding: MountBinding) {
    if (pending) throw new Error('Concurrent portable mount in one document');
    pending = binding;
    return () => {
      if (pending === binding) pending = undefined;
    };
  }
  async function beforeEach(context: StoryContext) {
    const request = pending;
    const signal = request?.signal ?? context.abortSignal;
    signal.throwIfAborted();
    // Native Controls may re-render without draining story cleanup callbacks.
    // P1 does not claim in-place parity: never leave an earlier Registry live.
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
      onError: request?.onError ?? reportNative,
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
          <ScrollContext.Provider value={binding.scroll}>
            <Story />
          </ScrollContext.Provider>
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

  // Native Storybook drives its own actual hooks. The documented render-phase
  // events delimit the internal bounded pump; no duplicate portable lifecycle.
  // Pin this adapter with CSF 11.0.4 conformance.
  function nativeDriver(onError: (error: unknown) => void) {
    reportNative = onError;
    const channel = addons.getChannel();
    const phases = new Map<string, () => void>();
    const onPhase = ({ storyId, renderId, newPhase }: { storyId: string; renderId: number; newPhase: string }) => {
      const id = `${storyId}:${renderId}`;
      if (newPhase === 'finished' || newPhase === 'aborted') {
        phases.get(id)?.();
        phases.delete(id);
        return;
      }
      if (newPhase === 'preparing' || newPhase === 'loading') {
        if (newPhase === 'loading') env.resetCanvasEpoch();
        if (phases.has(id)) return;
        let finish!: () => void;
        const completion = new Promise<void>((resolve) => {
          finish = resolve;
        });
        phases.set(id, finish);
        void env.drive(completion, `native Storybook ${storyId}`).catch((error) => {
          phases.delete(id);
          onError(error);
        });
      }
    };
    const onUnchanged = (storyId: string) => {
      for (const [id, finish] of phases)
        if (id.startsWith(`${storyId}:`)) {
          finish();
          phases.delete(id);
        }
    };
    channel.on(STORY_RENDER_PHASE_CHANGED, onPhase);
    channel.on(STORY_UNCHANGED, onUnchanged);
    return () => {
      channel.off(STORY_RENDER_PHASE_CHANGED, onPhase);
      channel.off(STORY_UNCHANGED, onUnchanged);
      for (const finish of phases.values()) finish();
      phases.clear();
    };
  }
  const lifecycle = { begin, beforeEach, decorator, beforeAll, nativeDriver, current: () => current };
  if (isProvisionedEnvironment(env)) {
    if (documentLifecycles.has(env)) throw new Error('More than one Construct preview lifecycle in a document');
    documentLifecycles.set(env, lifecycle);
  }
  return lifecycle;
}
export type ReactLifecycle = ReturnType<typeof reactLifecycle>;
export function documentLifecycle(env: FrameEnvironment): ReactLifecycle {
  const lifecycle = documentLifecycles.get(env);
  if (!lifecycle) throw new Error('Preview did not bind its actual Construct lifecycle to the document environment');
  return lifecycle as ReactLifecycle;
}
