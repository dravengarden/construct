import {
  type AppliedState,
  appliedSchema,
  BRIDGE_PROTOCOL,
  BridgeError,
  type BridgeEvent,
  type BridgeRequest,
  boundedJson,
  describeFailure,
  type FrameEnvironment,
  fixtureDescriptors,
  isScriptPlay,
  type JsonRecord,
  type MountAssignment,
  record,
  scriptLength,
  selectFixture,
} from '@construct/core';
import { acceptsArg, argTargets } from '@construct/core/arg-targets';
import type { CanvasMountAssignment } from '@construct/core/assignment';
import type { CanvasRequest } from '@construct/core/canvas-bridge';
import { canonicalJson } from '@construct/core/identity';
import { composeStory, type Meta, type ReactRenderer } from '@storybook/react';
import { createElement } from 'react';
import type { Args, StoryAnnotationsOrFn } from 'storybook/internal/types';
import { composeStory as composeCoreStory } from 'storybook/preview-api';
import type { RendererKeyboard } from './keyboard';
import type { FrameBinding, ReactLifecycle } from './lifecycle';
import type { ScrollPosition } from './scroll';

type Cleanup = () => unknown;
export interface StoryFactory {
  readonly input: unknown;
  readonly meta: { readonly input: unknown };
}
type PreviewFactory = {
  readonly composed: { readonly beforeAll?: () => unknown };
};
export interface DocumentOptions {
  readonly documentId: string;
  readonly root: HTMLElement;
  readonly env: FrameEnvironment;
  readonly lifecycle: ReactLifecycle;
  readonly preview: PreviewFactory;
  readonly stories: Readonly<Record<string, StoryFactory>>;
  readonly emit: (event: BridgeEvent) => void;
  // A caller may allow same-graph interactive reuse only after its reset
  // path has been conformance-tested. Capture always needs a new document.
  readonly reuseInteractive?: boolean;
  readonly runtimeControls?: boolean;
  readonly canvasAssignment?: boolean;
  readonly flowRole?: 'nonterminal' | 'terminal';
  readonly keyboard?: RendererKeyboard;
  readonly onScrollApplied?: (generation: number, requestId: string, position: ScrollPosition) => void;
}
export interface MountedFrame {
  readonly generation: number;
  update(
    args: JsonRecord,
  ): Promise<
    | { kind: 'reset'; frame: MountedFrame; state: AppliedState }
    | { kind: 'fresh-document'; assignment: MountAssignment }
  >;
  unmount(): Promise<void>;
}
type Composed = ReturnType<typeof composeStory>;
type SessionRequest =
  | BridgeRequest
  | Extract<CanvasRequest, { type: 'mountFrame' | 'setSetting' | 'invokeAction' | 'setKeyboard' | 'setScroll' }>;
type Generation = {
  readonly id: number;
  readonly assignment: CanvasMountAssignment;
  readonly controller: AbortController;
  status: 'loading' | 'ready' | 'retiring' | 'disposed' | 'failed';
  composed: Composed;
  args: JsonRecord;
  globals: JsonRecord;
  binding?: FrameBinding;
  rawRun?: Promise<void>;
  rawScript?: Promise<unknown>;
  mountWork?: Promise<void>;
  operation?: Promise<unknown>;
  teardown?: Promise<void>;
  error?: unknown;
  frameAcknowledged?: boolean;
  scroll?: ScrollPosition;
};
function fail(tag: string, message: string): never {
  throw new BridgeError(tag, message);
}
function aborted(g: Generation) {
  if (g.controller.signal.aborted || g.status === 'retiring' || g.status === 'disposed')
    fail('Cancelled', 'Frame generation retired');
}

