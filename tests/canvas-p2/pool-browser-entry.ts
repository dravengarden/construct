// Bundled only by the local browser harness; not served by the product.
import { CanvasPool, type DesiredCanvasFrame, type PoolEvent } from '../../host/src/canvas/pool';
import type { CanvasEvent } from '../../packages/construct-core/src/canvas-bridge';
import {
  type CanvasCommand,
  CanvasConnection,
  CanvasConnectionError,
  type FrameAdmission,
} from '../../packages/construct-core/src/canvas-client';
import type { CanvasDocumentPolicy } from '../../shared/canvasNavigation';

let connection: CanvasConnection | undefined;
let iframe: HTMLIFrameElement | undefined;
let events: CanvasEvent[] = [];
let failures: string[] = [];
let joined = false;
let pool: CanvasPool | undefined;
let rawPort: MessagePort | undefined;
let rawDocumentId = '';
let rawEvents: CanvasEvent[] = [];
let poolEvents: PoolEvent[] = [];
const outcome = async <A>(operation: Promise<A>) => {
  try {
    return { ok: true as const, value: await operation };
  } catch (error) {
    return {
      ok: false as const,
      tag: error instanceof CanvasConnectionError ? error.tag : 'Error',
      message: String(error),
    };
  }
};
function start(admission: FrameAdmission, deadline = 10000) {
  rawPort?.close();
  connection?.discard();
  iframe?.remove();
  events = [];
  failures = [];
  joined = false;
  iframe = document.createElement('iframe');
  iframe.sandbox.add('allow-scripts', 'allow-same-origin');
  iframe.width = String(admission.boot.viewport.width);
  iframe.height = String(admission.boot.viewport.height);
  connection = new CanvasConnection(iframe, admission, deadline);
  connection.subscribe((event) => events.push(event));
  connection.subscribeFailure((error) => failures.push(error.tag));
  iframe.src = admission.url;
  document.body.append(iframe);
}
const api = {
  rawStart(admission: FrameAdmission) {
    connection?.discard();
    iframe?.remove();
    rawPort?.close();
    rawEvents = [];
    rawDocumentId = crypto.randomUUID();
    iframe = document.createElement('iframe');
    iframe.sandbox.add('allow-scripts', 'allow-same-origin');
    iframe.width = String(admission.boot.viewport.width);
    iframe.height = String(admission.boot.viewport.height);
    iframe.addEventListener(
      'load',
      () => {
        const channel = new MessageChannel();
        rawPort = channel.port1;
        rawPort.onmessage = (event) => rawEvents.push(event.data);
        rawPort.start();
        iframe!.contentWindow!.postMessage(
          {
            protocol: 2,
            type: 'construct-init',
            documentId: rawDocumentId,
            assignment: admission.assignment,
          },
          admission.origin,
          [channel.port2],
        );
      },
      { once: true },
    );
    iframe.src = admission.url;
    document.body.append(iframe);
  },
  rawSnapshot: () => [...rawEvents],
  rawSend(request: Record<string, unknown>) {
    rawPort!.postMessage({ ...request, protocol: 2, documentId: rawDocumentId });
  },
  async rawWait(type: string) {
    const deadline = performance.now() + 15000;
    while (!rawEvents.some((e) => e.type === type)) {
      if (performance.now() > deadline) throw new Error(`No event: ${type}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  },
  start,
  snapshot: () => ({
    phase: connection?.phase,
    generation: connection?.generation,
    documentId: connection?.documentId,
    features: [...(connection?.features ?? [])],
    state: connection?.state,
    events: [...events],
    failures: [...failures],
    joined,
  }),
  ready: () => outcome(connection!.ready),
  command: (command: CanvasCommand) => outcome(connection!.command(command)),
  canReuse: (next: FrameAdmission) => connection!.canReuse(next),
  mount: (next: FrameAdmission) => outcome(connection!.mountFrame(next)),
  frame: (generation: number) => {
    const first = connection!.disposeFrame(generation);
    joined = first === connection!.disposeFrame(generation);
    return outcome(first);
  },
  document: () => {
    const first = connection!.disposeDocument();
    joined = first === connection!.disposeDocument();
    return outcome(first);
  },
  initPool(policy: CanvasDocumentPolicy) {
    iframe?.remove();
    connection?.discard();
    const root = document.createElement('div');
    document.body.append(root);
    poolEvents = [];
    pool = new CanvasPool(root, policy, {
      onChange: () => undefined,
      onEvent: (event) => poolEvents.push(event),
      deadlineMs: 10000,
      settleMs: 100,
    });
  },
  poolDesired(desired: DesiredCanvasFrame[], capacity: number) {
    for (const target of document.querySelectorAll('[data-live-target]')) target.remove();
    for (const [i, d] of desired.entries()) {
      const target = document.createElement('div');
      target.dataset.liveTarget = d.member.id;
      target.style.cssText = `position:absolute;left:${i * 320}px;top:10px;width:300px;height:300px`;
      document.body.append(target);
    }
    pool!.update(desired, capacity, { inert: false, touchOverview: false });
  },
  poolGesture: (active: boolean) => pool!.setGesture(active),
  poolSnapshot: () => ({ slots: pool!.snapshot, events: [...poolEvents] }),
  poolClose: () => pool!.retireAll(),
};
Reflect.set(window, '__constructTestBridge', api);
