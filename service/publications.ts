/**
 * Publication projection over the hawk-routes site registry.
 *
 * Reads `<routesDir>/sites.json` (world-readable, owned by hawk-routes) and
 * each active generation's `sbr-build.json` / `index.json` straight from the
 * confined site tree. Generations are immutable, so manifests are cached by
 * `<host>/<gen>`. The service never talks to story documents.
 */
import fs from 'node:fs';
import path from 'node:path';
import { LIMITS } from '../shared/limits';
import type { Board, ManifestDevice, Publication, PublicationDetail } from '../shared/types';

interface SiteRecord {
  host?: unknown;
  activeGen?: unknown;
  expiresAt?: unknown;
  createdAt?: unknown;
  ownerProject?: unknown;
  ownerWorktreeKey?: unknown;
  meta?: {
    kind?: unknown;
    project?: unknown;
    worktreeKey?: unknown;
    branch?: unknown;
    commit?: unknown;
    builtAt?: unknown;
  };
}

interface BuildManifest {
  buildId: string;
  project: string;
  worktreeKey: string;
  branch: string;
  head: string;
  dirty: boolean;
  publishedAt: string;
  addonVersion: string | null;
  bridgeProtocol: number | null;
  devices: ManifestDevice[];
  boards: Board[];
}

const HOST_RE = /^storybook-[a-z0-9-]{1,63}\.[a-z0-9.-]{1,200}$/;
const GEN_RE = /^gen-[A-Za-z0-9-]{1,80}$/;
const BUILD_ID_RE = /^[a-z0-9-]{1,64}$/;

function s(v: unknown, max = 1024): string | null {
  return typeof v === 'string' && v.length <= max ? v : null;
}

/** Read a regular, non-symlink file with a size cap. Returns null when absent or invalid. */
export function readBounded(file: string, maxBytes: number): string | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > maxBytes) return null;
    const buf = Buffer.alloc(st.size);
    let off = 0;
    while (off < st.size) {
      const n = fs.readSync(fd, buf, off, st.size - off, off);
      if (n <= 0) break;
      off += n;
    }
    return buf.subarray(0, off).toString('utf8');
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function validDevice(d: unknown): d is ManifestDevice {
  if (typeof d !== 'object' || d === null) return false;
  const r = d as Record<string, unknown>;
  return (
    s(r.id, 64) !== null &&
    s(r.name, 128) !== null &&
    (r.kind === 'phone' || r.kind === 'tablet' || r.kind === 'desktop') &&
    isNum(r.width) &&
    isNum(r.height) &&
    typeof r.geometry === 'object' &&
    r.geometry !== null
  );
}

function validBoard(b: unknown): b is Board {
  if (typeof b !== 'object' || b === null) return false;
  const r = b as Record<string, unknown>;
  return (
    s(r.key, 1024) !== null &&
    s(r.importPath, 1024) !== null &&
    s(r.title, 1024) !== null &&
    typeof r.draft === 'boolean' &&
    Array.isArray(r.stories) &&
    r.stories.every((x) => typeof x === 'object' && x !== null && s((x as Record<string, unknown>).id, 512) !== null)
  );
}

export function parseManifest(raw: string | null): BuildManifest | null {
  if (!raw) return null;
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  const buildId = s(j.buildId, 64);
  if (!buildId || !BUILD_ID_RE.test(buildId)) return null;
  const devices = Array.isArray(j.devices) ? j.devices.filter(validDevice).slice(0, 256) : [];
  const boards = Array.isArray(j.boards) ? j.boards.filter(validBoard).slice(0, 4096) : [];
  return {
    buildId,
    project: s(j.project, 128) ?? '',
    worktreeKey: s(j.worktreeKey, 4096) ?? '',
    branch: s(j.branch, 512) ?? '',
    head: s(j.head, 64) ?? '',
    dirty: j.dirty === true,
    publishedAt: s(j.publishedAt, 64) ?? '',
    addonVersion: s(j.addonVersion, 128),
    bridgeProtocol: isNum(j.bridgeProtocol) ? j.bridgeProtocol : null,
    devices,
    boards,
  };
}

