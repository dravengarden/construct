import { type AppliedState, BRIDGE_PROTOCOL, type BridgeEvent, decodeRequest, describeFailure } from '@construct/core';
import {
  type CanvasApplied,
  type CanvasEvent,
  decodeCanvasEvent,
  decodeCanvasInit,
  decodeCanvasRequest,
} from '@construct/core/canvas-bridge';
import { requestedAssignmentId } from '@construct/core/frame-request';
import { canonicalJson } from '@construct/core/identity';
import type { FrameIdentity } from '@construct/core/registry-contract';
import { wireKey } from '@construct/core/wire';
import type { RendererKeyboard } from './keyboard';
import { createDocumentSession, type DocumentOptions, type DocumentSession } from './session';

export interface CanvasEndpointOptions extends Omit<DocumentOptions, 'documentId' | 'emit'> {
  identity: FrameIdentity;
  memberId: string;
  storyId: string;
  assignmentId: string;
  hostOrigin: string;
  keyboard: RendererKeyboard;
}
function baseApplied(state: AppliedState): CanvasApplied {
  return {
    ...state,
    argTargets: {},
    runtime: { settings: [], actions: [], appliedSettings: {} },
    focus: { editable: false },
    keyboard: { layout: 'none', height: 0, overlap: 0, viewport: { width: innerWidth, height: innerHeight } },
  };
}
// P2 identity admission wraps the P1 actual portable lifecycle. Later
// tasks add only capabilities that the endpoint really supports.
export function attachCanvasBridge(
  options: CanvasEndpointOptions,
  observe?: (session: DocumentSession) => void,
  initialEvent?: MessageEvent,
) {
  let port: MessagePort | undefined;
  let initializing = false;
  let session: DocumentSession | undefined;
  let unsubscribe: (() => void) | undefined;
  let reportGeneration = 0,
    sequence = 0,
    lastRuntime = '',
    queued = false;
  const interactive = options.env.options.mode === 'canvas';
  function send(event: CanvasEvent) {
    if (!decodeCanvasEvent(event)) throw new Error('Invalid P2 endpoint event');
    port?.postMessage(event);
  }
  function applied(state: AppliedState): CanvasApplied {
    return {
      ...baseApplied(state),
      ...session?.controlState(),
      focus: options.keyboard.focus(),
      keyboard: options.keyboard.state(),
      ...(session?.current()?.scroll ? { scroll: session.current()!.scroll } : {}),
    };
  }
  function stopReports() {
    unsubscribe?.();
    unsubscribe = undefined;
  }
  type Observation =
    Extract<CanvasEvent, { seq: number }> extends infer R
      ? R extends { seq: number }
        ? Omit<R, 'protocol' | 'documentId' | 'generation' | 'seq'>
        : never
      : never;
  function report(body: Observation) {
    const g = session?.current();
    if (!interactive || !g || g.status !== 'ready' || g.id !== reportGeneration || g.controller.signal.aborted) return;
    send({ ...body, protocol: BRIDGE_PROTOCOL, documentId: sessionDocumentId, generation: g.id, seq: ++sequence });
  }
  const reportKey = (state: CanvasApplied) => canonicalJson([state.runtime, state.keyboard, state.script]);
  function reportRuntime() {
    const g = session?.current(),
      state = session?.state();
    if (!interactive || !g || !state || g.id !== reportGeneration || g.controller.signal.aborted) return;
    const complete = applied(state);
    const key = reportKey(complete);
    if (key === lastRuntime) return;
    lastRuntime = key;
    report({ type: 'runtimeState', state: complete });
  }
  let sessionDocumentId = '';
  function queueReport() {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      try {
        reportRuntime();
      } catch (error) {
        session?.reportError(error);
      }
    });
  }
  function emit(event: BridgeEvent) {
    if (event.type === 'mounting') {
      stopReports();
      reportGeneration = event.generation;
      sequence = 0;
      lastRuntime = '';
    }
    if (event.type === 'ready' || event.type === 'applied') {
      const state = applied(event.state);
      lastRuntime = reportKey(state);
      send({ ...event, state });
      if (event.type === 'ready' && interactive) {
        const g = session?.current();
        stopReports();
        const controls = g?.binding?.controls.watch(queueReport);
        const keyboard = options.keyboard.observe({
          focus: (editable) => report({ type: 'focus', editable }),
          outside: () => report({ type: 'outsidePress' }),
          viewport: queueReport,
        });
        const scroll = g?.binding?.scroll.watch((position) => report({ type: 'scroll', ...position, cause: 'user' }));
        unsubscribe = () => {
          controls?.();
          keyboard();
          scroll?.();
        };
        g?.controller.signal.addEventListener('abort', stopReports, { once: true });
      }
    } else if (event.type !== 'hello') {
      if (event.type === 'disposed' && (event.scope === 'document' || event.generation === session?.current()?.id))
        stopReports();
      send(event);
    }
  }
  async function onInit(event: MessageEvent) {
    if (
      port ||
      initializing ||
      event.source !== window.parent ||
      event.origin !== options.hostOrigin ||
      event.ports.length !== 1
    )
      return;
    initializing = true;
    const candidate = event.ports[0]!;
    const parsed = decodeCanvasInit(event.data);
    try {
      if (
        !parsed ||
        parsed.assignment.story !== options.storyId ||
        (await requestedAssignmentId(options.memberId, parsed.assignment)) !== options.assignmentId
      ) {
        candidate.close();
        return;
      }
      port = candidate;
      sessionDocumentId = parsed.documentId;
      const envelope = { protocol: BRIDGE_PROTOCOL, documentId: parsed.documentId } as const;
      session = createDocumentSession({
        ...options,
        documentId: parsed.documentId,
        emit,
        reuseInteractive: options.env.options.mode === 'canvas',
        runtimeControls: interactive,
        canvasAssignment: true,
        ...(interactive
          ? {
              onScrollApplied: (
                generation: number,
                requestId: string,
                position: NonNullable<CanvasApplied['scroll']>,
              ) => {
                if (generation === reportGeneration)
                  report({ type: 'scroll', ...position, cause: 'applied', requestId });
              },
            }
          : {}),
      });
      observe?.(session);
      let handling = 0,
        documentClosed = false;
      // Cache the full v2 receipt at completion, not a P1 receipt enriched
      // later with a successor's runtime targets or values.
      const receipts = new Map<string, { fingerprint: string; reply: Promise<CanvasEvent> }>();
      async function executeReply(request: Parameters<DocumentSession['dispatch']>[0]): Promise<CanvasEvent> {
        const reply = await session!.dispatch(request);
        if (reply.type === 'error' && 'generation' in request && request.generation === session?.current()?.id) {
          try {
            reportRuntime();
          } catch (error) {
            session?.reportError(error);
          }
        }
        if (reply.type === 'applied') {
          const state = applied(reply.state);
          lastRuntime = reportKey(state);
          return { ...reply, state };
        }
        if (reply.type === 'disposed' && (reply.scope === 'document' || reply.generation === session?.current()?.id))
          stopReports();
        if (reply.type === 'ready') return { ...reply, state: applied(reply.state) };
        if (reply.type === 'hello') throw new Error('Unexpected session hello reply');
        return reply;
      }
      port.onmessage = async (message: MessageEvent) => {
        handling++;
        try {
          const request = decodeCanvasRequest(message.data);
          if (!request) {
            const value = message.data;
            if (
              typeof value === 'object' &&
              value &&
              Reflect.get(value, 'documentId') === parsed.documentId &&
              wireKey.safeParse(Reflect.get(value, 'requestId')).success
            )
              send({
                ...envelope,
                type: 'error',
                requestId: Reflect.get(value, 'requestId'),
                error: { tag: 'InvalidMessage', message: 'Malformed protocol-2 request' },
              });
            return;
          }
          if (request.documentId !== parsed.documentId) return;
          const base =
            request.type === 'mountFrame' ||
            request.type === 'setSetting' ||
            request.type === 'invokeAction' ||
            request.type === 'setKeyboard' ||
            request.type === 'setScroll'
              ? request
              : decodeRequest(request);
          if (!base) {
            send({
              ...envelope,
              type: 'error',
              requestId: request.requestId,
              ...('generation' in request ? { generation: request.generation } : {}),
              error: { tag: 'UnsupportedFeature', message: 'Command not supported by this endpoint' },
            });
            return;
          }
          const fingerprint = canonicalJson(request);
          const prior = receipts.get(request.requestId);
          if (prior && prior.fingerprint !== fingerprint) {
            send({
              ...envelope,
              type: 'error',
              requestId: request.requestId,
              ...('generation' in request ? { generation: request.generation } : {}),
              error: { tag: 'DuplicateRequest', message: 'Request ID already used' },
            });
            return;
          }
          const response = prior?.reply ?? executeReply(base);
          if (!prior && receipts.size < 4096) receipts.set(request.requestId, { fingerprint, reply: response });
          const reply = await response;
          send(reply);
          if (reply.type === 'disposed' && reply.scope === 'document') {
            documentClosed = true;
            window.removeEventListener('message', onInit);
          }
        } finally {
          handling--;
          if (documentClosed && handling === 0) port?.close();
        }
      };
      port.start();
      send({
        ...envelope,
        type: 'hello',
        identity: options.identity,
        features: interactive ? ['mountFrame', 'runtimeControls', 'keyboard', 'scrollSync'] : [],
      });
      void session.mount(parsed.assignment.story, options.root, parsed.assignment).catch((error) => {
        if (!session?.current()) send({ ...envelope, type: 'error', requestId: 'init', error: describeFailure(error) });
      });
    } catch (error) {
      candidate.close();
      throw error;
    } finally {
      initializing = false;
    }
  }
  window.addEventListener('message', onInit);
  if (initialEvent) void onInit(initialEvent);
}
