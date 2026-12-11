import { type AppliedState, BRIDGE_PROTOCOL, type BridgeEvent, decodeRequest, describeFailure } from '@construct/core';
import {
  type CanvasApplied,
  type CanvasEvent,
  decodeCanvasEvent,
  decodeCanvasInit,
  decodeCanvasRequest,
} from '@construct/core/canvas-bridge';
import { requestedAssignmentId } from '@construct/core/frame-request';
import type { FrameIdentity } from '@construct/core/registry-contract';
import { wireKey } from '@construct/core/wire';
import { createDocumentSession, type DocumentOptions, type DocumentSession } from './session';

export interface CanvasEndpointOptions extends Omit<DocumentOptions, 'documentId' | 'emit'> {
  identity: FrameIdentity;
  memberId: string;
  storyId: string;
  assignmentId: string;
  hostOrigin: string;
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
  function send(event: CanvasEvent) {
    if (!decodeCanvasEvent(event)) throw new Error('Invalid P2 endpoint event');
    port?.postMessage(event);
  }
  function emit(event: BridgeEvent) {
    if (event.type === 'ready' || event.type === 'applied') send({ ...event, state: baseApplied(event.state) });
    else if (event.type !== 'hello') send(event);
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
      const envelope = { protocol: BRIDGE_PROTOCOL, documentId: parsed.documentId } as const;
      const session = createDocumentSession({
        ...options,
        documentId: parsed.documentId,
        emit,
        reuseInteractive: options.env.options.mode === 'canvas',
      });
      observe?.(session);
      let handling = 0,
        documentClosed = false;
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
          const base = request.type === 'mountFrame' ? request : decodeRequest(request);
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
          const reply = await session.dispatch(base);
          emit(reply);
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
        features: options.env.options.mode === 'canvas' ? ['mountFrame'] : [],
      });
      void session.mount(parsed.assignment.story, options.root, parsed.assignment).catch((error) => {
        if (!session.current()) send({ ...envelope, type: 'error', requestId: 'init', error: describeFailure(error) });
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
