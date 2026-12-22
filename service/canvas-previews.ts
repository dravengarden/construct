// Bounded service-owned derived thumbnail cache. A request mapping is
// established only by a verified actual effective assignment receipt.
import { Database } from 'bun:sqlite';
import { isAvaloniaAssignmentValid, isAvaloniaBootValid } from '../packages/construct-core/src/avalonia';
import { type RuntimeReceipt, verifiedReceiptIdentity } from '../packages/construct-core/src/canvas-bridge';
import { matchesAssignment } from '../packages/construct-core/src/canvas-client';
import { canonicalJson, normalizeBoot } from '../packages/construct-core/src/identity';
import {
  PREVIEW_BYTES,
  type PreviewRequest,
  type PreviewResult,
  previewImageSchema,
  previewMaxBytes,
  previewPolicyVersion,
  previewRequestSchema,
} from '../packages/construct-core/src/preview-contract';
import {
  type IndexedMember,
  isAvaloniaMember,
  memberOverviewMode,
  type PublicCanvas,
} from '../packages/construct-core/src/registry-contract';
import { boundedJson } from '../packages/construct-core/src/wire';
import { hashData } from '../shared/canvasPaths';
import type { CanvasRegistry } from './canvas-registry';
import type { CanvasVerifier } from './canvas-verifier';

type Row = { key: string; canvas_id: string; member_id: string; receipt: string; image: Uint8Array; touched: number };
const CACHE_ROWS = 256,
  CACHE_BYTES = 64 * 1024 * 1024,
  REQUEST_ROWS = 512;
