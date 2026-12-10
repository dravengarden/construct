import {
  BRIDGE_PROTOCOL,
  type BridgeEvent,
  type BridgeInit,
  decodeEvent,
  decodeInit,
  decodeRequest,
  describeFailure,
} from '@construct/core';
import { createDocumentSession, type DocumentOptions, type DocumentSession } from './session';

// A document-local receiver. Only the configured parent/origin can transfer
// the port. No service relay, no Host-side adopter graph, no legacy v1 changes.
export function attachBridge(
  options: Omit<DocumentOptions, 'documentId' | 'emit'>,
  expectedOrigin: string,
  observe?: (session: DocumentSession) => void,
) {
  let port: MessagePort | undefined;
  let init: BridgeInit | undefined;
  function send(event: BridgeEvent) {
    if (!decodeEvent(event)) throw new Error('Unbounded or invalid protocol-2 event');
    port?.postMessage(event);
  }
  function onInit(event: MessageEvent) {
    if (port || event.source !== window.parent || event.origin !== expectedOrigin || event.ports.length !== 1) return;
    const parsed = decodeInit(event.data);
    if (!parsed) return;
    init = parsed;
    port = event.ports[0]!;
    const envelope = { protocol: BRIDGE_PROTOCOL, documentId: parsed.documentId };
    const session = createDocumentSession({ ...options, ...envelope, emit: send });
    observe?.(session);
    port.onmessage = async (message: MessageEvent) => {
      const request = decodeRequest(message.data);
      if (!request) {
        const value: unknown = message.data;
        if (typeof value === 'object' && value !== null && Reflect.get(value, 'documentId') === parsed.documentId) {
          const requestId = Reflect.get(value, 'requestId');
          if (typeof requestId === 'string' && /^[A-Za-z0-9_.:/-]{1,128}$/.test(requestId))
            send({
              ...envelope,
              type: 'error',
              requestId,
              error: { tag: 'InvalidMessage', message: 'Invalid or unsupported protocol-2 command' },
            });
        }
        return;
      }
      const reply = await session.dispatch(request);
      send(reply);
      if (reply.type === 'disposed' && reply.scope === 'document') {
        port?.close();
        window.removeEventListener('message', onInit);
      }
    };
    port.start();
    send({ ...envelope, type: 'hello' });
    void session.mount(parsed.assignment.story, options.root, parsed.assignment).catch((error) => {
      // Mount emits generation-scoped render failures. If no generation
      // could be allocated (invalid assignment), surface a typed init error.
      if (!session.current()) send({ ...envelope, type: 'error', requestId: 'init', error: describeFailure(error) });
    });
  }
  window.addEventListener('message', onInit);
  return { identity: () => init?.documentId };
}
