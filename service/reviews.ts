/**
 * Review registry: agents register review config files (JSONC) by absolute
 * path. The file is the single source of truth; the service watches it and
 * the Storybook it points at, and keeps the last good resolution so a review
 * keeps rendering while its file is temporarily invalid or gone.
 */
import { createHash } from 'node:crypto';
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
import { fetchSite } from '../shared/site';
import { FetchError, fetchPreviewDocument, fetchStorybookJson } from '../shared/storybookFetch';
import type { ManifestDevice, ReviewDetail, ReviewState, ReviewSummary, ServerEvent } from '../shared/types';
import { type BarJobs, storyBarResult } from './bars';
import type { ReviewRow, ReviewStore } from './store';

export interface BuildInfo {
  buildId: string | null;
  /** See `ReviewSummary.captureKey`. */
  captureKey: string | null;
  bridgeProtocol: number | null;
  addonVersion: string | null;
  devices: ManifestDevice[];
  /** Set for a site of `construct-build`: its manifest declares the devices, so nothing extracts them. */
  declared?: Record<string, string[]>;
}

interface LastGood {
  config: ReviewConfig;
  boards: ResolvedBoard[];
  build: BuildInfo;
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

export type Fetcher = (origin: string, pathname: string) => Promise<unknown | null>;
export type PreviewFetcher = (origin: string) => Promise<string | null>;

function fileKey(st: fs.Stats): string {
  return `${st.ino}:${st.size}:${st.mtimeMs}`;
}

/**
 * Content identity of a published Storybook without a build manifest. Its
 * preview document names hashed chunks, so it changes with any story's code.
 * A dev server's document does not; it gets no key rather than a wrong one.
 */
export function contentKey(preview: string | null, index: unknown): string | null {
  if (!preview || preview.includes('/@vite/client') || !/-[\w-]{6,}\.js|\.[0-9a-f]{8,}\.[\w.]*js/.test(preview))
    return null;
  const digest = createHash('sha256').update(preview).update('\0').update(JSON.stringify(index)).digest('hex');
  return `c-${digest.slice(0, 32)}`;
}

function parseBuild(raw: unknown): Omit<BuildInfo, 'captureKey'> {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const devices = Array.isArray(r.devices)
    ? (r.devices as unknown[]).filter(
        (d): d is ManifestDevice =>
          typeof d === 'object' &&
          d !== null &&
          typeof (d as ManifestDevice).id === 'string' &&
          typeof (d as ManifestDevice).width === 'number' &&
          typeof (d as ManifestDevice).geometry === 'object',
      )
    : [];
  return {
    buildId: typeof r.buildId === 'string' && /^[a-z0-9-]{1,64}$/.test(r.buildId) ? r.buildId : null,
    bridgeProtocol: typeof r.bridgeProtocol === 'number' ? r.bridgeProtocol : null,
    addonVersion: typeof r.addonVersion === 'string' ? r.addonVersion.slice(0, 128) : null,
    devices: devices.slice(0, 256),
  };
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

function declaredKey(storybook: string, captureKey: string | null | undefined): string {
  return `${storybook}|${captureKey ?? ''}`;
}

export class ReviewRegistry {
  private runtime = new Map<string, Runtime>();
  /** Devices stories declare, per Storybook build (filled by the service). */
  private declared = new Map<string, Record<string, string[]>>();
  bars?: BarJobs;
  private chains = new Map<string, Promise<void>>();

  constructor(
    private readonly store: ReviewStore,
    private readonly emit: (e: ServerEvent) => void,
    private readonly fetcher: Fetcher = fetchStorybookJson,
    private readonly previewFetcher: PreviewFetcher = fetcher === fetchStorybookJson
      ? fetchPreviewDocument
      : async () => null,
  ) {}

  private async fetchBuild(origin: string): Promise<{ build: BuildInfo; index: unknown | null }> {
    const site = await fetchSite(origin, this.fetcher);
    if (site) {
      const { buildId, index, declared } = site;
      return {
        build: { buildId, captureKey: buildId, bridgeProtocol: null, addonVersion: null, devices: [], declared },
        index,
      };
    }
    const [manifest, index] = await Promise.all([
      this.fetcher(origin, '/sbr-build.json'),
      this.fetcher(origin, '/index.json'),
    ]);
    const build = parseBuild(manifest);
    const captureKey = build.buildId ?? contentKey(await this.previewFetcher(origin), index);
    return { build: { ...build, captureKey }, index };
  }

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
    const declared =
      good?.build.declared ??
      (good ? this.declared.get(declaredKey(good.config.storybook, good.build.captureKey)) : undefined);
    const legacyBuild = good?.build.declared ? null : (good?.build.buildId ?? null);
    const bars = good && legacyBuild && this.bars ? this.bars.read(good.config.storybook, legacyBuild) : null;
    const boards: ReviewDetail['boards'] = (good?.boards ?? []).map((b) => ({
      ...b,
      stories: b.stories.map((s) => {
        const result = bars ? storyBarResult(bars, s.id) : undefined;
        return {
          ...s,
          devices: s.devices ?? declared?.[s.id],
          ...(this.bars
            ? {
                bar: {
                  state: result?.state ?? (bars || !legacyBuild ? 'absent' : 'pending'),
                  ...(result?.state === 'invalid' ? { warnings: result.warnings } : {}),
                },
              }
            : {}),
        };
      }),
    }));
    return {
      ...this.summary(row),
      description: good?.config.description ?? null,
      devices: good?.build.devices ?? [],
      boards,
    };
  }

  /** Whether the devices stories declare are known for this Storybook build. */
  hasDeclared(storybook: string, captureKey: string | null): boolean {
    return this.declared.has(declaredKey(storybook, captureKey));
  }

  /** Record the devices stories declare for a build; true when they changed. */
  setDeclared(storybook: string, captureKey: string | null, devices: Record<string, string[]>): boolean {
    const key = declaredKey(storybook, captureKey);
    const before = this.declared.get(key);
    this.declared.set(key, devices);
    // Keep only recent builds.
    while (this.declared.size > 64) this.declared.delete(this.declared.keys().next().value!);
    return JSON.stringify(before ?? null) !== JSON.stringify(devices);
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
      storybook: good?.config.storybook ?? null,
      buildId: good?.build.buildId ?? null,
      captureKey: good?.build.captureKey ?? null,
      site: Boolean(good?.build.declared),
      bridge: Boolean(good && good.build.bridgeProtocol !== null),
      bridgeProtocol: good?.build.bridgeProtocol ?? null,
      addonVersion: good?.build.addonVersion ?? null,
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
      return JSON.parse(row.last_good_json) as LastGood;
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
    let index: unknown;
    let build: BuildInfo;
    try {
      const fetched = await this.fetchBuild(config.storybook);
      const idx = fetched.index;
      if (idx === null)
        throw new FetchError(`${config.storybook}/construct.json not found — is this a site of construct-build?`);
      index = idx;
      build = fetched.build;
    } catch (e) {
      this.store.markRead(id);
      this.set(id, {
        state: 'unreachable',
        message: `The site at ${config.storybook} is unreachable: ${e instanceof Error ? e.message : String(e)}. If the preview expired, republish it and update "site" if the URL changed.`,
        errors: [],
        fileKey: key,
      });
      return;
    }
    const { boards, errors } = resolveBoards(config, index);
    if (errors.length) {
      this.set(id, {
        state: 'invalid',
        message: 'Some boards or stories in the review file do not exist in the site.',
        errors,
        fileKey: key,
      });
      return;
    }
    const good: LastGood = { config, boards, build };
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

  /** Re-read build manifests and index; a new buildId (republish) or index change reloads the review. */
  async pollStorybooks(): Promise<void> {
    await Promise.all(
      this.store.reviewRows().map(async (row) => {
        const rt = this.runtime.get(row.id);
        if (!rt || rt.state === 'missing' || rt.state === 'invalid') return;
        const good = this.lastGood(row);
        if (!good) return this.reload(row.id, true);
        try {
          const { build, index: idx } = await this.fetchBuild(good.config.storybook);
          const buildChanged =
            build.captureKey !== good.build.captureKey ||
            build.buildId !== good.build.buildId ||
            build.bridgeProtocol !== good.build.bridgeProtocol ||
            build.addonVersion !== good.build.addonVersion;
          const indexChanged =
            idx === null ||
            (() => {
              const resolved = resolveBoards(good.config, idx);
              return resolved.errors.length > 0 || JSON.stringify(resolved.boards) !== JSON.stringify(good.boards);
            })();
          if (rt.state === 'unreachable' || buildChanged || indexChanged) await this.reload(row.id, true);
        } catch {
          if (rt.state !== 'unreachable') await this.reload(row.id, true);
        }
      }),
    );
  }
}
