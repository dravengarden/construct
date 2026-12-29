export interface MeasureConfig {
  host: string;
  dev: string;
  batch: string;
  canvases: string[];
}

// This function is serialized into Chromium and the Web Inspector bootstrap.
// It only observes the deployed Host and the run's explicitly owned renderer.
export function installMeter(config: MeasureConfig) {
  const tracePattern = /^(?:acquire:[a-z0-9-]+|release-end:[a-z0-9-]+|beforeAll-release-end)$/;
  if (
    location.origin === config.dev &&
    location.pathname.startsWith('/__construct/v2/frame/') &&
    window !== window.top
  ) {
    Reflect.set(window, '__constructMeasureTrace', (event: string) => {
      if (tracePattern.test(event))
        window.parent.postMessage(
          { t12: config.batch, event, time: performance.timeOrigin + performance.now() },
          config.host,
        );
    });
    return;
  }
  const canvas = new URLSearchParams(location.search).get('canvas');
  if (location.origin !== config.host || window !== window.top || !canvas || !config.canvases.includes(canvas)) return;
  if (Reflect.get(window, 'constructMeasure')) return;
  const now = () => performance.now();
  const rows = () =>
    Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe[data-pool-slot]')).map((el) => ({
      slot: el.dataset.poolSlot ?? '',
      member: el.dataset.poolMember ?? '',
      phase: el.dataset.poolPhase ?? '',
      document: el.dataset.documentId ?? '',
      generation: Number(el.dataset.generation),
      graph: Number(el.dataset.graphRevision),
      src: el.getAttribute('src')?.split('?')[0] ?? '',
    }));
  const snapshot = () => {
    const pool = document.querySelector<HTMLElement>('[data-testid="canvas-pool"]');
    const host = document.querySelector<HTMLElement>('[data-testid="construct-canvas-document"]');
    return {
      tier: document.documentElement?.dataset.constructTier ?? null,
      capacity: Number(pool?.dataset.capacity ?? 0),
      slots: Number(pool?.dataset.slotCount ?? 0),
      gesture: pool?.dataset.gesture === 'true',
      session: host?.dataset.policySession ?? null,
      layout: host?.dataset.layoutRevision ?? null,
      frames: rows(),
    };
  };
  type Mark = { at: number; label: string; info: Record<string, string | number | boolean>; heapBytes: number | null };
  type Change = { at: number; value: ReturnType<typeof snapshot> };
  type Pan = { start: number; end: number | null; gaps: number[] };
  const marks: Mark[] = [];
  const changes: Change[] = [];
  const pans: Pan[] = [];
  const fixtureEvents: { at: number; event: string; slot: string; member: string; document: string }[] = [];
  const frameRegistry = new Map<MessageEventSource, ReturnType<typeof rows>[number]>();
  let dropped = 0;
  let prior = '';
  let active: Pan | undefined;
  let raf = 0;
  let last = 0;
  const tick = (time: number) => {
    if (!active) return;
    if (active.gaps.length < 6000) active.gaps.push(time - last);
    else dropped++;
    last = time;
    raf = requestAnimationFrame(tick);
  };
  function mark(label: string, info: Mark['info'] = {}) {
    const at = now();
    const heap = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize;
    if (marks.length < 128) marks.push({ at, label: label.slice(0, 64), info, heapBytes: heap ?? null });
    else dropped++;
    return at;
  }
  function sample() {
    const value = snapshot();
    const signature = JSON.stringify(value);
    if (signature === prior) return;
    prior = signature;
    const at = now();
    for (const [i, iframe] of document.querySelectorAll<HTMLIFrameElement>('iframe[data-pool-slot]').entries()) {
      if (iframe.contentWindow && value.frames[i] && frameRegistry.size < 512)
        frameRegistry.set(iframe.contentWindow, value.frames[i]!);
    }
    if (changes.length < 1200) changes.push({ at, value });
    else dropped++;
    if (value.gesture && !active && pans.length < 64) {
      active = { start: at, end: null, gaps: [] };
      pans.push(active);
      last = at;
      raf = requestAnimationFrame(tick);
    } else if (!value.gesture && active) {
      active.end = at;
      active = undefined;
      cancelAnimationFrame(raf);
    }
  }
  addEventListener('message', (event: MessageEvent) => {
    if (event.origin !== config.dev || !event.source || event.data?.t12 !== config.batch) return;
    const frame = frameRegistry.get(event.source);
    if (!frame || typeof event.data.event !== 'string' || !tracePattern.test(event.data.event)) return;
    if (fixtureEvents.length < 2048) {
      fixtureEvents.push({
        at: Number(event.data.time) - performance.timeOrigin,
        event: event.data.event,
        slot: frame.slot,
        member: frame.member,
        document: frame.document,
      });
    } else dropped++;
  });
  new MutationObserver(sample).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      'src',
      'data-pool-phase',
      'data-pool-slot',
      'data-slot-count',
      'data-document-id',
      'data-generation',
      'data-graph-revision',
      'data-gesture',
      'data-capacity',
      'data-construct-tier',
      'data-policy-session',
      'data-layout-revision',
    ],
  });
  addEventListener('visibilitychange', () => mark(document.visibilityState));
  addEventListener('pagehide', () => {
    mark('pagehide');
    const archive = Reflect.get(window, '__constructMeasureArchive');
    if (typeof archive === 'function') void Promise.resolve(archive(read())).catch(() => undefined);
  });
  mark('observer-attached');
  sample();
  function read() {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return {
      canvas,
      timeOrigin: performance.timeOrigin,
      navigation: nav?.toJSON() ?? null,
      browser: navigator.userAgent,
      dpr: devicePixelRatio,
      viewport: { width: innerWidth, height: innerHeight },
      coarse: matchMedia('(pointer: coarse)').matches,
      memoryHintGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null,
      saveData: (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData ?? null,
      marks,
      changes,
      pans,
      fixtureEvents,
      dropped,
    };
  }
  async function upload(label: string) {
    if (!/^[a-zA-Z0-9-]{1,48}$/.test(label)) throw new Error('Use a short measurement run label');
    const csrf = document.querySelector<HTMLMetaElement>('meta[name="construct-csrf"]')?.content;
    if (!csrf) throw new Error('Construct Canvas CSRF marker missing');
    const run = crypto.randomUUID();
    let text = JSON.stringify({ label, run, ...read() });
    let encoding: 'json' | 'gzip' = 'json';
    if (new Blob([text]).size > 2_000_000)
      throw new Error('Measurement exceeds input limit; save constructMeasure.read()');
    if (typeof CompressionStream === 'function') {
      const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
      const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      let binary = '';
      for (let start = 0; start < bytes.length; start += 2048)
        binary += String.fromCharCode(...bytes.subarray(start, start + 2048));
      text = btoa(binary);
      encoding = 'gzip';
    }
    if (text.length > 300_000) throw new Error('Measurement exceeds upload limit; save constructMeasure.read()');
    const size = 250;
    const total = Math.ceil(text.length / size);
    for (let start = 0; start < total; start += 48) {
      const events = Array.from({ length: Math.min(48, total - start) }, (_, i) => ({
        t: Date.now(),
        level: 'info',
        event: 'host.t12_sample',
        attrs: {
          batch: config.batch,
          run,
          part: start + i,
          total,
          encoding,
          data: text.slice((start + i) * size, (start + i + 1) * size),
        },
      }));
      const result = await fetch('/api/telemetry', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-construct-csrf': csrf },
        body: JSON.stringify({ events }),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      const receipt = (await result.json()) as { accepted?: number; rejected?: number };
      if (!result.ok || receipt.accepted !== events.length || receipt.rejected !== 0)
        throw new Error(`Measurement upload refused (HTTP ${result.status}, run ${run})`);
    }
    return { label, run, chunks: total };
  }
  const meter = { read, mark, upload, snapshot };
  Reflect.set(window, 'constructMeasure', meter);
  return meter;
}

export type BrowserMeter = NonNullable<ReturnType<typeof installMeter>>;
export type BrowserSample = ReturnType<BrowserMeter['read']>;

export function meterFromWindow() {
  const measure = Reflect.get(window, 'constructMeasure') as BrowserMeter | undefined;
  if (!measure) throw new Error('Canvas measurement observer missing');
  return measure;
}