function validateArgs(story: Composed, current: JsonRecord, patch: JsonRecord) {
  record(patch);
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(current, key) && !Object.hasOwn(story.argTypes, key))
      fail('InvalidTarget', `Unknown arg: ${key}`);
    // A callback or an element is the Story's own; JSON cannot replace it.
    if (!Object.hasOwn(current, key) && story.args[key] !== undefined)
      fail('InvalidTarget', `Arg is not JSON data: ${key}`);
    const arg = story.argTypes[key];
    const name = arg?.type && typeof arg.type === 'object' ? Reflect.get(arg.type, 'name') : undefined;
    const old = current[key];
    const expected =
      typeof name === 'string' && ['number', 'string', 'boolean', 'object', 'array'].includes(name)
        ? name
        : Array.isArray(old)
          ? 'array'
          : old === null || old === undefined
            ? undefined
            : typeof old;
    if (
      value !== null &&
      expected &&
      (expected === 'array'
        ? !Array.isArray(value)
        : expected === 'object'
          ? typeof value !== 'object' || Array.isArray(value)
          : typeof value !== expected)
    )
      fail('InvalidTarget', `Invalid arg type: ${key}`);
    if (value === null && expected && old !== null) fail('InvalidTarget', `Unexpected null arg: ${key}`);
    if (
      Array.isArray(arg?.options) &&
      !arg.options.some((option: unknown) => JSON.stringify(option) === JSON.stringify(value))
    )
      fail('InvalidTarget', `Arg outside options: ${key}`);
    if (typeof value === 'number' && typeof arg?.control === 'object' && arg.control) {
      const min = Reflect.get(arg.control, 'min'),
        max = Reflect.get(arg.control, 'max'),
        step = Reflect.get(arg.control, 'step');
      if ((typeof min === 'number' && value < min) || (typeof max === 'number' && value > max))
        fail('InvalidTarget', `Arg outside range: ${key}`);
      if (
        typeof step === 'number' &&
        step > 0 &&
        Math.abs(
          (value - (typeof min === 'number' ? min : 0)) / step -
            Math.round((value - (typeof min === 'number' ? min : 0)) / step),
        ) > 1e-8
      )
        fail('InvalidTarget', `Arg outside step: ${key}`);
    }
  }
  return record({ ...current, ...patch });
}

// Storybook's own default globals include optional undefined fields (e.g.
// backgrounds.value). Keep the actual lifecycle context intact; on the JSON
// wire absence is represented by omitting undefined object properties.
function wireRecord(value: unknown): JsonRecord {
  return record(omitUndefined(value));
}
function omitUndefined(value: unknown): unknown {
  const stack = new Set<object>();
  function omit(v: unknown, depth: number): unknown {
    if (depth > 16) fail('InvalidInput', 'Storybook metadata nesting exceeds protocol limit');
    if (v === null || typeof v !== 'object') return v;
    if (stack.has(v)) fail('InvalidInput', 'Cyclic Storybook metadata');
    stack.add(v);
    try {
      if (Array.isArray(v)) return v.map((item) => omit(item, depth + 1));
      if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null)
        fail('InvalidInput', 'Non-JSON Storybook metadata');
      return Object.fromEntries(
        Object.entries(v)
          .filter(([, x]) => x !== undefined)
          .map(([key, x]) => [key, omit(x, depth + 1)]),
      );
    } finally {
      stack.delete(v);
    }
  }
  return omit(value, 0);
}
// Native args may hold callbacks and elements. The Story renders with them;
// the wire state lists the args that are bounded JSON data.
function wireArgs(args: Args): JsonRecord {
  return record(
    Object.fromEntries(
      Object.entries(args).flatMap(([key, value]) => {
        if (value === undefined) return [];
        try {
          const data = omitUndefined(value);
          return boundedJson(data) ? [[key, data]] : [];
        } catch {
          return [];
        }
      }),
    ),
  );
}

// Storybook 11.0.4's public portable run() owns a document/module-scoped
// cleanup list. Its load() drains the list, but there is no unmount handle.
// Use an empty core story with no project/story hooks, never mount it.
// Native vs portable conformance pins this temporary cleanup adapter.
function cleanupAdapter() {
  return composeCoreStory<ReactRenderer>(
    { render: () => createElement('div') },
    { title: 'Construct cleanup' },
    {},
    {},
  );
}

