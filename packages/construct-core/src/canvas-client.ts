// Shared browser-side v2 admission client. Both the real Host pool and the
// internal Host-origin parent use this connection; adopter DOM is opaque.
import {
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
  type StoryReference,
} from './identity';
import type { FrameIdentity } from './registry-contract';
import { BRIDGE_PROTOCOL, type FailureReport, type MountAssignment } from './wire';

export interface FrameAdmission {
  url: string;
  origin: string;
  identity: FrameIdentity;
  assignment: MountAssignment;
  boot: BootEnvironment;
  story: StoryReference;
  variant: string | null;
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
type Phase = 'waiting' | 'hello' | 'mounting' | 'ready' | 'retiring' | 'disposed' | 'failed';
type RequestBody = CanvasRequest extends infer R
  ? R extends CanvasRequest
    ? Omit<R, 'protocol' | 'documentId' | 'requestId' | 'generation'>
    : never
  : never;
type Pending = {
  id: string;
  generation: number;
  body: RequestBody;
  resolve: (value: CanvasEvent) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
};

function matchesPatch(actual: Record<string, unknown>, expected: Record<string, unknown> | undefined) {
  return Object.entries(expected ?? {}).every(
    ([key, value]) => Object.hasOwn(actual, key) && canonicalJson(actual[key]) === canonicalJson(value),
  );
}
export function matchesAssignment(
  state: Pick<CanvasApplied, 'story' | 'args' | 'globals' | 'selection'>,
  assignment: MountAssignment,
) {
  if (
    state.story !== assignment.story ||
    !matchesPatch(state.args, assignment.args) ||
    !matchesPatch(state.globals, assignment.globals)
  )
    return false;
  if (assignment.fixture !== undefined && !state.selection.some((s) => s.fixture === assignment.fixture)) return false;
  if (assignment.selection?.some((s) => !state.selection.some((actual) => canonicalJson(actual) === canonicalJson(s))))
    return false;
  return new Set(state.selection.map((s) => s.slot)).size === state.selection.length;
}
export function sameIdentity(a: FrameIdentity, b: FrameIdentity) {
  return canonicalJson(a) === canonicalJson(b);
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
  private readonly load = () => this.loaded();
  constructor(
    readonly iframe: HTMLIFrameElement,
    readonly expected: FrameAdmission,
    readonly deadlineMs = 15000,
    documentId: string = crypto.randomUUID(),
  ) {
    this.documentId = documentId;
    if (new URL(expected.url).origin !== expected.origin)
      throw new CanvasConnectionError('Origin', 'Frame URL origin mismatch');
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
  subscribe(listener: (event: CanvasEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private emit(event: CanvasEvent) {
    for (const listener of this.listeners) listener(event);
  }
  private clearPending(error?: unknown, event?: CanvasEvent) {
    const pending = this.pending;
    if (!pending) return;
    this.pending = undefined;
    clearTimeout(pending.timer);
    if (error !== undefined) pending.reject(error);
    else if (event) pending.resolve(event);
  }
  private fail(error: CanvasConnectionError) {
    if (this.phaseValue === 'disposed') return;
    this.phaseValue = 'failed';
    if (this.timeout) clearTimeout(this.timeout);
    this.rejectReady(error);
    this.clearPending(error);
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
          assignment: this.expected.assignment,
        },
        this.expected.origin,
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
      if (this.phaseValue !== 'hello' || !sameIdentity(event.identity, this.expected.identity)) {
        this.fail(new CanvasConnectionError('IdentityMismatch', 'Registered frame hello identity mismatch'));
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
      if (this.phaseValue !== 'mounting' || event.generation <= this.announced) return;
      this.announced = event.generation;
      this.seq = 0;
      this.emit(event);
      return;
    }
    if (event.type === 'ready') {
      if (this.phaseValue !== 'mounting' || event.generation !== this.announced || this.announced === 0) return;
      if (!matchesAssignment(event.state, this.expected.assignment)) {
        this.fail(
          new CanvasConnectionError('AssignmentMismatch', 'Ready did not apply the requested assignment', 'invalid'),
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
      if (event.generation === this.announced && this.phaseValue !== 'retiring')
        this.fail(reportedFailure(event.error));
      return;
    }
    if (
      event.type === 'runtimeState' ||
      event.type === 'focus' ||
      event.type === 'outsidePress' ||
      event.type === 'scroll'
    ) {
      if (this.phaseValue !== 'ready' || event.generation !== this.announced || event.seq <= this.seq) return;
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
      this.clearPending(reportedFailure(event.error));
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
    if (this.phaseValue !== 'ready' || event.generation !== pending.generation) return;
    if (event.type === 'applied') {
      if (event.appliedGeneration !== this.announced) return;
      if (
        (pending.body.type === 'awaitIdle' || pending.body.type === 'freeze') &&
        !matchesAssignment(event.state, this.expected.assignment)
      ) {
        this.fail(
          new CanvasConnectionError('AssignmentMismatch', 'Idle receipt differs from admitted input', 'invalid'),
        );
        return;
      }
      this.lastState = event.state;
      this.idle = pending.body.type === 'awaitIdle' || pending.body.type === 'freeze';
      this.clearPending(undefined, event);
      this.emit(event);
      return;
    }
    if (event.type === 'remount-required') {
      this.clearPending(undefined, event);
      this.emit(event);
    }
  }
  private send(body: RequestBody, allowRetiring = false): Promise<CanvasEvent> {
    if (!this.port || !this.matchedHello || (!allowRetiring && this.phaseValue !== 'ready') || this.pending)
      return Promise.reject(new CanvasConnectionError('NotReady', 'No matching ready generation or command busy'));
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
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.clearPending(new CanvasConnectionError('CommandTimeout', 'Correlated command did not settle'));
        this.phaseValue = 'failed';
      }, this.deadlineMs);
      this.pending = { id, generation, body, resolve, reject, timer };
      try {
        this.port!.postMessage(request);
      } catch {
        this.clearPending(new CanvasConnectionError('ChannelClosed', 'Renderer channel closed'));
      }
    });
  }
  command(body: RequestBody) {
    this.idle = false;
    return this.send(body);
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
  disposeDocument() {
    if (this.closePromise) return this.closePromise;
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
      this.expected.story,
      this.expected.variant,
      this.expected.assignment.playMode,
      this.lastState,
    );
    const normalized = await assignmentIdentity(assignment, this.expected.boot);
    if (normalized.bootId !== this.expected.identity.bootId)
      throw new CanvasConnectionError('BootMismatch', 'Effective boot identity changed');
    return {
      identity: this.expected.identity,
      documentId: this.documentId,
      generation: this.announced,
      assignment: normalized.assignment,
      boot: normalized.boot,
      digest: normalized.digest,
      completed: 'document-disposed',
    };
  }
}
