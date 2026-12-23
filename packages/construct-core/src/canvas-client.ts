// Shared browser-side v2 admission client. Both visible Host slots and
// internal Host-origin parent use exact correlated document/generation ACKs.

import { type KeyboardPlan, keyboardPlan } from '@construct/device-catalogue';
import { acceptsArg } from './arg-targets';
import type { CanvasMountAssignment } from './assignment';
import { isAvaloniaAssignmentValid, isAvaloniaBootValid } from './avalonia';
import {
  acceptsSetting,
  type CanvasApplied,
  type CanvasEvent,
  type CanvasFeature,
  type CanvasRequest,
  decodeCanvasEvent,
  decodeCanvasRequest,
  type RuntimeReceipt,
} from './canvas-bridge';
import {
  appliedAssignment,
  assignmentIdentity,
  type BootEnvironment,
  canonicalJson,
  type FrameTargetReference,
} from './identity';
import type { FrameIdentity } from './registry-contract';
import { BRIDGE_PROTOCOL, type FailureReport } from './wire';

export interface FrameAdmission {
  url: string;
  origin: string;
  identity: FrameIdentity;
  assignment: CanvasMountAssignment;
  boot: BootEnvironment;
  story: FrameTargetReference;
  variant: string | null;
  renderer?: 'avalonia-wasm';
  overviewMode?: 'thumbnail';
}
export class CanvasConnectionError extends Error {
  constructor(
    readonly tag: string,
    message: string,
    readonly kind: 'invalid' | 'unavailable' = 'unavailable',
    readonly report?: FailureReport,
  ) {
    super(message);
  }
}
function reportedFailure(error: FailureReport) {
  const unavailable = [
    'IdleTimeout',
    'Timeout',
    'Cancelled',
    'ChannelClosed',
    'DocumentClosed',
    'CommandTimeout',
    'ReadyTimeout',
  ].includes(error.tag);
  return new CanvasConnectionError(error.tag, error.message, unavailable ? 'unavailable' : 'invalid', error);
}
type Phase = 'waiting' | 'hello' | 'mounting' | 'ready' | 'retiring' | 'frame-disposed' | 'disposed' | 'failed';
export type CanvasCommand = CanvasRequest extends infer R
  ? R extends CanvasRequest
    ? Omit<R, 'protocol' | 'documentId' | 'requestId' | 'generation'>
    : never
  : never;