/** Plain-mode boards from `index.json` when a publication has no build manifest. */
export function boardsFromPlainIndex(raw: string | null, project: string): Board[] {
  if (!raw) return [];
  let j: {
    entries?: Record<string, { id?: unknown; title?: unknown; name?: unknown; importPath?: unknown; type?: unknown }>;
  };
  try {
    j = JSON.parse(raw) as typeof j;
  } catch {
    return [];
  }
  const boards = new Map<string, Board>();
  for (const e of Object.values(j.entries ?? {})) {
    if (e?.type !== 'story') continue;
    const id = s(e.id, 512);
    const title = s(e.title, 1024);
    const importPath = s(e.importPath, 1024)?.replace(/^\.\//, '');
    if (!id || !title || !importPath) continue;
    let b = boards.get(importPath);
    if (!b) {
      b = { key: `${project}:${importPath}`, importPath, title, draft: title.startsWith('Drafts/'), stories: [] };
      boards.set(importPath, b);
    }
    b.stories.push({ id, name: s(e.name, 512) ?? id });
  }
  return [...boards.values()].sort((a, b) => Number(b.draft) - Number(a.draft) || a.title.localeCompare(b.title));
}

export interface SiteSummary {
  label: string;
  host: string;
  gen: string;
  project: string;
  worktreeKey: string;
  branch: string;
  commit: string;
  builtAt: string;
  expiresAt: string;
}

/** Project the registry into active Storybook sites. */
export function projectSites(raw: string | null, now: number): SiteSummary[] {
  if (!raw) return [];
  let j: { sites?: unknown };
  try {
    j = JSON.parse(raw) as { sites?: unknown };
  } catch {
    return [];
  }
  const sites = Array.isArray(j.sites) ? (j.sites as SiteRecord[]) : [];
  const out: SiteSummary[] = [];
  for (const site of sites) {
    const host = s(site.host, 255);
    const gen = s(site.activeGen, 128);
    if (!host || !gen || !HOST_RE.test(host) || !GEN_RE.test(gen)) continue;
    if (site.meta?.kind !== 'storybook') continue;
    const expiresAt = s(site.expiresAt, 64) ?? '';
    const exp = Date.parse(expiresAt);
    if (Number.isFinite(exp) && exp <= now) continue;
    out.push({
      label: host.split('.')[0]!,
      host,
      gen,
      project: s(site.meta.project, 128) ?? s(site.ownerProject, 128) ?? '',
      worktreeKey: s(site.meta.worktreeKey, 4096) ?? s(site.ownerWorktreeKey, 4096) ?? '',
      branch: s(site.meta.branch, 512) ?? '',
      commit: s(site.meta.commit, 64) ?? '',
      builtAt: s(site.meta.builtAt, 64) ?? s(site.createdAt, 64) ?? '',
      expiresAt,
    });
  }
  return out;
}

interface CachedGen {
  manifest: BuildManifest | null;
  boards: Board[];
}

export class PublicationIndex {
  private cache = new Map<string, CachedGen>();
  private sites: SiteSummary[] = [];
  private signature = '';

  constructor(
    private readonly routesDir: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Re-read the registry. Returns labels whose active generation changed (added, replaced, removed). */
  refresh(): string[] {
    const raw = readBounded(path.join(this.routesDir, 'sites.json'), LIMITS.sitesRegistryBytes);
    const next = projectSites(raw, this.now());
    const before = new Map(this.sites.map((x) => [x.label, x.gen]));
    const after = new Map(next.map((x) => [x.label, x.gen]));
    const changed: string[] = [];
    for (const [label, gen] of after) if (before.get(label) !== gen) changed.push(label);
    for (const label of before.keys()) if (!after.has(label)) changed.push(label);
    this.sites = next.sort((a, b) => b.builtAt.localeCompare(a.builtAt));
    const sig = next
      .map((x) => `${x.host}@${x.gen}`)
      .sort()
      .join('\n');
    const firstLoad = this.signature === '';
    this.signature = sig || '-';
    // Drop cache entries for generations that are gone.
    const live = new Set(next.map((x) => `${x.host}/${x.gen}`));
    for (const k of this.cache.keys()) if (!live.has(k)) this.cache.delete(k);
    return firstLoad ? [] : changed;
  }

  private load(site: SiteSummary): CachedGen {
    const key = `${site.host}/${site.gen}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const dir = path.join(this.routesDir, 'sites', site.host, site.gen);
    const manifest = parseManifest(readBounded(path.join(dir, 'sbr-build.json'), LIMITS.manifestBytes));
    const boards = manifest
      ? manifest.boards
      : boardsFromPlainIndex(readBounded(path.join(dir, 'index.json'), LIMITS.manifestBytes), site.project);
    const entry = { manifest, boards };
    this.cache.set(key, entry);
    return entry;
  }

  summaries(): SiteSummary[] {
    return this.sites;
  }

  list(openCounts: (project: string, worktreeKey: string) => number): Publication[] {
    return this.sites.map((site) => this.toPublication(site, openCounts));
  }

  get(label: string, openCounts: (project: string, worktreeKey: string) => number): PublicationDetail | null {
    const site = this.sites.find((x) => x.label === label);
    if (!site) return null;
    const gen = this.load(site);
    return {
      ...this.toPublication(site, openCounts),
      devices: gen.manifest?.devices ?? [],
      boards: gen.boards,
    };
  }

  private toPublication(site: SiteSummary, openCounts: (project: string, worktreeKey: string) => number): Publication {
    const gen = this.load(site);
    const m = gen.manifest;
    return {
      label: site.label,
      host: site.host,
      url: `https://${site.host}`,
      project: site.project,
      worktreeKey: site.worktreeKey,
      branch: m?.branch || site.branch,
      head: m?.head || site.commit,
      dirty: m?.dirty ?? false,
      builtAt: m?.publishedAt || site.builtAt,
      expiresAt: site.expiresAt,
      buildId: m?.buildId ?? null,
      bridge: Boolean(m && m.bridgeProtocol !== null),
      bridgeProtocol: m?.bridgeProtocol ?? null,
      addonVersion: m?.addonVersion ?? null,
      boardCount: gen.boards.length,
      draftBoardCount: gen.boards.filter((b) => b.draft).length,
      openComments: openCounts(site.project, site.worktreeKey),
    };
  }

  /** Resolve a story within a publication to server-side identifiers. */
  resolveStory(label: string, storyId: string): { project: string; worktreeKey: string; boardKey: string } | null {
    const site = this.sites.find((x) => x.label === label);
    if (!site) return null;
    const board = this.load(site).boards.find((b) => b.stories.some((st) => st.id === storyId));
    if (!board) return null;
    return { project: site.project, worktreeKey: site.worktreeKey, boardKey: board.key };
  }
}