const unavailable = (message: string): PreviewResult => ({ status: 'unavailable', message: message.slice(0, 4096) });
function overviewModeFromReceipt(receipt: RuntimeReceipt): 'live' | 'thumbnail' {
  return receipt.assignment.story.module.endsWith('.canvas.cs') ? 'thumbnail' : 'live';
}
function matchesCurrent(canvas: PublicCanvas | undefined, member: IndexedMember | undefined, request: PreviewRequest) {
  if (
    canvas?.status !== 'live' ||
    canvas.sessionId !== request.sessionId ||
    !canvas.origin ||
    member?.status !== 'static-only' ||
    member.sourceRevision !== request.sourceRevision ||
    member.graphId !== request.graphId ||
    member.graphRevision !== request.graphRevision ||
    member.assignment.story !== request.assignment.story
  )
    return false;
  if (isAvaloniaMember(member))
    return isAvaloniaBootValid(request.boot) && isAvaloniaAssignmentValid(request.assignment);
  return true;
}
function effectiveKey(
  memberId: string,
  receipt: RuntimeReceipt,
  policyVersion = previewPolicyVersion(overviewModeFromReceipt(receipt)),
) {
  return hashData([
    policyVersion,
    receipt.identity.sessionId,
    receipt.identity.canvasId,
    memberId,
    receipt.identity.sourceRevision,
    receipt.identity.graphId,
    receipt.identity.graphRevision,
    receipt.digest,
  ]);
}
function png(bytes: Uint8Array, maxBytes = PREVIEW_BYTES) {
  const data = Buffer.from(bytes);
  return (
    data.length >= 24 &&
    data.length <= maxBytes &&
    data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    data.readUInt32BE(8) === 13 &&
    data.toString('ascii', 12, 16) === 'IHDR' &&
    data.readUInt32BE(16) > 0 &&
    data.readUInt32BE(20) > 0 &&
    data.readUInt32BE(16) * data.readUInt32BE(20) <= 16 * 1024 * 1024
  );
}
export class CanvasPreviewCache {
  private readonly db: Database;
  private readonly pending = new Map<string, Promise<PreviewResult>>();
  private closed = false;
  constructor(
    file: string,
    readonly registry: CanvasRegistry,
    readonly verifier: CanvasVerifier,
  ) {
    this.db = new Database(file, { create: true, strict: true });
    // The purge must be durable before the separate registry commits removal.
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS previews(key TEXT PRIMARY KEY,canvas_id TEXT NOT NULL,member_id TEXT NOT NULL,receipt TEXT NOT NULL,image BLOB NOT NULL,touched INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS requests(key TEXT PRIMARY KEY,effective TEXT NOT NULL REFERENCES previews(key) ON DELETE CASCADE,touched INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS preview_last ON previews(canvas_id,member_id,touched);
    `);
    this.prune();
  }
  purge(id: string) {
    if (this.closed) throw new Error('Preview cache closed');
    this.db.query('DELETE FROM previews WHERE canvas_id=?').run(id);
  }
  private prune() {
    const rows = this.db
      .query<{ key: string; bytes: number }, []>(
        'SELECT key,length(image) bytes FROM previews ORDER BY touched DESC,key',
      )
      .all();
    let bytes = 0;
    for (const [i, row] of rows.entries()) {
      bytes += row.bytes;
      if (i >= CACHE_ROWS || bytes > CACHE_BYTES) this.db.query('DELETE FROM previews WHERE key=?').run(row.key);
    }
    this.db
      .query('DELETE FROM requests WHERE key IN (SELECT key FROM requests ORDER BY touched DESC,key LIMIT -1 OFFSET ?)')
      .run(REQUEST_ROWS);
  }
  private async material(row: Row | undefined) {
    if (!row) return;
    let receipt: RuntimeReceipt | undefined;
    try {
      receipt = await verifiedReceiptIdentity(JSON.parse(row.receipt));
    } catch {
      return;
    }
    if (!receipt || receipt.identity.canvasId !== row.canvas_id) return;
    const overviewMode = overviewModeFromReceipt(receipt);
    const policyVersion = previewPolicyVersion(overviewMode);
    if (!png(row.image, previewMaxBytes(overviewMode))) return;
    if (effectiveKey(row.member_id, receipt, policyVersion) !== row.key) return;
    return {
      key: row.key,
      receipt,
      image: { mime: 'image/png' as const, base64: Buffer.from(row.image).toString('base64') },
    };
  }
  private async stale(id: string, memberId: string, message: string): Promise<PreviewResult> {
    const row = this.db
      .query<Row, [string, string]>(
        'SELECT * FROM previews WHERE canvas_id=? AND member_id=? ORDER BY touched DESC LIMIT 1',
      )
      .get(id, memberId);
    const value = await this.material(row ?? undefined);
    return value ? { status: 'stale', ...value, message: message.slice(0, 4096) } : unavailable(message);
  }
  async get(id: string, raw: unknown): Promise<PreviewResult> {
    if (this.closed) return unavailable('Preview cache closed');
    const parsed = previewRequestSchema.safeParse(raw);
    if (!parsed.success || !boundedJson(raw)) return unavailable('Invalid closed thumbnail request');
    let request: PreviewRequest;
    try {
      request = { ...parsed.data, boot: normalizeBoot(parsed.data.boot) };
    } catch (error) {
      return unavailable(String(error));
    }
    if (request.boot.mode !== 'capture') return unavailable('Thumbnail boot must use capture mode');
    if (request.boot.viewport.dpr > 4) return unavailable('Thumbnail policy supports DPR up to four');
    const fence = this.registry.previewFence(id);
    if (fence === undefined) return unavailable('Canvas not registered');
    const initialMember = this.registry.detail(id)?.members.find((m) => m.id === request.memberId);
    if (
      initialMember &&
      isAvaloniaMember(initialMember) &&
      (!isAvaloniaBootValid(request.boot) || !isAvaloniaAssignmentValid(request.assignment))
    )
      return unavailable('Avalonia frames require desktop portrait browser boot and closed auto assignment');
    const initialPolicy = previewPolicyVersion(initialMember ? memberOverviewMode(initialMember) : 'live');
    const requestKey = hashData([initialPolicy, id, request]);
    const pendingKey = `${fence}:${requestKey}`;
    const running = this.pending.get(pendingKey);
    const task =
      running ??
      (this.pending.size >= 8
        ? this.stale(id, request.memberId, 'Thumbnail queue busy')
        : this.load(id, request, fence));
    const track = !running && this.pending.size < 8;
    if (track) this.pending.set(pendingKey, task);
    try {
      // Includes coalesced and stale reads, whose receipt checks can finish after removal.
      const result = await task;
      return !this.closed && this.registry.previewFence(id) === fence ? result : unavailable('Canvas retired');
    } catch (error) {
      return unavailable(String(error));
    } finally {
      if (track) this.pending.delete(pendingKey);
    }
  }
  private async load(id: string, request: PreviewRequest, fence: number): Promise<PreviewResult> {
    await this.registry.poll();
    const current = () => (this.registry.previewFence(id) === fence ? this.registry.detail(id) : undefined);
    let canvas = current(),
      member = canvas?.members.find((m) => m.id === request.memberId);
    if (
      member &&
      isAvaloniaMember(member) &&
      (!isAvaloniaBootValid(request.boot) || !isAvaloniaAssignmentValid(request.assignment))
    )
      return unavailable('Avalonia frames require desktop portrait browser boot and closed auto assignment');
    if (!matchesCurrent(canvas, member, request))
      return this.stale(id, request.memberId, 'Current source/graph unavailable');
    const overviewMode = memberOverviewMode(member!);
    const policyVersion = previewPolicyVersion(overviewMode);
    const maxBytes = previewMaxBytes(overviewMode);
    const requestKey = hashData([policyVersion, id, request]);
    const row = this.db
      .query<Row, [string]>('SELECT p.* FROM previews p JOIN requests r ON r.effective=p.key WHERE r.key=?')
      .get(requestKey);
    const cached = await this.material(row ?? undefined);
    if (
      cached &&
      cached.receipt.identity.sessionId === request.sessionId &&
      cached.receipt.identity.canvasId === id &&
      cached.receipt.identity.sourceRevision === request.sourceRevision &&
      cached.receipt.identity.graphId === request.graphId &&
      cached.receipt.identity.graphRevision === request.graphRevision &&
      canonicalJson(cached.receipt.boot) === canonicalJson(request.boot) &&
      canonicalJson(cached.receipt.assignment.story) === canonicalJson(member!.story) &&
      cached.receipt.assignment.variant === member!.variant &&
      cached.receipt.assignment.playMode === request.assignment.playMode &&
      matchesAssignment({ ...cached.receipt.assignment, story: request.assignment.story }, request.assignment)
    ) {
      canvas = current();
      member = canvas?.members.find((m) => m.id === request.memberId);
      if (!matchesCurrent(canvas, member, request))
        return this.stale(id, request.memberId, 'Source retired during cache lookup');
      this.db.query('UPDATE previews SET touched=? WHERE key=?').run(Date.now(), cached.key);
      this.db.query('UPDATE requests SET touched=? WHERE key=?').run(Date.now(), requestKey);
      return { status: 'current', ...cached };
    }
    if (this.registry.previewFence(id) !== fence) return unavailable('Canvas retired');
    const outcome = await this.verifier.capture(id, request);
    if (outcome.check.runtime !== 'pass' || !outcome.image)
      return this.stale(
        id,
        request.memberId,
        outcome.check.runtime === 'pass' ? 'Missing frozen thumbnail' : outcome.check.diagnostics.join('; '),
      );
    const image = previewImageSchema.safeParse(outcome.image);
    const bytes = image.success ? Buffer.from(image.data.base64, 'base64') : undefined;
    if (!image.success || !bytes || !png(bytes, maxBytes))
      return this.stale(id, request.memberId, 'Thumbnail bytes exceed bounds or invalid PNG');
    canvas = current();
    member = canvas?.members.find((m) => m.id === request.memberId);
    if (!matchesCurrent(canvas, member, request))
      return this.stale(id, request.memberId, 'Source retired before thumbnail publication');
    const receipt = outcome.check.receipt,
      key = effectiveKey(request.memberId, receipt, policyVersion),
      now = Date.now();
    this.db.transaction(() => {
      this.db
        .query(
          'INSERT INTO previews(key,canvas_id,member_id,receipt,image,touched) VALUES(?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET receipt=excluded.receipt,image=excluded.image,touched=excluded.touched',
        )
        .run(key, id, request.memberId, JSON.stringify(receipt), bytes, now);
      this.db
        .query(
          'INSERT INTO requests(key,effective,touched) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET effective=excluded.effective,touched=excluded.touched',
        )
        .run(requestKey, key, now);
      this.prune();
    })();
    return { status: 'current', key, receipt, image: image.data };
  }
  async close() {
    this.closed = true;
    await Promise.allSettled([...this.pending.values()]);
    this.db.close();
  }
}