type ReadyEvent = Extract<CanvasEvent, { type: 'ready' }>;
type Transition = {
  assignment: CanvasMountAssignment;
  admission?: FrameAdmission;
  prior: Phase;
  successor?: number;
  ready?: ReadyEvent;
};
type Pending = {
  id: string;
  generation: number;
  body: CanvasCommand;
  resolve: (value: CanvasEvent) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
  transition?: Transition;
  keyboard?: KeyboardPlan;
};
function matchesPatch(actual: Record<string, unknown>, expected: Record<string, unknown> | undefined) {
  return Object.entries(expected ?? {}).every(
    ([key, value]) => Object.hasOwn(actual, key) && canonicalJson(actual[key]) === canonicalJson(value),
  );
}
export function matchesAssignment(
  state: Pick<CanvasApplied, 'story' | 'args' | 'globals' | 'selection'> & Partial<Pick<CanvasApplied, 'fixtures'>>,
  assignment: CanvasMountAssignment,
) {
  if (
    state.story !== assignment.story ||
    !matchesPatch(state.args, assignment.args) ||
    !matchesPatch(state.globals, assignment.globals)
  )
    return false;
  const overrides = new Map((assignment.selectionOverrides ?? []).map((s) => [s.slot, s]));
  if (assignment.fixture !== undefined && !state.selection.some((s) => s.fixture === assignment.fixture)) {
    // A declared named choice may be replaced only by its actual slot's
    // explicit group override. Effective receipts have already passed this
    // check at ready and carry the final complete selection.
    if (!overrides.size) return false;
    if (state.fixtures) {
      const matching = state.fixtures.filter((slot) =>
        slot.choices.some((choice) => choice.name === assignment.fixture),
      );
      if (matching.length !== 1 || !overrides.has(matching[0]!.slot)) return false;
    }
  }
  const expected = [...(assignment.selection ?? []).filter((s) => !overrides.has(s.slot)), ...overrides.values()];
  if (expected.some((s) => !state.selection.some((actual) => canonicalJson(actual) === canonicalJson(s)))) return false;
  if (assignment.selection && assignment.selection.length !== state.selection.length) return false;
  return new Set(state.selection.map((s) => s.slot)).size === state.selection.length;
}
export function sameIdentity(a: FrameIdentity, b: FrameIdentity) {
  return canonicalJson(a) === canonicalJson(b);
}
function sameApplied(a: CanvasApplied, b: CanvasApplied) {
  return (
    canonicalJson([a.story, a.args, a.globals, a.selection]) ===
    canonicalJson([b.story, b.args, b.globals, b.selection])
  );
}
function requiredFeature(type: CanvasCommand['type']): CanvasFeature | undefined {
  if (type === 'mountFrame') return 'mountFrame';
  if (type === 'setSetting' || type === 'invokeAction') return 'runtimeControls';
  if (type === 'setKeyboard') return 'keyboard';
  if (type === 'setScroll') return 'scrollSync';
}
export class CanvasConnection {
  readonly documentId: string;
  readonly ready: Promise<CanvasApplied>;
  private resolveReady!: (state: CanvasApplied) => void;
  private rejectReady!: (error: unknown) => void;
  private port?: MessagePort;
  private window?: Window;
  private timeout?: ReturnType<typeof setTimeout>;
  private pending?: Pending;
  private closePromise?: Promise<void>;
  private frameClose?: { generation: number; promise: Promise<void> };
  private closingDocument = false;
  private matchedHello = false;
  private began = false;
  private idle = false;
  private documentAck = false;
  private lastState?: CanvasApplied;
  private announced = 0;
  private seq = 0;
  private phaseValue: Phase = 'waiting';
  private advertised: ReadonlySet<CanvasFeature> = new Set();
  private listeners = new Set<(event: CanvasEvent) => void>();
  private failureListeners = new Set<(error: CanvasConnectionError) => void>();
  private readonly load = () => this.loaded();
  private admission: FrameAdmission;
  constructor(
    readonly iframe: HTMLIFrameElement,
    expected: FrameAdmission,
    readonly deadlineMs = 15000,
    documentId: string = crypto.randomUUID(),
  ) {
    this.documentId = documentId;
    this.admission = expected;
    if (new URL(expected.url).origin !== expected.origin)
      throw new CanvasConnectionError('Origin', 'Frame URL origin mismatch');
    if (expected.renderer === 'avalonia-wasm') {
      if (!isAvaloniaBootValid(expected.boot))
        throw new CanvasConnectionError(
          'InvalidViewport',
          'Avalonia frames require desktop portrait browser boot',
          'invalid',
        );
      if (!isAvaloniaAssignmentValid(expected.assignment))
        throw new CanvasConnectionError('InvalidTarget', 'Avalonia frames require closed auto assignment', 'invalid');
    }
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    void this.ready.catch(() => undefined);
    iframe.addEventListener('load', this.load);
    this.timeout = setTimeout(
      () => this.fail(new CanvasConnectionError('ReadyTimeout', 'Renderer hello/ready deadline expired')),
      deadlineMs,
    );
  }
  get expected() {
    return this.admission;
  }
  get phase() {
    return this.phaseValue;
  }
  get generation() {
    return this.announced;
  }
  get state() {
    return this.lastState;
  }
  get features() {
    return this.advertised;
  }
  get busy() {
    return this.pending !== undefined;
  }
  // The boot viewport is immutable identity. Native keyboard resizing is
  // a transient measured viewport within it, not another boot.
  get viewport() {
    const base = this.admission.boot.viewport;
    if (this.admission.boot.shell !== 'native') return base;
    return (
      this.pending?.keyboard?.viewport ??
      (this.pending?.transition ? base : (this.lastState?.keyboard.viewport ?? base))
    );
  }
  private syncViewport() {
    if (this.admission.boot.shell === 'native') this.iframe.style.height = `${this.viewport.height}px`;
  }
  private keyboardMatches(state: CanvasApplied) {
    const base = this.admission.boot.viewport,
      keyboard = state.keyboard;
    return (
      keyboard.viewport.width === base.width &&
      keyboard.viewport.height <= base.height &&
      keyboard.height < base.height &&
      (this.admission.boot.shell === 'native'
        ? matchMedia('(pointer: coarse)').matches ||
          (keyboard.overlap === 0 && keyboard.viewport.height === base.height - keyboard.height)
        : keyboard.viewport.height === base.height)
    );
  }
  subscribe(listener: (event: CanvasEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  subscribeFailure(listener: (error: CanvasConnectionError) => void) {
    this.failureListeners.add(listener);
    return () => this.failureListeners.delete(listener);
  }
  private emit(event: CanvasEvent) {
    for (const listener of this.listeners) listener(event);
  }
  private clearPending(error?: unknown, event?: CanvasEvent) {
    const pending = this.pending;
    if (!pending) return;
    this.pending = undefined;
    this.syncViewport();
    clearTimeout(pending.timer);
    if (error !== undefined) pending.reject(error);
    else if (event) pending.resolve(event);
  }
  private fail(error: CanvasConnectionError) {
    if (this.phaseValue === 'disposed') return;
    const newlyFailed = this.phaseValue !== 'failed';
    this.phaseValue = 'failed';
    if (this.timeout) clearTimeout(this.timeout);
    this.rejectReady(error);
    this.clearPending(error);
    if (newlyFailed) for (const listener of this.failureListeners) listener(error);
  }
  private loaded() {
    if (this.began) {
      this.fail(new CanvasConnectionError('UnexpectedLoad', 'Renderer document navigated unexpectedly'));
      this.discard();
      return;
    }
    const target = this.iframe.contentWindow;
    if (!target || this.phaseValue !== 'waiting') return;
    this.began = true;
    this.window = target;
    this.phaseValue = 'hello';
    const channel = new MessageChannel();
    this.port = channel.port1;
    channel.port1.onmessage = (message) => this.receive(message.data);
    channel.port1.onmessageerror = () =>
      this.fail(new CanvasConnectionError('InvalidMessage', 'Invalid structured clone'));
    channel.port1.start();
    try {
      target.postMessage(
        {
          protocol: BRIDGE_PROTOCOL,
          documentId: this.documentId,
          type: 'construct-init',
          assignment: this.admission.assignment,
        },
        this.admission.origin,
        [channel.port2],
      );
    } catch {
      this.fail(new CanvasConnectionError('Handshake', 'Could not transfer renderer channel'));
    }
  }
  private receive(value: unknown) {
    if (this.iframe.contentWindow !== this.window) return;
    const event = decodeCanvasEvent(value);
    if (!event) {
      this.fail(new CanvasConnectionError('InvalidMessage', 'Malformed protocol-2 event'));
      return;
    }
    if (event.documentId !== this.documentId) return;
    if (event.type === 'hello') {
      if (this.phaseValue !== 'hello' || !sameIdentity(event.identity, this.admission.identity)) {
        this.fail(new CanvasConnectionError('IdentityMismatch', 'Registered frame hello identity mismatch'));
        return;
      }
      if (this.admission.renderer === 'avalonia-wasm' && event.features.length > 0) {
        this.fail(
          new CanvasConnectionError('UnsupportedFeature', 'Avalonia frames must advertise empty features', 'invalid'),
        );
        return;
      }
      this.matchedHello = true;
      this.advertised = new Set(event.features);
      this.phaseValue = 'mounting';
      this.emit(event);
      return;
    }
    if (!this.matchedHello) return;
    if (event.type === 'mounting') {
      const transition = this.pending?.transition;
      if (transition) {
        if (
          this.phaseValue === 'retiring' ||
          this.phaseValue === 'failed' ||
          event.generation <= this.announced ||
          transition.successor !== undefined
        )
          return;
        transition.successor = event.generation;
        this.phaseValue = 'mounting';
      } else if (this.phaseValue !== 'mounting' || this.pending || event.generation <= this.announced) return;
      this.announced = event.generation;
      this.seq = 0;
      this.emit(event);
      return;
    }
    if (event.type === 'ready') {
      if (this.phaseValue !== 'mounting' || event.generation !== this.announced || this.announced === 0) return;
      if (!this.keyboardMatches(event.state) || event.state.keyboard.layout !== 'none') {
        this.fail(
          new CanvasConnectionError('InvalidViewport', 'Ready keyboard/viewport is outside its boot', 'invalid'),
        );
        return;
      }
      const transition = this.pending?.transition;
      if (transition) {
        if (transition.successor !== event.generation || transition.ready) return;
        if (!matchesAssignment(event.state, transition.assignment)) {
          this.fail(
            new CanvasConnectionError('AssignmentMismatch', 'Successor did not apply requested assignment', 'invalid'),
          );
          return;
        }
        // A successor ready event alone cannot acknowledge a replacement.
        transition.ready = event;
        return;
      }
      if (this.pending) return;
      if (!matchesAssignment(event.state, this.admission.assignment)) {
        this.fail(
          new CanvasConnectionError('AssignmentMismatch', 'Ready did not apply requested assignment', 'invalid'),
        );
        return;
      }
      this.lastState = event.state;
      this.phaseValue = 'ready';
      if (this.timeout) clearTimeout(this.timeout);
      this.resolveReady(event.state);
      this.emit(event);
      return;
    }
    if (event.type === 'render-error') {
      if (
        event.generation === this.announced &&
        this.phaseValue !== 'retiring' &&
        this.phaseValue !== 'disposed' &&
        this.phaseValue !== 'frame-disposed'
      ) {
        this.fail(reportedFailure(event.error));
        this.emit(event);
      }
      return;
    }
    if (
      event.type === 'runtimeState' ||
      event.type === 'focus' ||
      event.type === 'outsidePress' ||
      event.type === 'scroll'
    ) {
      const feature =
        event.type === 'runtimeState' ? 'runtimeControls' : event.type === 'scroll' ? 'scrollSync' : 'keyboard';
      if (
        !this.advertised.has(feature) ||
        this.phaseValue !== 'ready' ||
        event.generation !== this.announced ||
        event.seq <= this.seq
      )
        return;
      if (
        event.type === 'scroll' &&
        event.cause === 'applied' &&
        (this.pending?.body.type !== 'setScroll' ||
          this.pending.id !== event.requestId ||
          this.pending.generation !== event.generation)
      )
        return;
      if (event.type === 'runtimeState') {
        if (!matchesAssignment(event.state, this.admission.assignment) || !this.keyboardMatches(event.state)) return;
        this.lastState = event.state;
      } else if (event.type === 'focus' && this.lastState)
        this.lastState = { ...this.lastState, focus: { editable: event.editable } };
      this.seq = event.seq;
      this.emit(event);
      return;
    }
    if (event.type === 'error' && event.requestId === 'init') {
      this.fail(reportedFailure(event.error));
      this.emit(event);
      return;
    }
    const pending = this.pending;
    if (!pending || !('requestId' in event) || event.requestId !== pending.id) return;
    if (event.type === 'error') {
      if (event.generation !== undefined && event.generation !== pending.generation) return;
      if (pending.transition)
        this.phaseValue = pending.transition.successor === undefined ? pending.transition.prior : 'failed';
      this.clearPending(reportedFailure(event.error));
      this.emit(event);
      return;
    }
    if (event.type === 'disposed') {
      if (pending.body.type !== 'dispose' || event.scope !== pending.body.scope) return;
      if (event.scope === 'frame' && event.generation !== pending.generation) return;
      if (event.scope === 'document') this.documentAck = true;
      this.clearPending(undefined, event);
      this.emit(event);
      return;
    }
    if (event.type === 'applied') {
      if (event.generation !== pending.generation) return;
      if (!this.keyboardMatches(event.state)) {
        this.fail(new CanvasConnectionError('InvalidViewport', 'Applied viewport is outside its boot', 'invalid'));
        return;
      }
      const transition = pending.transition;
      if (transition) {
        if (
          this.phaseValue !== 'mounting' ||
          !transition.ready ||
          transition.successor !== event.appliedGeneration ||
          event.appliedGeneration !== this.announced
        )
          return;
        if (
          !matchesAssignment(event.state, transition.assignment) ||
          !sameApplied(event.state, transition.ready.state)
        ) {
          this.fail(new CanvasConnectionError('AssignmentMismatch', 'Correlated successor state mismatch', 'invalid'));
          return;
        }
        this.admission = transition.admission ?? { ...this.admission, assignment: transition.assignment };
        this.lastState = event.state;
        this.phaseValue = 'ready';
        this.idle = false;
        this.clearPending(undefined, event);
        this.emit(transition.ready);
        this.emit(event);
        return;
      }
      if (
        this.phaseValue !== 'ready' ||
        event.generation !== this.announced ||
        event.appliedGeneration !== this.announced
      )
        return;
      if (!matchesAssignment(event.state, this.admission.assignment)) {
        this.fail(
          new CanvasConnectionError('AssignmentMismatch', 'Applied state differs from admitted input', 'invalid'),
        );
        return;
      }
      if (pending.body.type === 'setScroll' && event.state.scroll?.surface !== pending.body.surface) {
        this.fail(
          new CanvasConnectionError('InvalidTarget', 'Scroll acknowledgement lacks the admitted surface', 'invalid'),
        );
        return;
      }
      if (pending.keyboard) {
        const expected = pending.keyboard,
          actual = event.state.keyboard;
        if (
          actual.layout !== expected.layout ||
          actual.height !== expected.height ||
          canonicalJson(actual.viewport) !== canonicalJson(expected.viewport) ||
          actual.overlap > expected.overlap
        ) {
          this.fail(
            new CanvasConnectionError(
              'InvalidViewport',
              'Applied keyboard disagrees with admitted geometry',
              'invalid',
            ),
          );
          return;
        }
      }
      this.lastState = event.state;
      this.idle = pending.body.type === 'awaitIdle' || pending.body.type === 'freeze';
      this.clearPending(undefined, event);
      this.emit(event);
      return;
    }
    if (event.type === 'remount-required') {
      if (
        !pending.transition ||
        event.generation !== pending.generation ||
        canonicalJson(event.assignment) !== canonicalJson(pending.transition.assignment)
      ) {
        this.fail(new CanvasConnectionError('AssignmentMismatch', 'Fresh-document transition mismatch', 'invalid'));
        return;
      }
      this.phaseValue = 'retiring';
      this.clearPending(undefined, event);
      this.emit(event);
    }
  }
  private send(body: CanvasCommand, allowRetiring = false, transition?: Transition): Promise<CanvasEvent> {
    if (!this.port || !this.matchedHello || (!allowRetiring && this.phaseValue !== 'ready') || this.pending)
      return Promise.reject(new CanvasConnectionError('NotReady', 'No matching ready generation or command busy'));
    const feature = requiredFeature(body.type);
    if (feature && !this.advertised.has(feature))
      return Promise.reject(new CanvasConnectionError('UnsupportedFeature', feature, 'invalid'));
    const id = crypto.randomUUID(),
      generation = this.announced;
    const request = decodeCanvasRequest({
      ...body,
      protocol: BRIDGE_PROTOCOL,
      documentId: this.documentId,
      requestId: id,
      ...(body.type === 'dispose' && body.scope === 'document' ? {} : { generation }),
    });
    if (!request) return Promise.reject(new CanvasConnectionError('InvalidCommand', 'Malformed command', 'invalid'));
    let keyboard: KeyboardPlan | undefined;
    if (body.type === 'setKeyboard') {
      if (matchMedia('(pointer: coarse)').matches && body.layout !== 'none')
        return Promise.reject(new CanvasConnectionError('RealInput', 'Use the real touch keyboard', 'invalid'));
      try {
        const boot = this.admission.boot;
        keyboard = keyboardPlan(boot.device, boot.orientation, boot.shell, body.layout, body.heightOverride);
      } catch (error) {
        return Promise.reject(new CanvasConnectionError('InvalidTarget', String(error), 'invalid'));
      }
    }
    // P2 validates the actual current targets on both endpoints. Reports
    // cannot make unknown or disabled commands admissible.
    const state = this.lastState;
    if (state && this.advertised.has('runtimeControls')) {
      let valid = true;
      if (body.type === 'setSetting') {
        const target = state.runtime.settings.find((s) => s.key === body.key);
        valid = !!target && acceptsSetting(target, body.value);
      } else if (body.type === 'invokeAction') {
        valid = state.runtime.actions.some((a) => a.key === body.action && a.enabled !== false);
      } else if (body.type === 'updateArgs') {
        valid = Object.entries(body.args).every(
          ([key, value]) => Object.hasOwn(state.argTargets, key) && acceptsArg(state.argTargets[key]!, value),
        );
      }
      if (body.type === 'setFixture' || body.type === 'setLatency' || body.type === 'injectFailure') {
        const slot = state.fixtures.find((s) => s.slot === body.slot);
        const selection = state.selection.find((s) => s.slot === body.slot);
        const choice = slot?.choices.find((c) => c.name === selection?.fixture);
        if (body.type === 'setFixture') valid = !!slot?.choices.some((c) => c.name === body.name);
        else
          valid =
            !!choice &&
            (body.name === null || (body.type === 'setLatency' ? choice.latency : choice.failures).includes(body.name));
      }
      if (!valid)
        return Promise.reject(
          new CanvasConnectionError('InvalidTarget', 'Unknown, disabled or incompatible live target', 'invalid'),
        );
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.fail(new CanvasConnectionError('CommandTimeout', 'Correlated command did not settle')),
        this.deadlineMs,
      );
      this.pending = {
        id,
        generation,
        body,
        resolve,
        reject,
        timer,
        ...(transition ? { transition } : {}),
        ...(keyboard ? { keyboard } : {}),
      };
      this.syncViewport();
      try {
        this.port!.postMessage(request);
      } catch {
        this.clearPending(new CanvasConnectionError('ChannelClosed', 'Renderer channel closed'));
      }
    });
  }
  private replacement(body: CanvasCommand): Transition | undefined {
    if (
      !['updateArgs', 'setFixture', 'setLatency', 'injectFailure', 'resetScript'].includes(body.type) ||
      !this.lastState
    )
      return;
    const state = this.lastState;
    const assignment: CanvasMountAssignment = {
      story: state.story,
      args: { ...state.args },
      globals: state.globals,
      selection: state.selection.map((s) => ({ ...s })),
      playMode: this.admission.assignment.playMode,
    };
    if (body.type === 'updateArgs') assignment.args = { ...assignment.args, ...body.args };
    else if (body.type === 'setFixture' || body.type === 'setLatency' || body.type === 'injectFailure') {
      assignment.selection = assignment.selection!.map((s) => {
        if (s.slot !== body.slot) return s;
        if (body.type === 'setFixture') return { slot: s.slot, fixture: body.name };
        return {
          slot: s.slot,
          fixture: s.fixture,
          ...(body.name === null
            ? {}
            : { variant: { kind: body.type === 'setLatency' ? 'latency' : 'failure', name: body.name } }),
        };
      });
    }
    return { assignment, prior: this.phaseValue };
  }
  command(body: CanvasCommand) {
    if (body.type === 'dispose' || body.type === 'mountFrame')
      return Promise.reject(new CanvasConnectionError('InvalidCommand', 'Use explicit lifecycle admission', 'invalid'));
    this.idle = false;
    return this.send(body, false, this.replacement(body));
  }
  async awaitIdle() {
    const result = await this.send({ type: 'awaitIdle' });
    if (result.type !== 'applied') throw new CanvasConnectionError('NotApplied', 'Idle acknowledgement missing');
    return result.state;
  }
  async freeze() {
    const result = await this.send({ type: 'freeze' });
    if (result.type !== 'applied') throw new CanvasConnectionError('NotApplied', 'Freeze acknowledgement missing');
    return result.state;
  }
  canReuse(next: FrameAdmission) {
    return (
      this.admission.renderer !== 'avalonia-wasm' &&
      next.renderer !== 'avalonia-wasm' &&
      this.advertised.has('mountFrame') &&
      this.admission.boot.mode === 'canvas' &&
      next.boot.mode === 'canvas' &&
      next.origin === this.admission.origin &&
      new URL(next.url).origin === next.origin &&
      sameIdentity(next.identity, this.admission.identity) &&
      canonicalJson(next.boot) === canonicalJson(this.admission.boot) &&
      canonicalJson(next.story) === canonicalJson(this.admission.story) &&
      next.variant === this.admission.variant &&
      next.assignment.story === this.admission.assignment.story &&
      canonicalJson(next.assignment.globals ?? {}) === canonicalJson(this.admission.assignment.globals ?? {})
    );
  }
  disposeFrame(generation = this.announced) {
    if (this.frameClose?.generation === generation) return this.frameClose.promise;
    if (generation !== this.announced || generation <= 0 || this.closingDocument)
      return Promise.reject(new CanvasConnectionError('StaleGeneration', 'Frame generation retired', 'invalid'));
    const promise = (async () => {
      if (this.timeout) clearTimeout(this.timeout);
      this.rejectReady(new CanvasConnectionError('Cancelled', 'Frame retired'));
      this.clearPending(new CanvasConnectionError('Cancelled', 'Command retired'));
      this.phaseValue = 'retiring';
      this.idle = false;
      try {
        const reply = await this.send({ type: 'dispose', scope: 'frame' }, true);
        if (reply.type !== 'disposed' || reply.scope !== 'frame' || reply.generation !== generation)
          throw new CanvasConnectionError('DisposeMissing', 'Frame ACK missing');
        if (!this.closingDocument) this.phaseValue = 'frame-disposed';
        this.lastState = undefined;
        this.syncViewport();
      } catch (error) {
        if (!this.closingDocument) this.phaseValue = 'failed';
        throw error;
      }
    })();
    this.frameClose = { generation, promise };
    return promise;
  }
  async mountFrame(next: FrameAdmission) {
    if (this.phaseValue !== 'frame-disposed' || this.closingDocument || !this.canReuse(next))
      throw new CanvasConnectionError('NotReady', 'Exact same-document reuse requires successful Frame ACK', 'invalid');
    const result = await this.send({ type: 'mountFrame', assignment: next.assignment }, true, {
      assignment: next.assignment,
      admission: next,
      prior: 'frame-disposed',
    });
    if (result.type !== 'applied' || this.phase !== 'ready')
      throw new CanvasConnectionError('NotApplied', 'Successor mount ACK missing');
    return result.state;
  }
  disposeDocument() {
    if (this.closePromise) return this.closePromise;
    this.closingDocument = true;
    this.closePromise = (async () => {
      if (this.phaseValue === 'disposed' && this.documentAck) return;
      if (this.timeout) clearTimeout(this.timeout);
      this.rejectReady(new CanvasConnectionError('Cancelled', 'Document retired'));
      this.clearPending(new CanvasConnectionError('Cancelled', 'Command retired'));
      this.phaseValue = 'retiring';
      try {
        const reply = await this.send({ type: 'dispose', scope: 'document' }, true);
        if (reply.type !== 'disposed' || reply.scope !== 'document')
          throw new CanvasConnectionError('DisposeMissing', 'Document ACK missing');
        this.phaseValue = 'disposed';
      } catch (error) {
        this.phaseValue = 'failed';
        throw error;
      } finally {
        this.discard();
      }
    })();
    return this.closePromise;
  }
  discard() {
    if (this.timeout) clearTimeout(this.timeout);
    this.iframe.removeEventListener('load', this.load);
    this.port?.close();
    this.port = undefined;
    this.clearPending(new CanvasConnectionError('ChannelClosed', 'Renderer channel discarded'));
  }
  async receipt(): Promise<RuntimeReceipt> {
    if (!this.documentAck || this.phaseValue !== 'disposed' || !this.idle || !this.lastState)
      throw new CanvasConnectionError('IncompleteReceipt', 'Ready/idle/document dispose evidence is incomplete');
    const assignment = appliedAssignment(
      this.admission.story,
      this.admission.variant,
      this.admission.assignment.playMode,
      this.lastState,
    );
    const normalized = await assignmentIdentity(assignment, this.admission.boot);
    if (normalized.bootId !== this.admission.identity.bootId)
      throw new CanvasConnectionError('BootMismatch', 'Effective boot identity changed');
    return {
      identity: this.admission.identity,
      documentId: this.documentId,
      generation: this.announced,
      assignment: normalized.assignment,
      boot: normalized.boot,
      digest: normalized.digest,
      completed: 'document-disposed',
    };
  }
}
