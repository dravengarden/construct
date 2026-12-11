import { BRIDGE_PROTOCOL, type BridgeEvent, decodeEvent, type MountAssignment } from '@construct/core/bridge';
import { type DeviceId, frameGeometry, type Orientation, type Shell } from '@construct/device-catalogue';
import { afterEach, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import type {} from '../conformance/frame-entry';
import type {} from '../conformance/frame-session-entry';

let nextDocument = 0;
const clients: Client[] = [];
class Client {
  readonly iframe: HTMLIFrameElement;
  readonly id = `test-document-${++nextDocument}`;
  readonly channel = new MessageChannel();
  readonly events: BridgeEvent[] = [];
  readonly invalid: unknown[] = [];
  private request = 0;
  generation = 0;
  closed = false;

  constructor(
    mode: 'canvas' | 'capture' = 'canvas',
    theme = 'dark',
    device?: { id: DeviceId; orientation: Orientation; shell: Shell },
  ) {
    this.iframe = document.createElement('iframe');
    this.iframe.dataset.testid = this.id;
    const viewport = device
      ? frameGeometry(device.id, device.orientation, device.shell).viewport
      : { width: 540, height: 500 };
    this.iframe.style.cssText = `width:${viewport.width}px;height:${viewport.height}px;border:0;display:block`;
    this.iframe.src = `/format/conformance/frame.html?mode=${mode}&theme=${theme}${device ? `&device=${device.id}&orientation=${device.orientation}&shell=${device.shell}` : ''}`;
    document.body.append(this.iframe);
    this.channel.port1.onmessage = (event) => {
      const decoded = decodeEvent(event.data);
      if (!decoded) {
        this.invalid.push(event.data);
        return;
      }
      this.events.push(decoded);
      if (decoded.type === 'mounting' || decoded.type === 'ready') this.generation = decoded.generation;
    };
    this.channel.port1.start();
    clients.push(this);
  }
  get window() {
    return this.iframe.contentWindow!;
  }
  get harness() {
    return this.window.__constructHarness!;
  }
  async connect(assignment: MountAssignment) {
    await expect
      .poll(() => !!this.window.__constructHarness || this.window.__constructFrameError, { timeout: 25000 })
      .toBeTruthy();
    expect(this.window.__constructFrameError).toBeUndefined();
    this.window.postMessage(
      { type: 'construct-init', protocol: BRIDGE_PROTOCOL, documentId: this.id, assignment },
      location.origin,
      [this.channel.port2],
    );
    await this.wait((e) => e.type === 'hello');
    return this;
  }
  async wait<T extends BridgeEvent>(predicate: (event: BridgeEvent) => event is T): Promise<T>;
  async wait(predicate: (event: BridgeEvent) => boolean): Promise<BridgeEvent>;
  async wait(predicate: (event: BridgeEvent) => boolean) {
    await expect.poll(() => this.events.find(predicate), { timeout: 20000 }).toBeTruthy();
    return this.events.find(predicate)!;
  }
  async ready(generation?: number) {
    return this.wait(
      (e): e is Extract<BridgeEvent, { type: 'ready' }> =>
        e.type === 'ready' && (generation === undefined || e.generation === generation),
    );
  }
  async send(payload: Record<string, unknown>, generation = this.generation, requestId = `request-${++this.request}`) {
    const from = this.events.length;
    const frameScope = payload.type !== 'dispose' || payload.scope !== 'document';
    this.channel.port1.postMessage({
      protocol: BRIDGE_PROTOCOL,
      documentId: this.id,
      requestId,
      ...(frameScope ? { generation } : {}),
      ...payload,
    });
    const find = () => this.events.slice(from).find((e) => 'requestId' in e && e.requestId === requestId);
    await expect.poll(find, { timeout: 20000 }).toBeTruthy();
    return find()!;
  }
  async close() {
    const result = await this.send({ type: 'dispose', scope: 'document' });
    if (result.type === 'disposed') this.closed = true;
    return result;
  }
  release() {
    this.channel.port1.close();
    this.iframe.remove();
  }
}
const overview = (mode: 'auto' | 'controlled' = 'auto'): MountAssignment => ({ story: 'Overview', playMode: mode });
function selection(c: Client) {
  return c.window.document.querySelector('[data-testid="increment"]')?.textContent;
}
function trace(c: Client) {
  return c.harness.diagnostics().trace;
}
afterEach(() => {
  for (const client of clients.splice(0)) client.release();
});

it('keeps story and document teardown distinct, waits for async release, and remounts the same document', async () => {
  const c = await new Client().connect(overview());
  const first = await c.ready();
  expect(selection(c)).toBe('Selection 4');
  expect(first.state.script?.cursor).toBe(2);
  const frameDispose = await c.send({ type: 'dispose', scope: 'frame' });
  expect(frameDispose).toMatchObject({ type: 'disposed', scope: 'frame', generation: first.generation });
  expect(trace(c)).toContain('release-end:base');
  expect(trace(c)).not.toContain('beforeAll-release-start');
  expect(c.window.document.querySelector('[data-testid="tasks"]')).toBeNull();
  await c.harness.mount({ story: 'Second', playMode: 'auto' });
  const second = await c.ready(first.generation + 1);
  expect(second.documentId).toBe(first.documentId);
  expect(trace(c).filter((x) => x === 'beforeAll')).toHaveLength(1);
  expect(await c.send({ type: 'dispose', scope: 'frame' }, first.generation)).toMatchObject({
    type: 'error',
    error: { tag: 'StaleGeneration' },
  });
  expect(await c.harness.updateLocal({ title: 'Local adapter reset' })).toBe('reset');
  expect((await c.ready(second.generation + 1)).state.args.title).toBe('Local adapter reset');
  expect(trace(c).filter((x) => x === 'beforeAll')).toHaveLength(1);
  expect(await c.send({ type: 'dispose', scope: 'frame' })).toMatchObject({ type: 'disposed', scope: 'frame' });
  expect(trace(c)).not.toContain('beforeAll-release-start');
  expect(await c.close()).toMatchObject({ type: 'disposed', scope: 'document' });
  expect(trace(c).slice(-2)).toEqual(['beforeAll-release-start', 'beforeAll-release-end']);
  expect(trace(c).filter((x) => x === 'beforeAll-release-end')).toHaveLength(1);
  expect(c.harness.diagnostics().released).toEqual(['base', 'base', 'base']);
  expect(c.invalid).toEqual([]);
});

it('controls a real CSF Script without double play, and reset/update preserve inputs but reset state', async () => {
  const c = await new Client().connect(overview('controlled'));
  let ready = await c.ready();
  expect(selection(c)).toBe('Selection 2');
  expect(ready.state.script).toMatchObject({ cursor: 0, total: 2 });
  expect(trace(c).filter((x) => x.startsWith('play:'))).toEqual([]);
  const step = await c.send({ type: 'stepScript' }, c.generation, 'step-once');
  expect(step).toMatchObject({ type: 'applied', state: { script: { cursor: 1 } } });
  expect(selection(c)).toBe('Selection 3');
  // Retrying a one-shot request cannot perform another step.
  await c.send({ type: 'stepScript' }, c.generation, 'step-once');
  expect(selection(c)).toBe('Selection 3');
  expect(await c.send({ type: 'runScript' })).toMatchObject({ type: 'applied', state: { script: { cursor: 2 } } });
  expect(selection(c)).toBe('Selection 4');
  const update = await c.send({ type: 'updateArgs', args: { title: 'Updated title' } });
  expect(update).toMatchObject({
    type: 'applied',
    appliedGeneration: ready.generation + 1,
    state: { args: { title: 'Updated title' }, script: { cursor: 0 } },
  });
  ready = await c.ready(ready.generation + 1);
  expect(selection(c)).toBe('Selection 2');
  expect(c.window.document.querySelector('h1')?.textContent).toBe('Updated title');
  await c.send({ type: 'stepScript' });
  expect(await c.send({ type: 'resetScript' })).toMatchObject({
    type: 'applied',
    state: { args: { title: 'Updated title' }, script: { cursor: 0 } },
  });
  expect(selection(c)).toBe('Selection 2');
  expect(await c.close()).toMatchObject({ type: 'disposed', scope: 'document' });
  const auto = await new Client().connect(overview());
  const initial = await auto.ready();
  expect(await auto.send({ type: 'runScript' })).toMatchObject({ type: 'error', error: { tag: 'InvalidMode' } });
  expect(await auto.send({ type: 'updateArgs', args: { title: 'Auto update' } })).toMatchObject({
    type: 'applied',
    appliedGeneration: initial.generation + 1,
    state: { script: { cursor: 2 } },
  });
  expect(selection(auto)).toBe('Selection 4');
  expect(trace(auto).filter((x) => x.startsWith('play:'))).toHaveLength(4);
  await auto.close();
  const invalid = await new Client().connect({ story: 'Second', playMode: 'controlled' });
  expect(await invalid.wait((e) => e.type === 'error')).toMatchObject({ type: 'error', error: { tag: 'InvalidMode' } });
  await invalid.close();
});

it('switches scoped Fixture/latency/failure alternatives with only selected acquisitions and applied reports', async () => {
  const c = await new Client().connect(overview('controlled'));
  const first = await c.ready();
  const slot = first.state.fixtures.find((s) => s.choices.some((choice) => choice.name === 'base'))!.slot;
  expect(c.harness.diagnostics().acquired).toEqual(['base']);
  expect(await c.send({ type: 'setLatency', slot, name: 'missing' })).toMatchObject({
    type: 'error',
    error: { tag: 'InvalidFixture' },
  });
  expect(c.harness.diagnostics().released).toEqual([]);
  expect(await c.send({ type: 'setFixture', slot, name: 'huge' })).toMatchObject({ type: 'applied' });
  expect(c.harness.diagnostics().acquired).toEqual(['base', 'huge']);
  expect(c.harness.diagnostics().released).toEqual(['base']);
  expect(await c.send({ type: 'setLatency', slot, name: 'slow' })).toMatchObject({ type: 'applied' });
  expect(c.harness.diagnostics().acquired).toEqual(['base', 'huge', 'huge-slow']);
  expect(trace(c).indexOf('release-end:huge')).toBeLessThan(trace(c).indexOf('acquire:huge-slow'));
  const selected = c.harness.state()?.selection;
  expect(await c.send({ type: 'updateArgs', args: { title: 'Preserve selected Fixture' } })).toMatchObject({
    type: 'applied',
    state: { selection: selected, script: { cursor: 0 } },
  });
  expect(c.harness.diagnostics().acquired).toEqual(['base', 'huge', 'huge-slow', 'huge-slow']);
  expect(await c.send({ type: 'setFixture', slot, name: 'base' })).toMatchObject({ type: 'applied' });
  expect(await c.send({ type: 'injectFailure', slot, name: 'unavailable' })).toMatchObject({ type: 'applied' });
  expect(c.window.document.querySelector('[data-testid="domain-error"]')?.textContent).toBe('Tasks unavailable');
  expect(c.events.some((e) => e.type === 'render-error')).toBe(false);
  expect(c.harness.diagnostics().acquired).toEqual(['base', 'huge', 'huge-slow', 'huge-slow', 'base', 'failure']);
  await c.close();
  expect(c.harness.diagnostics().released).toEqual(c.harness.diagnostics().acquired);
});

it('rejects update before ready, cancels a delayed loader and does not publish a late mount', async () => {
  const c = await new Client().connect({ story: 'Delayed', playMode: 'auto' });
  await expect.poll(() => trace(c).includes('loader:delayed-start')).toBe(true);
  expect(await c.send({ type: 'updateArgs', args: { title: 'Too early' } })).toMatchObject({
    type: 'error',
    error: { tag: 'NotReady' },
  });
  expect(await c.send({ type: 'dispose', scope: 'frame' })).toMatchObject({ type: 'disposed', scope: 'frame' });
  expect(trace(c)).toContain('abort:settled');
  expect(trace(c)).toContain('loader:delayed-end');
  expect(c.events.some((e) => e.type === 'ready')).toBe(false);
  expect(c.harness.diagnostics().acquired).toEqual([]);
  await c.harness.mount({ story: 'Second', playMode: 'auto' });
  await c.ready(2);
  await c.close();
});

it('rejects update while Script is busy, dispose awaits its cancellation, and cancels successor during replacement', async () => {
  const c = await new Client().connect({ story: 'DelayedScript', playMode: 'controlled' });
  await c.ready();
  const script = c.send({ type: 'runScript' });
  await expect.poll(() => trace(c).includes('script:delayed-start')).toBe(true);
  expect(await c.send({ type: 'updateArgs', args: { title: 'Busy' } })).toMatchObject({
    type: 'error',
    error: { tag: 'Busy' },
  });
  expect(await c.send({ type: 'dispose', scope: 'frame' })).toMatchObject({ type: 'disposed', scope: 'frame' });
  expect(trace(c)).toContain('script:delayed-end');
  expect(trace(c)).not.toContain('script:late-click');
  expect(await script).toMatchObject({ type: 'error' });
  await c.harness.mount({ story: 'Second', playMode: 'auto' });
  const second = await c.ready(2);
  const update = c.send({ type: 'updateArgs', args: { title: 'Never mount' } }, second.generation);
  await expect.poll(() => trace(c).filter((x) => x === 'release-start:base').length).toBe(2);
  expect(await c.close()).toMatchObject({ type: 'disposed', scope: 'document' });
  expect(await update).toMatchObject({ type: 'error' });
  expect(c.events.filter((e) => e.type === 'mounting')).toHaveLength(2);
  expect(trace(c).slice(-2)).toEqual(['beforeAll-release-start', 'beforeAll-release-end']);
});

it('capture freeze holds time after ACK; reset requires final document ACK and fresh document', async () => {
  const c = await new Client('capture').connect(overview('controlled'));
  const first = await c.ready();
  await c.send({ type: 'stepScript' });
  const frozen = await c.send({ type: 'freeze' });
  expect(frozen.type).toBe('applied');
  if (frozen.type !== 'applied') throw new Error('Expected freeze ACK');
  const time = frozen.state.clock;
  const effectTime = c.harness.effectClockNow();
  expect(effectTime).toEqual({ date: time.date, performance: time.performance });
  let fired = false;
  void c.harness.timer().then(() => {
    fired = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(c.harness.time()).toEqual(time);
  expect(c.harness.effectClockNow()).toEqual(effectTime);
  expect(fired).toBe(false);
  const reset = await c.send({ type: 'resetScript' });
  expect(reset.type).toBe('remount-required');
  if (reset.type !== 'remount-required') throw new Error('Required a fresh document');
  expect(await c.send({ type: 'stepScript' })).toMatchObject({ type: 'error', error: { tag: 'NotReady' } });
  expect(await c.close()).toMatchObject({ type: 'disposed', scope: 'document' });
  const next = await new Client('capture').connect(reset.assignment);
  const ready = await next.ready();
  expect(ready.documentId).not.toBe(first.documentId);
  expect(ready.state.script?.cursor).toBe(0);
  expect(selection(next)).toBe('Selection 2');
  await next.close();
});

it('reports structured missing-service Cause, rejects unsupported/malformed requests and isolates iframes', async () => {
  const missing = await new Client().connect({ story: 'Missing', playMode: 'auto' });
  expect(await missing.wait((e) => e.type === 'render-error')).toMatchObject({
    type: 'render-error',
    error: {
      tag: 'MissingService',
      service: 'example/Tasks',
      cause: expect.arrayContaining([expect.objectContaining({ kind: 'Fail', tag: 'MissingService' })]),
    },
  });
  await missing.close();
  const a = await new Client().connect(overview('controlled'));
  const b = await new Client().connect(overview('controlled'));
  await a.ready();
  await b.ready();
  await a.send({ type: 'stepScript' });
  expect(selection(a)).toBe('Selection 3');
  expect(selection(b)).toBe('Selection 2');
  for (const type of ['settings', 'action', 'keyboard', 'focus', 'unknown']) {
    expect(await a.send({ type })).toMatchObject({ type: 'error', error: { tag: 'InvalidMessage' } });
  }
  expect(await a.send({ type: 'updateArgs', args: { title: 123 } })).toMatchObject({
    type: 'error',
    error: { tag: 'InvalidTarget' },
  });
  expect(await a.send({ type: 'updateArgs', args: { title: 'x'.repeat(5000) } })).toMatchObject({
    type: 'error',
    error: { tag: 'InvalidMessage' },
  });
  expect(await a.send({ type: 'updateArgs', args: { unknown: 'x' } })).toMatchObject({
    type: 'error',
    error: { tag: 'InvalidTarget' },
  });
  expect(await a.send({ type: 'awaitIdle' }, 999)).toMatchObject({ type: 'error', error: { tag: 'StaleGeneration' } });
  expect(await a.send({ type: 'awaitIdle', documentId: 'stale-document' })).toMatchObject({
    type: 'error',
    error: { tag: 'StaleDocument' },
  });
  expect(await a.send({ type: 'awaitIdle', protocol: 1 })).toMatchObject({
    type: 'error',
    error: { tag: 'InvalidMessage' },
  });
  await a.close();
  await b.close();
});

it('requires the exact parent source and origin before accepting a fresh MessageChannel', async () => {
  const c = new Client();
  await expect.poll(() => !!c.window.__constructHarness, { timeout: 25000 }).toBe(true);
  const wrongOrigin = new MessageChannel();
  const wrongSource = new MessageChannel();
  const unexpected: unknown[] = [];
  wrongOrigin.port1.onmessage = (e) => unexpected.push(e.data);
  wrongSource.port1.onmessage = (e) => unexpected.push(e.data);
  const data = { type: 'construct-init', protocol: 2, documentId: 'unaccepted', assignment: overview() };
  c.window.dispatchEvent(
    new MessageEvent('message', {
      data,
      origin: 'https://unaccepted.invalid',
      source: window,
      ports: [wrongOrigin.port2],
    }),
  );
  c.window.dispatchEvent(
    new MessageEvent('message', { data, origin: location.origin, source: c.window, ports: [wrongSource.port2] }),
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(unexpected).toEqual([]);
  wrongOrigin.port1.close();
  wrongOrigin.port2.close();
  wrongSource.port1.close();
  wrongSource.port2.close();
  await c.connect(overview());
  await c.ready();
  await c.close();
});

it('does not acknowledge cleanup of an uncooperative loader that never settles', async () => {
  const c = await new Client('capture').connect({ story: 'Uncooperative', playMode: 'auto' });
  await expect.poll(() => trace(c).includes('loader:uncooperative')).toBe(true);
  expect(await c.close()).toMatchObject({ type: 'error', error: { tag: 'IdleTimeout' } });
  expect(c.events.some((e) => e.type === 'disposed')).toBe(false);
});

it('uses catalogue geometry in the actual renderer document, not an independent preset table', async () => {
  const device = { id: 'iphone18Pro' as const, orientation: 'landscape' as const, shell: 'pwa' as const };
  const expected = frameGeometry(device.id, device.orientation, device.shell);
  const c = await new Client('capture', 'light', device).connect({ story: 'Pure', playMode: 'auto' });
  await c.ready();
  expect(c.harness.diagnostics().catalogueGeometry).toEqual(expected);
  expect([c.window.innerWidth, c.window.innerHeight, c.window.devicePixelRatio]).toEqual([
    expected.viewport.width,
    expected.viewport.height,
    expected.viewport.dpr,
  ]);
  expect(
    c.window.getComputedStyle(c.window.document.documentElement).getPropertyValue('--construct-safe-area-left'),
  ).toBe(`${expected.geometry.safe.left}px`);
  await c.close();
});

it('strict screenshot: full Scene after normal Script play in capture mode', async () => {
  const c = await new Client('capture', 'dark').connect(overview());
  await c.ready();
  expect(selection(c)).toBe('Selection 4');
  expect(c.window.document.querySelector('.scene h1')?.textContent).toBe('Overview tasks');
  expect(await c.send({ type: 'freeze' })).toMatchObject({ type: 'applied' });
  await expect.element(page.getByTestId(c.id)).toMatchScreenshot('p1-overview', {
    comparatorName: 'pixelmatch',
    comparatorOptions: { allowedMismatchedPixels: 0, threshold: 0, includeAA: true },
  });
  expect(await c.close()).toMatchObject({ type: 'disposed', scope: 'document' });
});

it('strict screenshot: async Model/Connector with resolved Fixture in capture mode', async () => {
  const c = await new Client('capture', 'light').connect({ story: 'Async', playMode: 'auto' });
  await c.ready();
  expect(c.window.document.querySelector('[data-testid="task-count"]')?.textContent).toContain('3 tasks');
  expect(await c.send({ type: 'freeze' })).toMatchObject({ type: 'applied' });
  await expect.element(page.getByTestId(c.id)).toMatchScreenshot('p1-async', {
    comparatorName: 'pixelmatch',
    comparatorOptions: { allowedMismatchedPixels: 0, threshold: 0, includeAA: true },
  });
  expect(await c.close()).toMatchObject({ type: 'disposed', scope: 'document' });
});