export function createDocumentSession(options: DocumentOptions) {
  const { root, env, lifecycle, preview, stories, documentId } = options;
  const envelope = { protocol: BRIDGE_PROTOCOL, documentId };
  const empty = cleanupAdapter();
  let beforeAllRaw: Promise<unknown> | undefined;
  let release: Cleanup | undefined;
  let next = 0;
  let current: Generation | undefined;
  let busy: string | undefined;
  let closing: Promise<void> | undefined;
  let failed = false;
  let transition: { cancelled: boolean } | undefined;
  const receipts = new Map<string, { fingerprint: string; response: Promise<BridgeEvent> }>();

  async function ensureDocument() {
    beforeAllRaw ??= Promise.resolve()
      .then(() => preview.composed.beforeAll?.())
      .then((value) => {
        if (typeof value === 'function') release = () => Reflect.apply(value, undefined, []);
        return value;
      });
    await env.drive(beforeAllRaw, 'document beforeAll');
  }
  function state(g: Generation): AppliedState {
    if (!g.binding) fail('NotReady', 'Frame binding not installed');
    const script = g.binding.script?.state();
    const result = {
      story: g.assignment.story,
      args: g.args,
      globals: g.globals,
      selection: g.binding.selection.map((s) => ({ ...s })),
      fixtures: fixtureDescriptors(g.binding.slots),
      script: script
        ? {
            cursor: script.cursor,
            total: script.total,
            busy: script.busy,
            ...(script.error ? { error: script.error } : {}),
          }
        : null,
      clock: env.time(),
    };
    if (!boundedJson(result) || !appliedSchema.safeParse(result).success)
      fail('InvalidInput', 'Applied state exceeds protocol bounds');
    return result;
  }
  function controlState() {
    if (!current?.binding) return;
    return {
      argTargets: argTargets(current.composed.argTypes, current.args),
      runtime: current.binding.controls.snapshot(),
    };
  }
  function renderError(g: Generation, error: unknown) {
    if (current !== g || g.status === 'retiring' || g.status === 'disposed' || g.controller.signal.aborted) return;
    if (g.error === undefined)
      options.emit({ ...envelope, type: 'render-error', generation: g.id, error: describeFailure(error) });
    g.error = error;
  }
  function compose(assignment: CanvasMountAssignment) {
    const story = Object.hasOwn(stories, assignment.story) ? stories[assignment.story] : undefined;
    if (!story) fail('InvalidTarget', `Unknown Story: ${assignment.story}`);
    // Use actual portable composition to determine whether play exists.
    // In pinned CSF 4, story play takes precedence over component meta play.
    const rawPlay = Reflect.get(story.input as object, 'play') ?? Reflect.get(story.meta.input as object, 'play');
    const composed = composeStory(
      story.input as StoryAnnotationsOrFn<ReactRenderer, Args>,
      story.meta.input as Meta<Args>,
      undefined,
      assignment.story,
    );
    if (options.flowRole) {
      if (!composed.tags.includes('scene')) fail('InvalidFlowScene', 'Flow member must be a Scene');
      const length = scriptLength(rawPlay);
      if (options.flowRole === 'nonterminal' && (!composed.play || length === null || length === 0))
        fail('InvalidFlowScript', 'Nonterminal Flow Scene requires a nonempty typed Script');
      if (options.flowRole === 'terminal' && composed.play && length === null)
        fail('InvalidFlowScript', 'Terminal Flow Scene cannot contain arbitrary play');
      // This exact negative admission carries no generation, loaders or
      // acquisitions. Host may close it and explicitly admit normal mode.
      if (options.flowRole === 'terminal' && !composed.play && assignment.playMode === 'controlled')
        fail('FlowTerminalNoPlay', 'Terminal has no play; normal mount required');
    }
    if (assignment.playMode === 'controlled' && !isScriptPlay(rawPlay))
      fail('InvalidMode', 'Script-controlled mount requires a typed Script play');
    return composed;
  }

  async function mountGeneration(assignment: CanvasMountAssignment): Promise<Generation> {
    if (closing || failed) fail('DocumentClosed', 'Document cannot mount');
    if (current && current.status !== 'disposed') fail('Busy', 'Previous Frame still owns the document');
    if (next > 0 && (env.options.mode === 'capture' || !options.reuseInteractive))
      fail('RemountRequired', 'Fresh document required');
    if (assignment.selectionOverrides && !options.canvasAssignment)
      fail('UnsupportedFeature', 'Group assignment unavailable');
    const composed = compose(assignment);
    const args = validateArgs(composed, wireArgs(composed.args), assignment.args ?? {});
    const actualGlobals = { ...composed.globals, ...assignment.globals };
    const globals = wireRecord(actualGlobals);
    const g: Generation = {
      id: ++next,
      assignment,
      controller: new AbortController(),
      status: 'loading',
      composed,
      args,
      globals,
    };
    current = g;
    options.emit({ ...envelope, type: 'mounting', generation: g.id });
    g.mountWork = (async () => {
      await ensureDocument();
      aborted(g);
      await options.keyboard?.reset(g.controller.signal);
      aborted(g);
      env.resetCanvasEpoch();
      const end = lifecycle.begin({
        mode: assignment.playMode,
        fixture: assignment.fixture,
        selection: assignment.selection,
        selectionOverrides: assignment.selectionOverrides,
        requireScene: !!options.flowRole,
        signal: g.controller.signal,
        onFrame: (binding) => {
          g.binding = binding;
        },
        onError: (error) => renderError(g, error),
      });
      try {
        g.rawRun = composed.run({
          canvasElement: root,
          args: { ...composed.args, ...args },
          globals: actualGlobals,
          abortSignal: g.controller.signal,
        });
        await env.drive(g.rawRun, 'portable lifecycle');
        aborted(g);
        await env.awaitIdle(root, () => g.binding?.frame, undefined, g.controller.signal);
        aborted(g);
        if (g.error !== undefined) throw g.error;
        if (options.flowRole === 'nonterminal' && (!g.binding?.script || g.binding.script.state().total === 0))
          fail('InvalidFlowScript', 'Nonterminal Flow did not bind its actual typed Script');
        if (assignment.playMode === 'controlled' && !g.binding?.script)
          fail('InvalidMode', 'Controlled mount did not bind a typed Script');
        g.status = 'ready';
        options.emit({ ...envelope, type: 'ready', generation: g.id, state: state(g) });
      } finally {
        end();
      }
    })();
    try {
      await g.mountWork;
      return g;
    } catch (error) {
      if (!g.controller.signal.aborted) {
        g.status = 'failed';
        failed = true;
        renderError(g, error);
      }
      throw error;
    }
  }

  // A generation owns loader/play/update work, not the document beforeAll.
  // Wait for raw promises as well as driver wrappers (a timeout does not
  // establish settlement of an uncooperative loader).
  function unmount(g: Generation): Promise<void> {
    if (g.teardown) return g.teardown;
    g.status = 'retiring';
    g.controller.abort();
    g.teardown = (async () => {
      try {
        await env.drive(
          Promise.allSettled([g.mountWork, g.operation].filter((p): p is Promise<unknown> => p !== undefined)),
          'cancel generation work',
        );
        if (g.rawRun) await env.drive(Promise.allSettled([g.rawRun]), 'settle raw lifecycle');
        if (g.rawScript) await env.drive(Promise.allSettled([g.rawScript]), 'settle raw Script');
        await env.drive(empty.load(), 'portable story teardown');
        // Also handles a Frame created before a hook could register cleanup.
        if (g.binding) await env.drive(g.binding.frame.dispose(), 'Frame teardown');
        g.status = 'disposed';
      } catch (error) {
        g.status = 'failed';
        failed = true;
        throw error;
      }
    })();
    return g.teardown;
  }
  function cancelTransition() {
    if (transition) transition.cancelled = true;
  }
  async function runtimeCommand(
    g: Generation,
    request: Extract<CanvasRequest, { type: 'setSetting' | 'invokeAction' }>,
  ) {
    if (!options.runtimeControls || !g.binding) fail('UnsupportedFeature', 'Runtime controls unavailable');
    const controls = g.binding.controls;
    const command = new AbortController();
    const signal = AbortSignal.any([command.signal, g.controller.signal]);
    let settled = false;
    const raw = Promise.resolve().then(async () => {
      signal.throwIfAborted();
      if (request.type === 'setSetting') controls.write(request.key, request.value);
      else await controls.invoke(request.action, signal);
    });
    void raw.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    let problem: unknown,
      operationFailed = false;
    try {
      await env.drive(raw, 'Frame control');
    } catch (error) {
      problem = error;
      operationFailed = true;
      if (!settled) {
        command.abort();
        try {
          await env.drive(Promise.allSettled([raw]), 'cancel control');
        } catch (failure) {
          renderError(g, failure);
          failed = true;
          g.status = 'failed';
          throw failure;
        }
      }
    }
    // An operation may change a Model and still fail. Await its finite
    // effects and report the actual state, never fabricate a rollback.
    try {
      await env.awaitIdle(root, () => g.binding?.frame, undefined, g.controller.signal);
    } catch (error) {
      if (!g.controller.signal.aborted) {
        renderError(g, error);
        failed = true;
        g.status = 'failed';
      }
      throw error;
    }
    if (operationFailed) throw problem;
    if (request.type === 'setSetting' && !Object.hasOwn(controls.snapshot().appliedSettings, request.key))
      fail('InvalidAppliedState', 'Setting is not compatible after idle');
  }
  function closeDocument(): Promise<void> {
    if (closing) return closing;
    cancelTransition();
    closing = (async () => {
      if (current) await unmount(current);
      if (beforeAllRaw) await env.drive(beforeAllRaw, 'settle document setup');
      if (release) {
        const cleanup = release;
        release = undefined;
        await env.drive(Promise.resolve().then(cleanup), 'document release');
      }
      options.keyboard?.dispose();
      env.uninstall();
    })().catch((error) => {
      failed = true;
      throw error;
    });
    return closing;
  }

  function replacementAssignment(
    g: Generation,
    args: JsonRecord,
    selection: MountAssignment['selection'],
  ): MountAssignment {
    return {
      story: g.assignment.story,
      args,
      globals: g.globals,
      playMode: g.assignment.playMode,
      ...(selection ? { selection } : {}),
    };
  }
  async function replace(g: Generation, assignment: MountAssignment, requestId: string): Promise<BridgeEvent> {
    aborted(g);
    g.status = 'retiring';
    if (env.options.mode === 'capture' || !options.reuseInteractive)
      return { ...envelope, type: 'remount-required', requestId, generation: g.id, assignment };
    const operation = { cancelled: false };
    transition = operation;
    try {
      await unmount(g);
      if (operation.cancelled || closing) fail('Cancelled', 'Replacement cancelled');
      const successor = await mountGeneration(assignment);
      if (operation.cancelled || closing || successor.controller.signal.aborted)
        fail('Cancelled', 'Replacement cancelled');
      return {
        ...envelope,
        type: 'applied',
        requestId,
        generation: g.id,
        appliedGeneration: successor.id,
        state: state(successor),
      };
    } finally {
      if (transition === operation) transition = undefined;
    }
  }

  async function execute(request: SessionRequest): Promise<BridgeEvent> {
    const base = { ...envelope, requestId: request.requestId };
    const addressed = 'generation' in request ? request.generation : undefined;
    try {
      if (request.documentId !== documentId) fail('StaleDocument', 'Document identity mismatch');
      if (request.type === 'dispose') {
        if (request.scope === 'document') {
          await closeDocument();
          return { ...base, type: 'disposed', scope: 'document' };
        }
        if (current?.id !== request.generation) {
          fail('StaleGeneration', 'Frame generation mismatch');
        }
        cancelTransition();
        const retiring = current;
        await unmount(retiring);
        retiring.frameAcknowledged = true;
        return { ...base, type: 'disposed', scope: 'frame', generation: request.generation };
      }
      if (closing || failed) fail('DocumentClosed', 'Document is closing or failed');
      const g = current;
      if (!g || g.id !== request.generation) fail('StaleGeneration', 'Frame generation mismatch');
      if (request.type === 'mountFrame') {
        if (!options.reuseInteractive || env.options.mode !== 'canvas')
          fail('UnsupportedFeature', 'Interactive same-document reset is unavailable');
        if (g.status !== 'disposed' || !g.frameAcknowledged || busy !== undefined || transition)
          fail('NotReady', 'A successful Frame dispose ACK is required');
        if (
          request.assignment.story !== g.assignment.story ||
          canonicalJson(request.assignment.globals ?? {}) !== canonicalJson(g.assignment.globals ?? {})
        )
          fail('InvalidTarget', 'New document required for a different graph or globals');
        const operation = { cancelled: false };
        transition = operation;
        busy = request.requestId;
        try {
          const successor = await mountGeneration(request.assignment);
          if (operation.cancelled || closing || successor.controller.signal.aborted)
            fail('Cancelled', 'Mount transition retired');
          return {
            ...base,
            type: 'applied',
            generation: g.id,
            appliedGeneration: successor.id,
            state: state(successor),
          };
        } finally {
          if (transition === operation) transition = undefined;
          if (busy === request.requestId) busy = undefined;
        }
      }
      if (g.status !== 'ready') fail('NotReady', 'Frame is not ready');
      if (busy !== undefined) fail('Busy', 'Another command is in flight');
      busy = request.requestId;
      try {
        if (!g.binding) fail('NotReady', 'Frame has no binding');
        const selected = g.binding.selection.map((s) => ({ ...s }));
        switch (request.type) {
          case 'updateArgs':
            if (options.runtimeControls) {
              const targets = argTargets(g.composed.argTypes, g.args);
              for (const [key, value] of Object.entries(request.args)) {
                if (!Object.hasOwn(targets, key) || !acceptsArg(targets[key]!, value))
                  fail('InvalidTarget', `Arg control unavailable or incompatible: ${key}`);
              }
            }
            return await replace(
              g,
              replacementAssignment(g, validateArgs(g.composed, g.args, request.args), selected),
              request.requestId,
            );
          case 'setFixture':
          case 'setLatency':
          case 'injectFailure': {
            const result = selectFixture(g.binding.slots, selected, request);
            return await replace(
              g,
              replacementAssignment(
                g,
                g.args,
                result.selection.map((s) => ({ ...s })),
              ),
              request.requestId,
            );
          }
          case 'resetScript':
            if (g.assignment.playMode !== 'controlled' || !g.binding.script)
              fail('InvalidMode', 'Manual Script requires controlled mode');
            return await replace(g, replacementAssignment(g, g.args, selected), request.requestId);
          case 'runScript':
          case 'stepScript': {
            if (g.assignment.playMode !== 'controlled' || !g.binding.script)
              fail('InvalidMode', 'Manual Script requires controlled mode');
            const command = new AbortController();
            const raw =
              request.type === 'runScript'
                ? g.binding.script.run(command.signal)
                : g.binding.script.step(command.signal);
            g.rawScript = raw;
            // A timed-out step must not continue into a successor or
            // publish a late cursor. Settle cooperative abort under the
            // same bounded driver; uncooperative work fails the slot.
            g.operation = (async () => {
              try {
                await env.drive(raw, 'Script command');
              } catch (error) {
                command.abort();
                try {
                  await env.drive(Promise.allSettled([raw]), 'cancel Script command');
                } catch (failure) {
                  renderError(g, failure);
                  failed = true;
                  g.status = 'failed';
                  throw failure;
                }
                throw error;
              }
            })();
            await g.operation;
            break;
          }
          case 'setSetting':
          case 'invokeAction':
            g.operation = runtimeCommand(g, request);
            await g.operation;
            break;
          case 'setScroll': {
            if (!options.onScrollApplied || !g.binding) fail('UnsupportedFeature', 'Scroll sync unavailable');
            const surface = { surface: request.surface, x: request.x, y: request.y };
            const scroll = g.binding.scroll;
            g.operation = scroll
              .apply(surface, env, g.controller.signal, () =>
                env.awaitIdle(root, () => g.binding?.frame, undefined, g.controller.signal),
              )
              .then((applied) => {
                g.scroll = applied;
                options.onScrollApplied?.(g.id, request.requestId, applied);
              });
            await g.operation;
            break;
          }
          case 'setKeyboard': {
            if (!options.keyboard) fail('UnsupportedFeature', 'Keyboard unavailable');
            const keyboard = options.keyboard;
            g.operation = (async () => {
              await keyboard.apply(request.layout, request.heightOverride, g.controller.signal);
              try {
                await env.awaitIdle(root, () => g.binding?.frame, undefined, g.controller.signal);
              } catch (error) {
                if (!g.controller.signal.aborted) {
                  renderError(g, error);
                  failed = true;
                  g.status = 'failed';
                }
                throw error;
              }
            })();
            await g.operation;
            break;
          }
          case 'awaitIdle':
          case 'freeze':
            g.operation = env.awaitIdle(root, () => g.binding?.frame, undefined, g.controller.signal);
            await g.operation;
            break;
        }
        aborted(g);
        if (current !== g || g.status !== 'ready') fail('Cancelled', 'Retired Frame result');
        if (g.error !== undefined) throw g.error;
        return { ...base, type: 'applied', generation: g.id, appliedGeneration: g.id, state: state(g) };
      } finally {
        if (busy === request.requestId) busy = undefined;
      }
    } catch (error) {
      return {
        ...base,
        type: 'error',
        ...(addressed === undefined ? {} : { generation: addressed }),
        error: describeFailure(error),
      };
    }
  }
  function dispatch(request: SessionRequest): Promise<BridgeEvent> {
    // Request IDs are document-scoped. A retry cannot execute another Script
    // step; a different payload cannot borrow the previous result.
    const fingerprint = JSON.stringify(request);
    const previous = receipts.get(request.requestId);
    if (previous && previous.fingerprint === fingerprint) return previous.response;
    if (previous || (receipts.size >= 4096 && request.type !== 'dispose')) {
      return Promise.resolve({
        ...envelope,
        type: 'error',
        requestId: request.requestId,
        ...('generation' in request ? { generation: request.generation } : {}),
        error: {
          tag: previous ? 'DuplicateRequest' : 'RequestLimit',
          message: previous ? 'Request ID already used' : 'Document command limit reached',
        },
      });
    }
    const response = execute(request);
    if (receipts.size < 4096) receipts.set(request.requestId, { fingerprint, response });
    return response;
  }
  let localRequest = 0;
  function handle(g: Generation): MountedFrame {
    return {
      generation: g.id,
      async update(args) {
        const result = await dispatch({
          ...envelope,
          type: 'updateArgs',
          generation: g.id,
          requestId: `adapter-update-${++localRequest}`,
          args,
        });
        if (result.type === 'remount-required') return { kind: 'fresh-document', assignment: result.assignment };
        if (result.type === 'applied' && current?.id === result.appliedGeneration)
          return { kind: 'reset', frame: handle(current), state: result.state };
        if (result.type === 'error') throw new BridgeError(result.error.tag, result.error.message);
        return fail('Cancelled', 'Frame update did not apply');
      },
      unmount: () => {
        if (current === g) cancelTransition();
        return unmount(g);
      },
    };
  }
  // Public framework adapter handle, distinct from document/session release.
  async function mount(
    story: string,
    element: HTMLElement,
    frame: Omit<CanvasMountAssignment, 'story'>,
  ): Promise<MountedFrame> {
    if (element !== root) fail('InvalidTarget', 'Frame element must belong to this document session');
    return handle(await mountGeneration({ ...frame, story }));
  }
  return {
    mount,
    dispatch,
    closeDocument,
    unmount: async () => {
      if (current) {
        cancelTransition();
        await unmount(current);
      }
    },
    current: () => current,
    state: () => (current && current.status === 'ready' ? state(current) : undefined),
    controlState,
    reportError(error: unknown) {
      if (current) renderError(current, error);
    },
  };
}
export type DocumentSession = ReturnType<typeof createDocumentSession>;
