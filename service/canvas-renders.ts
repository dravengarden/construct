import { bootFor } from '../packages/construct-core/src/admission';
import { normalizeBoot } from '../packages/construct-core/src/identity';
import type { RenderRequest, RenderResult } from '../packages/construct-core/src/preview-contract';
import type { PublicCanvas } from '../packages/construct-core/src/registry-contract';
import { boundedJson } from '../packages/construct-core/src/wire';
import { hashData } from '../shared/canvasPaths';
import type { ServerEvent } from '../shared/types';
import type { CanvasRegistry } from './canvas-registry';
import type { CanvasVerifier } from './canvas-verifier';
import { RenderStore } from './render-store';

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
  ) {
    this.store = new RenderStore(file, registry);
    verifier.environment = (digest) => {
      if (this.closed || digest === this.store.environment) return;
      this.store.setEnvironment(digest);
      for (const c of registry.list()) if (c.status === 'live') this.changed(c.id);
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
      fence = this.registry.previewFence(id);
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
        } else if (this.work.size < 2048) {
          const task = { id, key, request: r, fence, attempt: 0, priority };
          this.work.set(key, task);
          this.enqueue(task);
        } else this.defer(id);
        return { ...result, status: 'pending' };
      }),
    );
  }
  private drop(task: Work) {
    clearTimeout(task.timer);
    if (this.work.get(task.key) === task) this.work.delete(task.key);
  }
  private current(task: Work) {
    if (this.closed || this.work.get(task.key) !== task || this.registry.previewFence(task.id) !== task.fence) return;
    const canvas = this.registry.detail(task.id);
    const r = task.request,
      m = canvas?.members.find((m) => m.id === r.memberId);
    if (
      canvas?.status !== 'live' ||
      m?.status !== 'static-only' ||
      m.sourceRevision !== r.sourceRevision ||
      m.graphDigest !== r.graphDigest ||
      this.store.last(task.id, r.memberId)?.requested_key !== task.key ||
      renderKey(canvas, r, this.store.environment) !== task.key
    )
      return;
    return { canvas, m };
  }
  private enqueue(task: Work) {
    const { id, key, request: r } = task;
    const cancel = () => this.drop(task);
    if (
      !this.verifier.queue.enqueue({
        id,
        key,
        priority: task.priority,
        cancel,
        run: async (slot) => {
          const source = this.current(task);
          if (!source) {
            cancel();
            if (!this.closed && this.registry.previewFence(id) === task.fence) this.notify(id, key);
            return;
          }
          const { canvas, m } = source;
          const { check, output } = await this.verifier.execute(
            slot,
            id,
            m.id,
            r.boot,
            { ...r, sessionId: canvas.sessionId, graphId: m.graphId, graphRevision: m.graphRevision },
            true,
          );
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
    ) {
      cancel();
      this.defer(id);
    }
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
