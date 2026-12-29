import { describe, expect, test } from 'bun:test';
import { type BridgeEnv, HostBridge, type PortLike } from '../host/src/bridge';
import { FALLBACK_DEVICES, geometryFor, resolveDevice } from '../host/src/devices';
import { requestedHeight } from '../host/src/keyboard';
import { parseView, serializeView, storyFrameUrl, viewSpec } from '../host/src/viewState';
import { widgetItems } from '../host/src/Widget';

function fakeEnv() {
  const ports: Array<PortLike & { sent: unknown[]; closed: boolean }> = [];
  const inits: Array<{ m: unknown; origin: string }> = [];
  const env: BridgeEnv = {
    createChannel() {
      const p = {
        sent: [] as unknown[],
        closed: false,
        onmessage: null as PortLike['onmessage'],
        postMessage(m: unknown) {
          this.sent.push(m);
        },
        close() {
          this.closed = true;
        },
      };
      ports.push(p);
      return { port1: p, port2: {} };
    },
    postInit: (m, origin) => inits.push({ m, origin }),
    nonce: () => 'n',
  };
  return { env, ports, inits };
}

const ready = { type: 'ready', buildId: 'b1', storyId: 's', protocol: 1, leader: 'Control+Backquote' };

describe('HostBridge', () => {
  test('posts init to the exact publication origin and queues args until ready', () => {
    const { env, ports, inits } = fakeEnv();
    const got: string[] = [];
    const b = new HostBridge(env, (m) => got.push(m.type));
    b.connect('https://storybook-x.columbus.stormbird.xyz');
    expect(inits[0]).toEqual({
      m: { type: 'sbr-init', protocol: 1, nonce: 'n' },
      origin: 'https://storybook-x.columbus.stormbird.xyz',
    });
    b.send({ type: 'args', patch: { a: 1 } });
    b.send({ type: 'args', patch: { b: 2 } });
    b.send({ type: 'runtime-settings', patch: { runState: 'running' } });
    b.send({ type: 'runtime-action', action: 'play' });
    expect(ports[0]!.sent).toEqual([]);
    ports[0]!.onmessage!({ data: ready });
    expect(got).toEqual(['ready']);
    expect(ports[0]!.sent).toEqual([
      { type: 'runtime-settings', patch: { runState: 'running' } },
      { type: 'args', patch: { a: 1, b: 2 } },
    ]);
    b.send({ type: 'runtime-action', action: 'play' });
    expect(ports[0]!.sent.at(-1)).toEqual({ type: 'runtime-action', action: 'play' });
  });

  test('a reload creates a new channel, closes the old port, and ignores it', () => {
    const { env, ports } = fakeEnv();
    const got: string[] = [];
    const b = new HostBridge(env, (m) => got.push(m.type));
    b.connect('https://o');
    ports[0]!.onmessage!({ data: ready });
    const old = ports[0]!;
    const oldHandler = old.onmessage;
    b.connect('https://o');
    expect(old.closed).toBe(true);
    expect(b.isReady).toBe(false);
    oldHandler?.({ data: { type: 'focus', editable: true } });
    expect(got).toEqual(['ready']);
    ports[1]!.onmessage!({ data: { type: 'bogus' } });
    ports[1]!.onmessage!({ data: { ...ready, protocol: 2 } });
    expect(b.isReady).toBe(false);
  });
});

describe('view state and devices', () => {
  test('round-trips URL parameters and drops unknown values', () => {
    const v = parseView(
      '?review=matrix-composer&board=matrix%3Asrc%2Fx.tsx&story=a--b&device=iphone18Pro&o=l&shell=native&kb=pinned&evil=1',
    );
    expect(v).toEqual({
      mode: 'canvas',
      review: 'matrix-composer',
      board: 'matrix:src/x.tsx',
      story: 'a--b',
      device: 'iphone18Pro',
      orientation: 'landscape',
      shell: 'native',
      kb: 'pinned',
    });
    expect(parseView(serializeView(v))).toEqual(v);
    // Legacy cowboy-* review and board prefixes remain compatible during rollout.
    const legacy = parseView('?review=cowboy-composer&board=cowboy%3Asrc%2Fx.tsx&story=a--b');
    expect(legacy).toMatchObject({ review: 'cowboy-composer', board: 'cowboy:src/x.tsx', story: 'a--b' });
    expect(parseView(serializeView(legacy))).toEqual(legacy);
    expect(parseView('?review=javascript:x&shell=zzz').review).toBeNull();
    expect(viewSpec(v)).toBe('1~iphone18Pro~l~native');
    expect(storyFrameUrl('https://storybook-x.columbus.stormbird.xyz', 'a--b', v, true)).toBe(
      'https://storybook-x.columbus.stormbird.xyz/iframe.html?id=a--b&viewMode=story&sbr=1%7Eiphone18Pro%7El%7Enative',
    );
    expect(storyFrameUrl('https://site-x.columbus.stormbird.xyz', 'a--b', v, false, 'dark', 'phone')).toBe(
      'https://site-x.columbus.stormbird.xyz/iframe.html?id=a--b&theme=dark&kind=phone&viewMode=story',
    );
  });

  test('custom devices and fallback geometry', () => {
    const d = resolveDevice('custom:1000x700:tablet', FALLBACK_DEVICES)!;
    expect(geometryFor(d, 'landscape', 'browser').viewport).toEqual({ width: 700, height: 1000 });
    expect(resolveDevice('custom:1x1:tablet', [])).toBeNull();
    expect(requestedHeight('ios-zh', 301, null)).toBe(343);
    expect(requestedHeight('ipad-floating', 313, null)).toBe(0);
    expect(requestedHeight('ios-en', 301, 250)).toBe(250);
  });
});

describe('legacy Story panel', () => {
  test('builds items from runtime schema and arg types', () => {
    const items = widgetItems(
      {
        settings: [{ key: 'runState', label: 'Run state', type: 'select', options: ['idle', 'running'] }],
        actions: [{ key: 'play', label: 'Play' }],
      },
      { runState: 'idle' },
      {
        density: { name: 'density', control: 'select', options: ['compact', 'cozy'] },
        n: { name: 'n', control: 'number', min: 0, max: 2 },
      },
      { density: 'compact', n: 2 },
    );
    expect(items.map((i) => i.id)).toEqual(['setting:runState', 'action:play', 'arg:density', 'arg:n']);
  });
});
