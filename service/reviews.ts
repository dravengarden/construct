/**
 * Review registry: agents register review config files (JSONC) by absolute
 * path. The file is the single source of truth; the service watches it and
 * the site it points at, and keeps the last good resolution so a review
 * keeps rendering while its file is temporarily invalid or gone.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  type ConfigError,
  MAX_CONFIG_BYTES,
  type ResolvedBoard,
  type ReviewConfig,
  readReviewConfig,
  resolveBoards,
} from '../shared/reviewConfig';
import { fetchSite, type PublishedSite, type SiteFetcher } from '../shared/site';
import { FetchError, fetchSiteJson } from '../shared/siteFetch';
import type { ReviewDetail, ReviewState, ReviewSummary, ServerEvent } from '../shared/types';
import type { ReviewRow, ReviewStore } from './store';

interface LastGood {
  config: ReviewConfig;
  boards: ResolvedBoard[];
  buildId: string;
}

interface Runtime {
  state: ReviewState;
  message: string | null;
  errors: ConfigError[];
  fileKey: string | null;
}

export class RegistryError extends Error {
  constructor(
    readonly code: 'invalid' | 'not_found' | 'conflict',
    message: string,
    readonly errors: ConfigError[] = [],
  ) {
    super(message);
  }
}

function fileKey(st: fs.Stats): string {
  return `${st.ino}:${st.size}:${st.mtimeMs}`;
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export class ReviewRegistry {
  private runtime = new Map<string, Runtime>();
  private chains = new Map<string, Promise<void>>();

  constructor(
    private readonly store: ReviewStore,
    private readonly emit: (e: ServerEvent) => void,
    private readonly fetcher: SiteFetcher = fetchSiteJson,
  ) {}

  // ---- Commands ----------------------------------------------------------

  async register(filePath: string, actor: string): Promise<ReviewDetail> {
    if (!path.isAbsolute(filePath)) throw new RegistryError('invalid', 'path must be absolute');
    const text = this.readFile(filePath);
    if (text === null) throw new RegistryError('not_found', `no readable review file at ${filePath}`);
    const parsed = readReviewConfig(text);
    if ('errors' in parsed) {
      throw new RegistryError(
        'invalid',
        'the review file is invalid; fix it (see errors) and register again',
        parsed.errors,
      );
    }
    const id = parsed.config.id;
    const existing = this.store.reviewRow(id);
    if (existing && existing.unregistered_at === null && existing.path !== filePath && fs.existsSync(existing.path)) {
      throw new RegistryError('conflict', `review id "${id}" is already registered from ${existing.path}`, [
        {
          path: 'id',
          message: `"${id}" is taken by ${existing.path}`,
          hint: 'choose another id, or unregister the other review first',
        },
      ]);
    }
    this.store.upsertReview(id, filePath, actor);
    await this.reload(id, true);
    return this.detail(id)!;
  }

  unregister(id: string): boolean {
    const ok = this.store.unregisterReview(id);
    this.runtime.delete(id);
    if (ok) this.emit({ type: 'review-changed', ids: [id] });
    return ok;
  }

  setHidden(id: string, hidden: boolean): boolean {
    const ok = this.store.setHidden(id, hidden);
    if (ok) this.emit({ type: 'review-changed', ids: [id] });
    return ok;
  }

  // ---- Queries -----------------------------------------------------------

  list(includeHidden = false): ReviewSummary[] {
    return this.store
      .reviewRows()
      .filter((r) => includeHidden || !r.hidden)
      .map((r) => this.summary(r));
  }

  detail(id: string): ReviewDetail | null {
    const row = this.store.reviewRow(id);
    if (!row || row.unregistered_at !== null) return null;
    const good = this.lastGood(row);
    return { ...this.summary(row), description: good?.config.description ?? null, boards: good?.boards ?? [] };
  }

  /** Board key for a story in the review's last good resolution. */
  boardOf(id: string, storyId: string): string | null {
    const row = this.store.reviewRow(id);
    const good = row ? this.lastGood(row) : null;
    return good?.boards.find((b) => b.stories.some((s) => s.id === storyId))?.key ?? null;
  }

  isKnown(id: string): boolean {
    return this.store.reviewRow(id) !== null;
  }

  private summary(row: ReviewRow): ReviewSummary {
    const good = this.lastGood(row);
    const rt = this.runtime.get(row.id) ?? { state: 'loading' as const, message: null, errors: [], fileKey: null };
    return {
      id: row.id,
      title: good?.config.title ?? row.id,
      path: row.path,
      state: rt.state,
      message: rt.message,
      errors: rt.errors,
      site: good?.config.site ?? null,
      buildId: good?.buildId ?? null,
      boardCount: good?.boards.length ?? 0,
      registeredAt: new Date(row.registered_at).toISOString(),
      lastReadAt: iso(row.last_read_at),
      missingSince: iso(row.missing_since),
      hidden: row.hidden === 1,
    };
  }

  private lastGood(row: ReviewRow): LastGood | null {
    if (!row.last_good_json) return null;
    try {
      const good = JSON.parse(row.last_good_json) as LastGood;
      // A version that an older service resolved against something else than a site.
      return good.config.site ? good : null;
    } catch {
      return null;
    }
  }

  // ---- Watching ----------------------------------------------------------

  private readFile(p: string): string | null {
    try {
      const st = fs.statSync(p);
      if (!st.isFile() || st.size > MAX_CONFIG_BYTES) return null;
      return fs.readFileSync(p, 'utf8');
    } catch {
      return null;
    }
  }

  private set(id: string, next: Runtime): void {
    const prev = this.runtime.get(id);
    this.runtime.set(id, next);
    if (
      !prev ||
      prev.state !== next.state ||
      prev.message !== next.message ||
      JSON.stringify(prev.errors) !== JSON.stringify(next.errors)
    ) {
      this.emit({ type: 'review-changed', ids: [id] });
    }
  }

  /** Serialize reloads per review. */
  reload(id: string, force = false): Promise<void> {
    const prev = this.chains.get(id) ?? Promise.resolve();
    const next = prev.then(() => this.doReload(id, force)).catch((e) => console.error('review reload failed', id, e));
    this.chains.set(id, next);
    return next;
  }

  private async doReload(id: string, force: boolean): Promise<void> {
    const row = this.store.reviewRow(id);
    if (!row || row.unregistered_at !== null) return;
    const rt = this.runtime.get(id);
    let st: fs.Stats | null = null;
    try {
      st = fs.statSync(row.path);
    } catch {
      st = null;
    }
    if (!st?.isFile()) {
      this.store.markMissing(id);
      this.set(id, {
        state: 'missing',
        message: `The review file ${row.path} no longer exists (the worktree may have been cleaned up). Ask the agent to re-register it or unregister the review.`,
        errors: [],
        fileKey: null,
      });
      return;
    }
    const key = fileKey(st);
    if (!force && rt && rt.fileKey === key && rt.state !== 'missing') return;
    const text = this.readFile(row.path);
    const parsed =
      text === null
        ? { errors: [{ path: '(file)', message: 'unreadable or larger than 256 KiB' }] }
        : readReviewConfig(text);
    if ('errors' in parsed) {
      this.set(id, {
        state: 'invalid',
        message: 'The review file has errors; showing the last good version.',
        errors: parsed.errors,
        fileKey: key,
      });
      return;
    }
    const config = parsed.config;
    if (config.id !== id) {
      this.set(id, {
        state: 'invalid',
        message: 'The review id in the file changed; ids are permanent (open Hosts and links use them).',
        errors: [
          {
            path: 'id',
            message: `changed from "${id}" to "${config.id}"`,
            hint: `restore "id": "${id}", or register the file again as a new review`,
          },
        ],
        fileKey: key,
      });
      return;
    }
    let site: PublishedSite;
    try {
      const found = await fetchSite(config.site, this.fetcher);
      if (!found) throw new FetchError(`${config.site}/construct.json not found — is this a site of construct-build?`);
      site = found;
    } catch (e) {
      this.store.markRead(id);
      this.set(id, {
        state: 'unreachable',
        message: `The site at ${config.site} is unreachable: ${e instanceof Error ? e.message : String(e)}. If the preview expired, republish it and update "site" if the URL changed.`,
        errors: [],
        fileKey: key,
      });
      return;
    }
    const { boards, errors } = resolveBoards(config, site.stories);
    if (errors.length) {
      this.set(id, {
        state: 'invalid',
        message: 'Some boards or stories in the review file do not exist in the site.',
        errors,
        fileKey: key,
      });
      return;
    }
    const good: LastGood = { config, boards, buildId: site.buildId };
    const before = row.last_good_json;
    const json = JSON.stringify(good);
    this.store.saveLastGood(id, json);
    this.set(id, { state: 'ok', message: null, errors: [], fileKey: key });
    if (before !== json) this.emit({ type: 'review-changed', ids: [id] });
  }

  /** Stat every registered file; reload changed or newly missing ones. */
  async pollFiles(): Promise<void> {
    await Promise.all(this.store.reviewRows().map((r) => this.reload(r.id, false)));
  }

  /** Re-read the manifests; another build (republish) reloads the review. */
  async pollSites(): Promise<void> {
    await Promise.all(
      this.store.reviewRows().map(async (row) => {
        const rt = this.runtime.get(row.id);
        if (!rt || rt.state === 'missing' || rt.state === 'invalid') return;
        const good = this.lastGood(row);
        if (!good) return this.reload(row.id, true);
        try {
          const site = await fetchSite(good.config.site, this.fetcher);
          if (rt.state === 'unreachable' || site?.buildId !== good.buildId) await this.reload(row.id, true);
        } catch {
          if (rt.state !== 'unreachable') await this.reload(row.id, true);
        }
      }),
    );
  }
}
