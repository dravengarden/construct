import { bootFor } from '../packages/construct-core/src/admission';
import { normalizeBoot } from '../packages/construct-core/src/identity';
import type { RenderRequest, RenderResult } from '../packages/construct-core/src/preview-contract';
import { isAvaloniaMember, type PublicCanvas } from '../packages/construct-core/src/registry-contract';
import { boundedJson } from '../packages/construct-core/src/wire';
import { hashData } from '../shared/canvasPaths';
import type { ServerEvent } from '../shared/types';
import type { CanvasRegistry } from './canvas-registry';
import type { CanvasVerifier } from './canvas-verifier';
import { RenderStore } from './render-store';
import type { Telemetry } from './telemetry';

export function renderKey(canvas: PublicCanvas, r: RenderRequest, environment: string) {
  return hashData([
    3,
    canvas.id,
    r.memberId,
    r.sourceRevision,
    r.graphDigest,
    canvas.rendererDigest ?? canvas.sessionId,
    environment,
    r.assignment,
    r.boot,
  ]);
}
type Work = {
  id: string;
  request: RenderRequest;
  key: string;
  priority: number;
  attempt: number;
  fence: number;
  queuedAt: number;
  timer?: ReturnType<typeof setTimeout>;
};
export class CanvasRenders {
  private store: RenderStore;
  private work = new Map<string, Work>();
  private settle = new Map<string, ReturnType<typeof setTimeout>>();
  private completed = new Map<string, Set<string>>();
  private flush?: ReturnType<typeof setInterval>;
  private closed = false;
  constructor(
    file: string,
    private registry: CanvasRegistry,
    private verifier: CanvasVerifier,
    private emit: (event: ServerEvent) => void,
    private telemetry?: Pick<Telemetry, 'record'>,
  ) {
    this.store = new RenderStore(file, registry);
    verifier.environment = (digest) => {
      if (this.closed || digest === this.store.environment) return;
      const live = registry.list().filter((c) => c.status === 'live');
      for (const { id } of live) for (const { key } of this.store.requestedKeys(id)) this.notify(id, key);
      for (const task of this.work.values()) this.notify(task.id, task.key);
      this.store.setEnvironment(digest);
      for (const c of live) this.changed(c.id);
    };
    verifier.probeEnvironment();
  }
  image(sha: string) {
    return this.store.image(sha);
  }
  private notify(id: string, key: string) {
    let keys = this.completed.get(id);
    if (!keys) {
      keys = new Set();
      this.completed.set(id, keys);
    }
    keys.add(key);
    this.flush ??= setInterval(() => {
      for (const [id, keys] of this.completed) {
        const batch = [...keys].slice(0, 512);
        for (const key of batch) keys.delete(key);
        if (!keys.size) this.completed.delete(id);
        this.emit({ type: 'canvas-renders', id, keys: batch });
      }
      if (!this.completed.size) {
        clearInterval(this.flush);
        this.flush = undefined;
      }
    }, 100);
  }
  changed(id: string) {
    if (this.closed) return;
    clearTimeout(this.settle.get(id));
    this.settle.delete(id);
    const canvas = this.registry.detail(id);
    if (canvas?.status !== 'live') {
      this.verifier.queue.cancel(id);
      for (const task of this.work.values()) if (task.id === id) this.drop(task);
      if (!canvas) this.purge(id);
      return;
    }
    const obsolete = new Set<string>();
    const members = new Map(canvas.members.map((m) => [m.id, m]));
    for (const task of this.work.values()) {
      if (task.id !== id) continue;
      if (!this.valid(task, canvas, members.get(task.request.memberId))) {
        obsolete.add(task.key);
        this.drop(task);
      }
    }
    if (obsolete.size) this.verifier.queue.cancel(id, obsolete);
    this.defer(id);
  }
  private defer(id: string) {
    if (this.settle.has(id)) return;
    this.settle.set(
      id,
      setTimeout(() => {
        this.settle.delete(id);
        const current = this.registry.detail(id);
        if (current?.status !== 'live') return;
        this.batch(
          id,
          current.members
            .filter((m) => m.status === 'static-only')
            .map((m) => {
              const saved = this.store.last(id, m.id);
              const r: RenderRequest | undefined = saved ? JSON.parse(saved.request) : undefined;
              const reuse = r?.assignment.story === m.assignment.story ? r : undefined;
              return {
                memberId: m.id,
                sourceRevision: m.sourceRevision,
                graphDigest: m.graphDigest,
                assignment: reuse?.assignment ?? m.assignment,
                boot: reuse?.boot ?? bootFor(m, { theme: 'light' }),
                priority: 'other',
              };
            }),
          true,
        );
      }, 1000),
    );
  }
  batch(id: string, requests: RenderRequest[], background = false, retry = false): RenderResult[] | undefined {
    const canvas = this.registry.detail(id),
      fence = this.registry.renderFence(id);
    if (!canvas || fence === undefined) return;
    const members = new Map(canvas.members.map((m) => [m.id, m]));
    return this.store.transaction(() =>
      requests.map((input): RenderResult => {
        const memberId = input.memberId,
          m = members.get(memberId);
        let r: RenderRequest;
        try {
          if (
            !boundedJson(input) ||
            Buffer.byteLength(JSON.stringify(input)) > 65536 ||
            input.boot.mode !== 'capture' ||
            input.boot.viewport.dpr > 4
          )
            throw Error();
          r = { ...input, boot: normalizeBoot(input.boot) };
        } catch {
          return {
            memberId,
            key: hashData([id, memberId]),
            status: 'unavailable',
            tiers: [],
            message: 'Invalid capture inputs',
          };
        }
        const key = renderKey(canvas, r, this.store.environment);
        const base = { memberId, key, tiers: [] };
        if (!m || r.sourceRevision !== m.sourceRevision || r.graphDigest !== m.graphDigest)
          return { ...base, status: 'superseded' };
        const image = this.store.read(id, memberId, key);
        const result = { ...base, ...image };
        if (canvas.status !== 'live' || m.status !== 'static-only')
          return { ...result, status: image ? 'stale' : 'unavailable', message: 'Current source unavailable' };
        if (m.assignment.story !== r.assignment.story)
          return { ...base, status: 'unavailable', message: 'Invalid story' };
        const previous = this.store.last(id, memberId);
        if (!retry && previous?.error_key === key)
          return { ...result, status: 'unavailable', message: previous.error ?? 'Render failed' };
        if (previous?.requested_key !== key || previous.error_key) this.store.remember(id, r, key);
        if (image?.imageKey === key) return { ...result, status: 'current' };
        const priority = background ? 2 : r.priority === 'visible' ? 0 : 1;
        const pending = this.work.get(key);
        if (pending) {
          pending.priority = Math.min(pending.priority, priority);
          this.verifier.queue.promote(key, priority);
        } else {
          const task = { id, key, request: r, fence, attempt: 0, priority, queuedAt: performance.now() };
          this.work.set(key, task);
          this.enqueue(task);
        }
        return { ...result, status: 'pending' };
      }),
    );
  }
  private drop(task: Work) {
    clearTimeout(task.timer);
    if (this.work.get(task.key) === task) this.work.delete(task.key);
  }
  private current(task: Work) {
    if (this.closed || this.work.get(task.key) !== task || this.registry.renderFence(task.id) !== task.fence) return;
    const canvas = this.registry.detail(task.id);
    const r = task.request,
      m = canvas?.members.find((m) => m.id === r.memberId);
    if (canvas?.status === 'live' && m && this.valid(task, canvas, m)) return { canvas, m };
  }
  private valid(task: Work, canvas: PublicCanvas, m: PublicCanvas['members'][number] | undefined) {
    const r = task.request;
    return (
      m?.status === 'static-only' &&
      m.sourceRevision === r.sourceRevision &&
      m.graphDigest === r.graphDigest &&
      (task.priority !== 2 || this.store.last(task.id, r.memberId)?.requested_key === task.key) &&
      renderKey(canvas, r, this.store.environment) === task.key
    );
  }
  private enqueue(task: Work) {
    const { id, key, request: r } = task;
    const cancel = () => this.drop(task);
    const defer = () => {
      cancel();
      // A foreground Host can have a different assignment from the saved
      // prerender request. Ask it to resubmit its own key on pressure.
      if (task.priority !== 2) this.notify(id, key);
      this.defer(id);
    };
    if (
      !this.verifier.queue.enqueue({
        id,
        key,
        priority: task.priority,
        cancel,
        defer,
        run: async (slot) => {
          const source = this.current(task);
          if (!source) {
            cancel();
            if (!this.closed && this.registry.renderFence(id) === task.fence) this.notify(id, key);
            return;
          }
          const { canvas, m } = source;
          const started = performance.now();
          const { check, output } = await this.verifier.execute(slot, id, m.id, r.boot, {
            ...r,
            sessionId: canvas.sessionId,
            graphId: m.graphId,
            graphRevision: m.graphRevision,
          });
          this.telemetry?.record({
            level: 'info',
            source: 'server',
            event: 'perf.canvas_render',
            attrs: {
              kind: isAvaloniaMember(m) ? 'avalonia' : 'web',
              outcome: check.runtime,
              priority: task.priority,
              attempt: task.attempt,
              wait_ms: Math.round(started - task.queuedAt),
              duration_ms: Math.round(performance.now() - started),
            },
          });
          if (!this.current(task)) {
            if (!this.closed && this.work.get(key) === task) this.notify(id, key);
            cancel();
            return;
          }
          if (check.runtime === 'unavailable' && task.attempt < 2) {
            task.timer = setTimeout(() => this.enqueue(task), task.attempt++ === 0 ? 2000 : 10000);
            return;
          }
          if (check.runtime === 'pass' && output) this.store.put(id, m.id, key, check.receipt, output);
          else
            this.store.fail(id, m.id, key, check.runtime === 'pass' ? 'Missing images' : check.diagnostics.join(', '));
          cancel();
          this.notify(id, key);
        },
      })
    )
      defer();
  }
  purge(id: string) {
    this.verifier.queue.cancel(id);
    for (const task of this.work.values()) if (task.id === id) this.drop(task);
    this.completed.delete(id);
    clearTimeout(this.settle.get(id));
    this.settle.delete(id);
    this.store.purge(id);
  }
  close() {
    this.closed = true;
    clearInterval(this.flush);
    for (const timer of this.settle.values()) clearTimeout(timer);
    for (const task of this.work.values()) this.drop(task);
    this.store.close();
    return this.verifier.close();
  }
}
