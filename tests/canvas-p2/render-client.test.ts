import { afterEach, expect, test } from 'bun:test';
import { api } from '../../host/src/api';
import { CanvasPool } from '../../host/src/canvas/pool';
import { client, type PreviewEntry, type PreviewInput } from '../../host/src/canvas/previews';
import type { RenderResult } from '../../packages/construct-core/src/preview-contract';

const cleanup: (() => void)[] = [];
function install(name: string, value: unknown) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true });
  cleanup.push(() => {
    if (old) Object.defineProperty(globalThis, name, old);
    else Reflect.deleteProperty(globalThis, name);
  });
}
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});
const input = (id: number, visible = false): PreviewInput => ({
  session: 'test',
  eligible: true,
  request: {
    memberId: String(id),
    priority: visible ? 'visible' : 'other',
    boot: { viewport: { width: 900, height: 900 } },
  } as PreviewInput['request'],
});
function fixture(handler: typeof api.renders) {
  install('devicePixelRatio', 1);
  install('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 0));
  install('cancelAnimationFrame', clearTimeout);
  install(
    'Image',
    class {
      src = '';
      async decode() {}
    },
  );
  const prior = api.renders;
  api.renders = handler;
  cleanup.push(() => {
    api.renders = prior;
  });
  let entries: Record<string, PreviewEntry> = {};
  const service = client(
    'canvas',
    { current: false },
    (v) => {
      entries = v;
    },
    () => {},
  );
  cleanup.push(() => service.close());
  return {
    service,
    images: () =>
      Object.values(entries)
        .filter((e) => e.image)
        .map((e) => e.image!.src),
  };
}
const pending = (memberId: string): RenderResult => ({ memberId, key: memberId, tiers: [], status: 'pending' });

test('1. pending members are promoted once when they enter the viewport', async () => {
  const priorities: string[] = [];
  const { service } = fixture(async (_, requests) =>
    requests.map((r) => {
      priorities.push(r.priority);
      return pending(r.memberId);
    }),
  );
  service.update([input(1)], 1);
  await Bun.sleep(5);
  service.update([input(1, true)], 1);
  await Bun.sleep(5);
  service.update([input(1, true)], 2);
  expect(priorities).toEqual(['other', 'visible']);
});

test('2. reconnect before the initial response resyncs only pending members', async () => {
  const reply = Promise.withResolvers<RenderResult[]>();
  const calls: string[][] = [];
  const { service } = fixture(async (_, requests) => {
    calls.push(requests.map((r) => r.memberId));
    return calls.length === 1 ? reply.promise : requests.map((r) => pending(r.memberId));
  });
  service.update([input(1), input(2)], 1);
  service.complete();
  reply.resolve([pending('1'), { ...pending('2'), status: 'current' }]);
  await Bun.sleep(5);
  expect(calls).toEqual([['1', '2'], ['1']]);
});

test('8. reuse and subsequent warm focus events return focus only from the warm iframe', async () => {
  const iframe = {};
  let focused: unknown;
  const surface = {
    focus() {
      focused = surface;
    },
  };
  install('document', {
    get activeElement() {
      return focused;
    },
    querySelector: () => surface,
  });
  let event!: (e: { type: 'focus' }) => void;
  const connection = {
    subscribe(fn: typeof event) {
      event = fn;
    },
    subscribeFailure() {},
    async mountFrame() {
      focused = iframe;
    },
  };
  const next = { member: { id: 'm' }, key: 'k' };
  const slot = { phase: 'parked', desired: next, connection, iframe };
  const pool = Object.assign(Object.create(CanvasPool.prototype), {
    warm: true,
    slots: [slot],
    desired: new Map([['m', next]]),
    options: {},
    notify() {},
    publish() {},
    recovery: { reportSuccess() {} },
  });
  pool.listen(slot, connection);
  await pool.reuseFrame(slot, next, {});
  expect(focused).toBe(surface);
  focused = iframe;
  event({ type: 'focus' });
  expect(focused).toBe(surface);
  pool.warm = false;
  focused = iframe;
  event({ type: 'focus' });
  expect(focused).toBe(iframe);
});

function nativeOnly(edge: number) {
  return fixture(async (_, requests) =>
    requests.map(({ memberId }) => ({
      ...pending(memberId),
      status: 'current' as const,
      imageKey: memberId,
      tiers: [{ tier: 'l' as const, width: edge, height: edge, sha256: memberId }],
    })),
  );
}
test('9. native-only small images do not consume the large tier budget', async () => {
  const { service, images } = nativeOnly(512);
  service.update(
    Array.from({ length: 30 }, (_, i) => input(i, true)),
    1,
  );
  await Bun.sleep(10);
  expect(images()).toHaveLength(30);
});
test('9. moving the viewport releases native-only large images for visible members', async () => {
  const { service, images } = nativeOnly(900);
  const group = (start: number) => Array.from({ length: 25 }, (_, i) => input(i, i === start));
  service.update(group(0), 1);
  await Bun.sleep(10);
  service.update(group(24), 1);
  await Bun.sleep(10);
  expect(images()).toContain('/api/canvas-renders/24');
  expect(images()).toHaveLength(24);
});
test('9. visible overflow retains reduced copies when there is no small tier', async () => {
  install('document', {
    createElement: () => ({
      getContext: () => ({ drawImage() {} }),
      toDataURL: () => 'data:image/webp;base64,AA==',
    }),
  });
  const { service, images } = nativeOnly(900);
  service.update(
    Array.from({ length: 26 }, (_, i) => input(i, true)),
    1,
  );
  await Bun.sleep(10);
  expect(images()).toHaveLength(26);
  expect(images().filter((src) => src.startsWith('/api/'))).toHaveLength(24);
});
