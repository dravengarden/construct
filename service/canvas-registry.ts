import { Database } from 'bun:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalJson } from '../packages/construct-core/src/identity';
import { INDEX_BYTES, MAX_CANVASES, utf8Bytes } from '../packages/construct-core/src/layout-contract';
import {
  type CanvasSource,
  type CommitGrant,
  type DevIndex,
  type DevLease,
  type DevRequest,
  decodeDevRequest,
  devIdentitySchema,
  isAvaloniaCanvasSource,
  isAvaloniaPublicCanvas,
  type PublicCanvas,
  publicCanvasSchema,
  type RouteReceipt,
} from '../packages/construct-core/src/registry-contract';
import { monotonicMs, signLayoutCapability } from '../shared/canvasCapabilities';
import type { CanvasRemoveRequest, CanvasSummary } from '../shared/canvasNavigation';
import { CanvasInputError, hashData, type WorktreeIdentity, worktreeId } from '../shared/canvasPaths';
import type { ServerEvent } from '../shared/types';
import { boundedDevFetch, type DevFetcher, verifyDevIndex } from './canvas-index';
import type { CanvasPreviewCache } from './canvas-previews';
import { disabledRoutes, type RouteReader, sameRoute } from './canvas-routes';
import { HawkRouteError } from './hawk-routes';

