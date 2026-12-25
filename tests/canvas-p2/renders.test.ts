import { expect, test } from 'bun:test';
import type { IssuedJob } from '../../service/canvas-verifier';
import { CaptureLane } from '../../service/capture-lane';
import { CaptureQueue } from '../../service/capture-queue';
import { captureImages, formats, validateImage } from '../../service/render-images';
import type { Cdp } from '../../service/snapshots';

test('warm lanes clear both origins and cookies, keep HTTP cache, recycle at 50, failure and session change', async () => {
  const calls: string[] = [];
  let contexts = 0;
  const connect = async () =>
    ({
      close() {},
      async send(method: string, args: Record<string, unknown>) {
        calls.push(method);
        switch (method) {
          case 'Target.createBrowserContext':
            return { browserContextId: String(++contexts) };
          case 'Target.attachToTarget':
            return { sessionId: 'target' };
          case 'Target.closeTarget':
            return { success: true };
          case 'Browser.getVersion':
            return { product: 'Chromium' };
          case 'Runtime.evaluate':
            return { result: { value: new Uint8Array(600 * 180 * 4) } };
          case 'Storage.clearDataForOrigin':
            expect(args.storageTypes).toBe('all');
            calls.push(String(args.origin));
            break;
        }
        return {};
      },
    }) as unknown as Cdp;
  const lane = new CaptureLane('', () => {}, connect);
  const run = (sessionId: string, status = 'pass') =>
    lane.run(
      {
        url: 'https://host.example/job',
        config: { origin: 'https://renderer.example', identity: { sessionId }, deadlineMs: 500, mode: 'preview' },
      } as IssuedJob,
      async () => {
        expect(calls.slice(-5)).toEqual([
          'Storage.clearDataForOrigin',
          'https://renderer.example',
          'Storage.clearDataForOrigin',
          'https://host.example',
          'Storage.clearCookies',
        ]);
        return { status };
      },
    );
  try {
    for (let i = 0; i < 50; i++) await run('a');
    expect(contexts).toBe(1);
    await run('a');
    await run('b', 'fail');
    await run('b');
    expect(contexts).toBe(4);
    expect(calls.filter((c) => c === 'Target.closeTarget')).toHaveLength(53);
    expect(calls).not.toContain('Network.clearBrowserCache');
  } finally {
    await lane.close();
  }
});

test('two background lanes leave one slot for interactive jobs and visible work jumps the queue', async () => {
  const queue = new CaptureQueue();
  const order: string[] = [];
  const release = Promise.withResolvers<void>();
  const add = (key: string, priority: number) =>
    queue.enqueue({
      id: 'canvas',
      key,
      priority,
      cancel: () => {},
      run: async () => {
        order.push(key);
        await release.promise;
      },
    });
  add('a', 2);
  add('b', 2);
  add('c', 2);
  add('check', 1);
  add('other', 1);
  add('visible', 0);
  await Bun.sleep(1);
  expect(order).toEqual(['a', 'b', 'check']);
  release.resolve();
  await Bun.sleep(1);
  expect(order.slice(3)).toEqual(['visible', 'other', 'c']);
  queue.close();
});

test('capture enforces signatures, dimensions, pixel and byte limits and preserves the largest lossy fallback', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex');
  expect(() => validateImage(png, formats[0], 2, 1)).toThrow();
  expect(() => validateImage(png, formats[0], 4096, 4096)).toThrow();
  expect(() => validateImage(png, formats[1], 1, 1)).toThrow();
  for (const policy of formats) expect(() => validateImage(Buffer.alloc(policy.bytes + 1), policy, 1, 1)).toThrow();
  const webp = Buffer.from('524946461600000057454250565038200a000000101d009d012a01000100', 'hex');
  const cdp = {
    send: async (_: string, p: { format: string }) => ({
      data: (p.format === 'png' ? Buffer.alloc(4194305) : webp).toString('base64'),
    }),
  } as unknown as Cdp;
  const result = await captureImages(cdp, 'session', { width: 1, height: 1, dpr: 1 });
  expect(result.images.map((i) => i.info.tier)).toEqual(['m']);
  expect(result.message).toContain('byte bound');
});

test('3. a full queue displaces the newest prerenders for a check and a visible render', async () => {
  const q = new CaptureQueue();
  const gate = Promise.withResolvers<void>();
  const deferred: string[] = [];
  const add = (key: string, priority: number) =>
    q.enqueue({
      id: 'canvas',
      key,
      priority,
      cancel: () => {},
      defer: () => deferred.push(key),
      run: () => gate.promise,
    });
  try {
    for (let i = 0; i < 3; i++) add(`busy${i}`, 0);
    for (let i = 0; i < 2048; i++) add(String(i), 2);
    expect(add('check', 1)).toBe(true);
    expect(add('visible', 0)).toBe(true);
    expect(deferred).toEqual(['2047', '2046']);
    expect(add('more', 2)).toBe(false);
  } finally {
    q.close();
    gate.resolve();
  }
});