export class CanvasRegistryError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
type Session = {
  tree: WorktreeIdentity;
  treeId: string;
  route: RouteReceipt;
  rendererDigest?: string;
  sessionId: string;
  lease: string;
  writeFence: number;
  writeReady: boolean;
  expiresAt: number;
  indexRevision: number;
  indexHash: string;
  index: DevIndex;
  graphRevisions: Map<string, { revision: number; digest: string }>;
};
type RegistryOptions = {
  routes?: RouteReader;
  fetcher?: DevFetcher;
  now?: () => number;
  localTest?: boolean;
  emit?: (event: ServerEvent) => void;
};
type SavedRow = { json: string };
const LEASE_MS = 20000;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS canvas_worktrees (
  id TEXT PRIMARY KEY, owner_uid INTEGER NOT NULL, root TEXT NOT NULL,
  write_fence INTEGER NOT NULL, UNIQUE(owner_uid,root)
);
CREATE TABLE IF NOT EXISTS canvas_incarnations (
  worktree_id TEXT NOT NULL, incarnation TEXT NOT NULL,
  PRIMARY KEY(worktree_id,incarnation)
);
CREATE TABLE IF NOT EXISTS canvas_records (
  id TEXT PRIMARY KEY, worktree_id TEXT NOT NULL, path TEXT NOT NULL, json TEXT NOT NULL,
  UNIQUE(worktree_id,path)
);
CREATE TABLE IF NOT EXISTS canvas_grants (
  session_id TEXT NOT NULL, mutation_id TEXT NOT NULL, PRIMARY KEY(session_id,mutation_id)
);
`;
function refusal(code: string, message: string): never {
  throw new CanvasRegistryError(code, message);
}
function offline(canvas: PublicCanvas, status: PublicCanvas['status'] = 'offline'): PublicCanvas {
  return { ...canvas, status, sessionId: null, origin: null, writeReady: false };
}
function ownerTree(root: string, uid: number): WorktreeIdentity {
  try {
    if (!path.isAbsolute(root) || fs.realpathSync(root) !== root)
      return refusal('invalid', 'Worktree must be canonical');
    const stat = fs.statSync(root);
    if (!stat.isDirectory() || stat.uid !== uid)
      return refusal('forbidden', 'Worktree owner differs from attested peer uid');
    // Read metadata only, never open adopter sources or execute Git here.
    const marker = fs.lstatSync(path.join(root, '.git'));
    if (!marker.isDirectory() && !marker.isFile()) return refusal('invalid', 'Expected Git worktree marker');
    return { root, ownerUid: uid };
  } catch (error) {
    if (error instanceof CanvasRegistryError) throw error;
    return refusal('invalid', 'Cannot verify canonical worktree ownership');
  }
}
export class CanvasRegistry {
  readonly db: Database;
  readonly routes: RouteReader;
  readonly fetcher: DevFetcher;
  readonly now: () => number;
  readonly localTest: boolean;
  private readonly emit: (event: ServerEvent) => void;
  private readonly sessions = new Map<string, Session>();
  private chain: Promise<unknown> = Promise.resolve();
  private closed = false;
  constructor(file: string, opts: RegistryOptions = {}) {
    this.routes = opts.routes ?? disabledRoutes;
    this.fetcher = opts.fetcher ?? boundedDevFetch;
    this.now = opts.now ?? monotonicMs;
    this.localTest = opts.localTest === true;
    this.emit = opts.emit ?? (() => undefined);
    this.db = new Database(file, { create: true, strict: true });
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
    this.db.exec(SCHEMA);
    // Persisted origin/lease information is never a live registration.
    // A fresh incarnation needs a new verification and a higher fence.
    this.db.exec('DELETE FROM canvas_grants');
    this.db.exec(`UPDATE canvas_records SET json=json_set(json,
      '$.status','offline','$.sessionId',json('null'),'$.origin',json('null'),'$.writeReady',json('false'))
      WHERE json_valid(json)`);
  }
  private parse(row: SavedRow | undefined | null) {
    if (!row) return;
    try {
      const parsed = publicCanvasSchema.safeParse(JSON.parse(row.json));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return;
    }
  }
  private records(treeId: string) {
    return this.db
      .query<SavedRow, [string]>('SELECT json FROM canvas_records WHERE worktree_id=? ORDER BY path')
      .all(treeId)
      .flatMap((row) => {
        const value = this.parse(row);
        return value ? [value] : [];
      });
  }
  private save(canvas: PublicCanvas) {
    const checked = publicCanvasSchema.parse(canvas);
    if (utf8Bytes(canonicalJson(checked)) > INDEX_BYTES) return refusal('too_large', 'Public Canvas exceeds 5 MiB');
    this.db
      .prepare(`INSERT INTO canvas_records(id,worktree_id,path,json) VALUES (?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET json=excluded.json`)
      .run(checked.id, checked.worktreeId, checked.path, JSON.stringify(checked));
  }
  private exclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    const next = this.chain.then(() => {
      if (this.closed) return refusal('unavailable', 'Canvas registry is closed');
      return fn();
    });
    this.chain = next.catch(() => undefined);
    return next;
  }
  private announce(session: Session, ids: string[]) {
    if (ids.length)
      this.emit({
        type: 'canvas-changed',
        ids,
        sessionId: session.sessionId,
        incarnation: session.route.incarnation,
        indexRevision: session.indexRevision,
      });
  }
  private retire(session: Session, status: PublicCanvas['status'] = 'offline') {
    if (this.sessions.get(session.sessionId) !== session) return;
    this.sessions.delete(session.sessionId);
    const records = this.records(session.treeId);
    this.db.transaction(() => {
      for (const c of records) this.save(offline(c, status));
      this.db.prepare('DELETE FROM canvas_grants WHERE session_id=?').run(session.sessionId);
    })();
    this.announce(
      session,
      records.map((c) => c.id),
    );
  }
  private expire() {
    for (const session of this.sessions.values()) if (this.now() >= session.expiresAt) this.retire(session);
  }
  private current(uid: number, req: { sessionId: string; incarnation: string; lease: string }) {
    this.expire();
    const session = this.sessions.get(req.sessionId);
    if (
      !session ||
      session.tree.ownerUid !== uid ||
      session.route.incarnation !== req.incarnation ||
      session.lease !== req.lease
    )
      return refusal('stale', 'No matching current owner/incarnation/lease');
    return session;
  }
  private leaseResult(session: Session): DevLease {
    return {
      sessionId: session.sessionId,
      incarnation: session.route.incarnation,
      lease: session.lease,
      writeFence: session.writeFence,
      writeReady: session.writeReady,
      validForMs: Math.max(0, Math.floor(session.expiresAt - this.now())),
    };
  }
  private async verifyRoute(route: RouteReceipt) {
    const read = () => this.routes.read(route.origin);
    try {
      // A loaded machine can miss the lookup's wall-time limit; that alone
      // proves nothing, so ask exactly once more before refusing.
      const current = await read().catch((error) => {
        if (error instanceof HawkRouteError && error.code === 'transport') return read();
        throw error;
      });
      if (sameRoute(current, route)) return;
    } catch {
      // A registry I/O/parse/deadline error is a route verification failure,
      // not a recoverable index fetch error for this incarnation.
    }
    return refusal('route', 'X1 route receipt not independently verified');
  }
  private async readIndex(tree: WorktreeIdentity, route: RouteReceipt) {
    await this.verifyRoute(route);
    const identity = devIdentitySchema.safeParse(await this.fetcher(route.origin, '/__construct/v2/identity'));
    if (
      !identity.success ||
      identity.data.ownerUid !== tree.ownerUid ||
      identity.data.incarnation !== route.incarnation ||
      canonicalJson(identity.data.endpoint) !== canonicalJson(route.endpoint)
    )
      return refusal('route', 'Renderer identity does not match verified route');
    const raw = await this.fetcher(route.origin, '/__construct/v2/index');
    const index = verifyDevIndex(tree, route.incarnation, raw);
    await this.verifyRoute(route);
    return { index, hash: hashData(raw) };
  }
  private publication(
    session: Session,
    canvas: CanvasSource,
    prior: PublicCanvas | undefined,
    indexRevision: number,
  ): PublicCanvas {
    if (isAvaloniaCanvasSource(canvas)) {
      const {
        source: _source,
        avaloniaManifest: _manifest,
        previews: _previews,
        stories: _stories,
        variants: _variants,
        status,
        ...data
      } = canvas;
      const healthy = status === 'static-only';
      const priorAvalonia = prior && isAvaloniaPublicCanvas(prior) ? prior : undefined;
      const lastGoodLayout =
        data.layout.state === 'invalid' ? (priorAvalonia?.lastGoodLayout ?? null) : data.layout.document;
      if (!healthy && priorAvalonia)
        return { ...offline(priorAvalonia, status), indexRevision, diagnostics: data.diagnostics };
      const members = data.members.map((member) => {
        if (member.status === 'static-only' || member.status === 'building') return member;
        const old = priorAvalonia?.members.find((m) => m.id === member.id);
        return old ? { ...old, status: member.status, diagnostics: member.diagnostics } : member;
      });
      return {
        ...data,
        members,
        status: healthy ? 'live' : status,
        worktreeId: session.treeId,
        sessionId: healthy ? session.sessionId : null,
        origin: healthy ? session.route.origin : null,
        indexRevision,
        writeReady: healthy && session.writeReady,
        lastGoodLayout,
      };
    }
    const { source: _source, previews: _previews, stories: _stories, variants: _variants, status, ...data } = canvas;
    const healthy = status === 'static-only';
    const priorWeb = prior && !isAvaloniaPublicCanvas(prior) ? prior : undefined;
    const lastGoodLayout = data.layout.state === 'invalid' ? (priorWeb?.lastGoodLayout ?? null) : data.layout.document;
    if (!healthy && priorWeb) return { ...offline(priorWeb, status), indexRevision, diagnostics: data.diagnostics };
    const members = data.members.map((member) => {
      if (member.status === 'static-only' || member.status === 'building') return member;
      const old = priorWeb?.members.find((m) => m.id === member.id);
      return old ? { ...old, status: member.status, diagnostics: member.diagnostics } : member;
    });
    return {
      ...data,
      members,
      status: healthy ? 'live' : status,
      worktreeId: session.treeId,
      sessionId: healthy ? session.sessionId : null,
      origin: healthy ? session.route.origin : null,
      indexRevision,
      writeReady: healthy && session.writeReady,
      lastGoodLayout,
    };
  }
  private apply(session: Session, index: DevIndex, hash: string) {
    if (
      index.indexRevision < session.indexRevision ||
      (index.indexRevision === session.indexRevision && hash !== session.indexHash)
    )
      return refusal('stale', 'Index revision replay or content changed without revision');
    const nextGraphs = new Map(session.graphRevisions);
    const reportedGraphs = new Map<string, { revision: number; digest: string }>();
    for (const canvas of index.canvases)
      for (const member of canvas.members) {
        if (member.status !== 'static-only' && member.status !== 'building') continue;
        const sameIndex = reportedGraphs.get(member.graphId);
        if (sameIndex && (sameIndex.revision !== member.graphRevision || sameIndex.digest !== member.graphDigest))
          return refusal('invalid', 'Graph revision/digest disagrees within index');
        const next = { revision: member.graphRevision, digest: member.graphDigest };
        reportedGraphs.set(member.graphId, next);
        const previous = nextGraphs.get(member.graphId);
        if (
          previous &&
          (member.graphRevision < previous.revision ||
            (member.graphRevision === previous.revision && member.graphDigest !== previous.digest))
        )
          return refusal('stale', 'Graph revision regressed or digest changed without revision');
        nextGraphs.set(member.graphId, next);
      }
    const old = new Map(this.records(session.treeId).map((c) => [c.id, c]));
    const changed: string[] = [];
    const publish = (canvas: PublicCanvas) => {
      if (canonicalJson(canvas) !== canonicalJson(old.get(canvas.id) ?? null)) {
        this.save(canvas);
        changed.push(canvas.id);
      }
      old.delete(canvas.id);
    };
    this.db.transaction(() => {
      let currentBytes = 0;
      for (const canvas of index.canvases) {
        const next = this.publication(session, canvas, old.get(canvas.id), index.indexRevision);
        currentBytes += utf8Bytes(canonicalJson(next));
        if (currentBytes > 2 * INDEX_BYTES)
          return refusal('too_large', 'Current projection and last-good layout exceed retained bound');
        publish(next);
      }
      // Current input is never truncated. Retain a separate bounded cache
      // of missing historical sources; evict only that cache on overflow.
      let historicalBytes = 0,
        historicalCount = 0;
      for (const missing of old.values()) {
        const retained = { ...offline(missing, 'missing'), indexRevision: index.indexRevision };
        historicalBytes += utf8Bytes(canonicalJson(retained));
        if (++historicalCount > MAX_CANVASES || historicalBytes > INDEX_BYTES) {
          this.db.prepare('DELETE FROM canvas_records WHERE id=?').run(missing.id);
          changed.push(missing.id);
        } else publish(retained);
      }
    })();
    session.indexRevision = index.indexRevision;
    session.indexHash = hash;
    session.index = index;
    session.graphRevisions = nextGraphs;
    this.announce(session, changed);
  }
  private async refresh(session: Session) {
    try {
      const { index, hash } = await this.readIndex(session.tree, session.route);
      this.expire();
      if (this.sessions.get(session.sessionId) !== session) return refusal('stale', 'Lease retired during index read');
      this.apply(session, index, hash);
    } catch (error) {
      if (error instanceof CanvasRegistryError && error.code === 'route') this.retire(session);
      else if (this.sessions.get(session.sessionId) === session) {
        const status =
          error instanceof CanvasRegistryError || error instanceof CanvasInputError ? 'invalid' : 'unreachable';
        const records = this.records(session.treeId);
        this.db.transaction(() => {
          for (const c of records) this.save(offline(c, status));
        })();
        this.announce(
          session,
          records.map((c) => c.id),
        );
      }
      throw error;
    }
  }
  private async register(uid: number, req: Extract<DevRequest, { op: 'dev-register' }>) {
    if (req.route.ownerUid !== uid || req.route.incarnation !== req.incarnation)
      return refusal('forbidden', 'Route receipt owner/incarnation mismatch');
    const tree = ownerTree(req.worktree, uid),
      treeId = worktreeId(tree);
    this.expire();
    const active = [...this.sessions.values()].find((s) => s.treeId === treeId || s.route.origin === req.route.origin);
    if (active) {
      if (
        active.treeId !== treeId ||
        !sameRoute(active.route, req.route) ||
        active.rendererDigest !== req.rendererDigest
      )
        return refusal('conflict', 'Worktree or route already has an active incarnation');
      await this.refresh(active);
      return this.leaseResult(active);
    }
    if (
      this.db
        .query('SELECT 1 FROM canvas_incarnations WHERE worktree_id=? AND incarnation=?')
        .get(treeId, req.incarnation)
    )
      return refusal('stale', 'Incarnation already retired; start a fresh verified incarnation');
    if (this.sessions.size >= 32) return refusal('busy', 'Active dev session limit reached');
    const { index, hash } = await this.readIndex(tree, req.route);
    const fence = this.db.transaction(() => {
      const prior = this.db
        .query<{ write_fence: number }, [string]>('SELECT write_fence FROM canvas_worktrees WHERE id=?')
        .get(treeId);
      const next = (prior?.write_fence ?? 0) + 1;
      if (!Number.isSafeInteger(next)) return refusal('unavailable', 'Write fence exhausted');
      this.db
        .prepare(`INSERT INTO canvas_worktrees(id,owner_uid,root,write_fence) VALUES (?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET write_fence=excluded.write_fence`)
        .run(treeId, uid, tree.root, next);
      this.db
        .prepare('INSERT INTO canvas_incarnations(worktree_id,incarnation) VALUES (?,?)')
        .run(treeId, req.incarnation);
      return next;
    })();
    const session: Session = {
      tree,
      treeId,
      route: req.route,
      rendererDigest: req.rendererDigest,
      sessionId: crypto.randomUUID(),
      lease: crypto.randomUUID(),
      writeFence: fence,
      writeReady: false,
      expiresAt: this.now() + LEASE_MS,
      indexRevision: 0,
      indexHash: '',
      index,
      graphRevisions: new Map(),
    };
    this.sessions.set(session.sessionId, session);
    try {
      this.apply(session, index, hash);
    } catch (error) {
      this.retire(session);
      throw error;
    }
    return this.leaseResult(session);
  }
  request(uid: number, raw: unknown): Promise<unknown> {
    return this.exclusive(async () => {
      const req = decodeDevRequest(raw, this.localTest);
      if (!req) return refusal('invalid', 'Invalid bounded dev request');
      if (req.op === 'dev-register') return this.register(uid, req);
      const session = this.current(uid, req);
      switch (req.op) {
        case 'dev-unregister':
          this.retire(session);
          return { sessionId: session.sessionId, unregistered: true };
        case 'dev-renew': {
          if (req.installedFence !== undefined && req.installedFence !== session.writeFence)
            return refusal('stale', 'Incorrect installed fence');
          await this.refresh(session);
          this.current(uid, req);
          session.expiresAt = this.now() + LEASE_MS;
          if (req.installedFence !== undefined) session.writeReady = true;
          this.apply(session, session.index, session.indexHash);
          return this.leaseResult(session);
        }
        case 'dev-authorize-layout-commit': {
          if (!session.writeReady || req.writeFence !== session.writeFence)
            return refusal('stale', 'Fence not write-ready');
          await this.refresh(session);
          this.current(uid, req);
          const canvas = session.index.canvases.find((c) => c.id === req.canvasId);
          if (
            canvas?.status !== 'static-only' ||
            canvas.semanticRevision !== req.semanticRevision ||
            canvas.layout.revision !== req.layoutRevision
          )
            return refusal('conflict', 'Current Canvas semantic/layout revision differs');
          const ttl = Math.min(2000, Math.floor(session.expiresAt - this.now()));
          if (ttl <= 0) return refusal('stale', 'Lease expired before grant');
          if (
            this.db
              .query('SELECT 1 FROM canvas_grants WHERE session_id=? AND mutation_id=?')
              .get(session.sessionId, req.mutationId)
          )
            return refusal('stale', 'Mutation already has a one-use grant');
          this.db
            .prepare('INSERT INTO canvas_grants(session_id,mutation_id) VALUES (?,?)')
            .run(session.sessionId, req.mutationId);
          const grant: CommitGrant = {
            sessionId: session.sessionId,
            incarnation: req.incarnation,
            writeFence: session.writeFence,
            canvasId: req.canvasId,
            semanticRevision: req.semanticRevision,
            layoutRevision: req.layoutRevision,
            mutationId: req.mutationId,
            grantId: crypto.randomUUID(),
            validForMs: ttl,
          };
          return grant;
        }
      }
    });
  }
  layoutCapability(id: string) {
    return this.exclusive(async () => {
      const canvas = this.detail(id);
      const session = canvas?.sessionId ? this.sessions.get(canvas.sessionId) : undefined;
      if (!session?.writeReady) return refusal('offline', 'Canvas has no current write-ready session');
      await this.refresh(session);
      const current = this.detail(id);
      if (current?.sessionId !== session.sessionId || !current.writeReady)
        return refusal('offline', 'Canvas is not currently writable');
      const now = this.now();
      const expiresAt = Math.floor(Math.min(session.expiresAt, now + 5000));
      if (expiresAt <= now) return refusal('stale', 'Lease expires before capability');
      const payload = {
        sessionId: session.sessionId,
        incarnation: session.route.incarnation,
        writeFence: session.writeFence,
        canvasId: id,
        expiresAt,
      };
      return {
        canvasId: id,
        sessionId: session.sessionId,
        writeFence: session.writeFence,
        origin: session.route.origin,
        capability: signLayoutCapability(session.lease, payload),
        expiresInMs: Math.floor(expiresAt - now),
      };
    });
  }
  private summary(c: PublicCanvas): CanvasSummary {
    return {
      id: c.id,
      path: c.path,
      title: c.title,
      worktreeId: c.worktreeId,
      status: c.status,
      sessionId: c.sessionId,
      indexRevision: c.indexRevision,
      writeReady: c.writeReady,
      memberCount: c.members.length,
      ...(isAvaloniaPublicCanvas(c) ? { renderer: c.renderer, overviewMode: c.overviewMode } : {}),
    };
  }
  // A stable id can return after removal. The worktree epoch distinguishes even byte-identical successors.
  previewFence(id: string) {
    return this.db
      .query<{ write_fence: number }, [string]>(
        'SELECT write_fence FROM canvas_records c JOIN canvas_worktrees w ON w.id=c.worktree_id WHERE c.id=?',
      )
      .get(id)?.write_fence;
  }
  remove(uid: number, request: CanvasRemoveRequest, previews: Pick<CanvasPreviewCache, 'purge'>) {
    return this.exclusive(() => {
      const { id } = request;
      const operation = this.db.transaction(() => {
        const row = this.db
          .query<
            { json: string; path: string; worktree_id: string; owner_uid: number | null; write_fence: number | null },
            [string]
          >(
            'SELECT c.json,c.path,c.worktree_id,w.owner_uid,w.write_fence FROM canvas_records c LEFT JOIN canvas_worktrees w ON w.id=c.worktree_id WHERE c.id=?',
          )
          .get(id);
        if (!row) {
          if ('dryRun' in request) return refusal('not_found', 'Canvas not registered');
          return { id, outcome: 'absent' as const };
        }
        if (row.owner_uid === null || !Number.isSafeInteger(row.write_fence))
          return refusal('unavailable', 'Missing Canvas ownership or fence');
        if (row.owner_uid !== uid) return refusal('forbidden', 'Only the worktree owner can remove this Canvas');
        const canvas = this.parse(row);
        if (!canvas || canvas.id !== id || canvas.worktreeId !== row.worktree_id || canvas.path !== row.path)
          return refusal('unavailable', 'Unreadable Canvas registration');
        // Do not call detail/list: lease expiry itself writes offline records.
        const live = [...this.sessions.values()].some(
          (session) => session.treeId === canvas.worktreeId && this.now() < session.expiresAt,
        );
        const blocker = live ? 'live' : canvas.status !== 'offline' ? 'not_offline' : null;
        const revision = hashData([canvas, row.write_fence]);
        if ('dryRun' in request)
          return {
            ...this.summary(canvas),
            eligible: !blocker,
            blocker,
            revision,
            permanentLoss: ['registration', 'last-good data', 'thumbnails'],
          };
        if (blocker) return refusal(blocker, live ? 'Stop the owning dev session first' : 'Canvas must be offline');
        if (request.revision !== revision) return refusal('stale', 'Canvas changed. Preview removal again.');
        // Separate WAL files. A registry rollback can only lose disposable preview data.
        previews.purge(id);
        if (this.db.prepare('DELETE FROM canvas_records WHERE id=?').run(id).changes !== 1)
          return refusal('unavailable', 'Canvas registration was not removed');
        return { id, outcome: 'removed' as const };
      });
      const result = 'dryRun' in request ? operation() : operation.immediate();
      if ('outcome' in result && result.outcome === 'removed') this.emit({ type: 'canvas-removed', id });
      return result;
    });
  }
  list() {
    this.expire();
    const result: CanvasSummary[] = [];
    let bytes = 2;
    for (const row of this.db
      .query<SavedRow, []>('SELECT json FROM canvas_records ORDER BY worktree_id,path')
      .iterate()) {
      const c = this.parse(row);
      if (!c) continue;
      const summary = this.summary(c);
      bytes += utf8Bytes(canonicalJson(summary)) + 1;
      if (bytes > INDEX_BYTES) return refusal('too_large', 'Canvas list exceeds response bound');
      result.push(summary);
    }
    return result;
  }
  detail(id: string) {
    this.expire();
    const canvas = this.parse(this.db.query<SavedRow, [string]>('SELECT json FROM canvas_records WHERE id=?').get(id));
    const digest = canvas?.sessionId ? this.sessions.get(canvas.sessionId)?.rendererDigest : undefined;
    if (canvas && digest) canvas.rendererDigest = digest;
    return canvas;
  }
  poll() {
    return this.exclusive(async () => {
      this.expire();
      for (const session of this.sessions.values()) {
        try {
          await this.refresh(session);
        } catch {
          /* last-good status already updated */
        }
      }
    });
  }
  async close() {
    this.closed = true;
    await this.chain;
    this.db.close();
  }
}
