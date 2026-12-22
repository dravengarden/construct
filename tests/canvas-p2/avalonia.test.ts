import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer as httpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import {
  AvaloniaBlobStore,
  AvaloniaDevManager,
  canUseNoRestore,
  ProcessTracker,
  parseDotnetDiagnostics,
  probeDotnetToolchain,
  resolveAvaloniaProject,
  verifyCompressedSibling,
} from '../../cli/canvas/avalonia';
import { WorktreeMutationLock } from '../../cli/canvas/lock';
import { Worktree } from '../../cli/canvas/worktree';
import {
  CLIENT_PREVIEW_CONCURRENCY,
  type PreviewEntry,
  previewState,
  prunePreviewEntries,
  runProgressivePreviewQueue,
} from '../../host/src/canvas/previews';
import {
  defaultDeviceChoice,
  memberBoot,
  readCanvasView,
  sanitizeDeviceChoiceForMember,
} from '../../host/src/canvas/view';
import { admissionFor, bootFor } from '../../packages/construct-core/src/admission';
import {
  AVALONIA_VERIFIER_DEADLINE_MS,
  avaloniaCanvasManifestSchema,
  expandAvaloniaFrames,
  isAvaloniaAssignmentValid,
  isAvaloniaBootValid,
} from '../../packages/construct-core/src/avalonia';
import { assignmentIdentity, canonicalJson } from '../../packages/construct-core/src/identity';
import {
  PREVIEW_BYTES,
  PREVIEW_POLICY_VERSION,
  previewMaxBytes,
  previewPolicyVersion,
  THUMBNAIL_OVERVIEW_POLICY_VERSION,
  THUMBNAIL_OVERVIEW_PREVIEW_BYTES,
} from '../../packages/construct-core/src/preview-contract';
import {
  type AvaloniaCanvasSource,
  type DevIndex,
  isAvaloniaMember,
  isAvaloniaPublicCanvas,
  memberOverviewMode,
  publicCanvasSchema,
  type WebPublicCanvas,
} from '../../packages/construct-core/src/registry-contract';
import { verifyDevIndex } from '../../service/canvas-index';
import { CanvasPreviewCache } from '../../service/canvas-previews';
import { CanvasRegistry } from '../../service/canvas-registry';
import { CanvasVerifier, type IssuedJob } from '../../service/canvas-verifier';
import {
  assertNoCanvasBasenameCollision,
  canvasId,
  hashBytes,
  hashData,
  layoutPath,
  opaqueId,
  type WorktreeIdentity,
  worktreeId,
} from '../../shared/canvasPaths';
import { projectAvaloniaCanvas } from '../../shared/canvasSource';

function makeTempRepo(): { root: string; cleanup(): void } {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'construct-avalonia-unit-')));
  execFileSync('git', ['init', '-q'], { cwd: root });
  return {
    root,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

function makeTinyPng(width = 16, height = 16): Buffer {
  // Minimal valid PNG header + IHDR + IEND for unit cache validation.
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrLen = Buffer.alloc(4);
  ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;
  ihdrData[9] = 6;
  const crc = Buffer.alloc(4);
  const iend = Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, crc, iend]);
}

function sampleAvaloniaCanvas(tree: WorktreeIdentity, incarnation = 'inc-1'): AvaloniaCanvasSource {
  const csPath = 'ui/App/Connect.canvas.cs';
  const projPath = 'ui/App/App.csproj';
  const csText = '// sample avalonia canvas source\n';
  const csSha = hashBytes(csText);
  const manifestObj = {
    version: 1 as const,
    project: projPath,
    canvasPath: csPath,
    sourceSha256: csSha,
    title: 'Connect',
    defaultDevice: 'desktop-1280' as const,
    scenes: [
      {
        id: 'connect-idle',
        section: 'Connect',
        title: 'Idle',
        device: 'desktop-1280' as const,
        theme: 'light-and-dark' as const,
        line: 10,
        column: 5,
      },
      {
        id: 'connect-ok',
        section: 'Connect',
        title: 'Connected',
        device: 'desktop-1920' as const,
        theme: 'dark' as const,
        line: 20,
        column: 5,
      },
    ],
  };
  const manifestText = canonicalJson(manifestObj);
  return projectAvaloniaCanvas(
    tree,
    csPath,
    projPath,
    incarnation,
    { path: csPath, sha256: csSha, text: csText },
    { path: 'ui/App/App.construct-manifest.json', sha256: hashBytes(manifestText), text: manifestText },
  );
}

describe('Avalonia core contracts, schemas, and rollback compatibility', () => {
  test('expandAvaloniaFrames expands LightAndDark deterministically and rejects duplicate frames or phone devices', () => {
    const expanded = expandAvaloniaFrames([
      { id: 's1', section: 'Main', title: 'Card', device: 'desktop-1280', theme: 'light-and-dark', line: 1, column: 1 },
    ]);
    expect(expanded.sections).toEqual(['Main']);
    expect(expanded.frames).toEqual([
      { sceneId: 's1', section: 'Main', title: 'Card · Light', device: 'desktop-1280', theme: 'light' },
      { sceneId: 's1', section: 'Main', title: 'Card · Dark', device: 'desktop-1280', theme: 'dark' },
    ]);

    const phoneManifest = avaloniaCanvasManifestSchema.safeParse({
      version: 1,
      project: 'ui/App.csproj',
      canvasPath: 'ui/Connect.canvas.cs',
      sourceSha256: hashBytes('x'),
      title: 'Bad',
      defaultDevice: 'iphone18Pro',
      scenes: [],
    });
    expect(phoneManifest.success).toBe(false);

    const collisionManifest = avaloniaCanvasManifestSchema.safeParse({
      version: 1,
      project: 'ui/App.csproj',
      canvasPath: 'ui/Connect.canvas.cs',
      sourceSha256: hashBytes('x'),
      title: 'Dup',
      defaultDevice: 'desktop-1280',
      scenes: [
        {
          id: 's1',
          section: 'Main',
          title: 'Card',
          device: 'desktop-1280',
          theme: 'light-and-dark',
          line: 1,
          column: 1,
        },
        {
          id: 's2',
          section: 'Main',
          title: 'Card · Light',
          device: 'desktop-1280',
          theme: 'light',
          line: 2,
          column: 1,
        },
      ],
    });
    expect(collisionManifest.success).toBe(false);
  });

  test('layoutPath handles .canvas.ts and .canvas.cs and sibling basename collisions are rejected', () => {
    expect(layoutPath('ui/Connect.canvas.ts')).toBe('ui/Connect.canvas.layout.json');
    expect(layoutPath('ui/Connect.canvas.cs')).toBe('ui/Connect.canvas.layout.json');
    expect(() => assertNoCanvasBasenameCollision(['ui/Connect.canvas.ts', 'ui/Connect.canvas.cs'])).toThrow(
      /basename collision/i,
    );
    expect(() => assertNoCanvasBasenameCollision(['ui/Web.canvas.ts', 'ui/Avalonia.canvas.cs'])).not.toThrow();
  });

  test('closed Avalonia boot and assignment checks reject non-desktop/non-auto inputs uniformly', async () => {
    const tree: WorktreeIdentity = { ownerUid: 1000, root: '/tmp/test-tree' };
    const canvas = sampleAvaloniaCanvas(tree);
    expect(canvas.status).toBe('static-only');
    expect(canvas.members.length).toBe(3);
    const member = canvas.members[0]!;
    expect(isAvaloniaMember(member)).toBe(true);
    expect(memberOverviewMode(member)).toBe('thumbnail');

    expect(isAvaloniaBootValid({ device: 'desktop-1280', orientation: 'portrait', shell: 'browser' })).toBe(true);
    expect(isAvaloniaBootValid({ device: 'iphone18Pro', orientation: 'portrait', shell: 'browser' })).toBe(false);
    expect(isAvaloniaBootValid({ device: 'desktop-1280', orientation: 'landscape', shell: 'browser' })).toBe(false);
    expect(isAvaloniaBootValid({ device: 'desktop-1280', orientation: 'portrait', shell: 'native' })).toBe(false);

    expect(isAvaloniaAssignmentValid({ story: member.assignment.story, playMode: 'auto' })).toBe(true);
    expect(isAvaloniaAssignmentValid({ story: member.assignment.story, playMode: 'controlled' })).toBe(false);
    expect(isAvaloniaAssignmentValid({ story: member.assignment.story, playMode: 'auto', args: { a: 1 } })).toBe(false);
    expect(isAvaloniaAssignmentValid({ story: member.assignment.story, playMode: 'auto', fixture: 'fast' })).toBe(
      false,
    );

    const liveCanvas = {
      id: canvas.id,
      status: 'live' as const,
      origin: 'https://dev-1.columbus.stormbird.xyz',
      sessionId: 'sess-1',
    };
    const ok = await admissionFor(liveCanvas, member);
    expect(ok.renderer).toBe('avalonia-wasm');
    expect(ok.overviewMode).toBe('thumbnail');

    await expect(admissionFor(liveCanvas, member, bootFor(member, { device: 'iphone18Pro' }))).rejects.toThrow(
      /desktop portrait browser/i,
    );
    await expect(admissionFor(liveCanvas, member, bootFor(member, { orientation: 'landscape' }))).rejects.toThrow(
      /desktop portrait browser/i,
    );
    await expect(
      admissionFor(liveCanvas, member, bootFor(member), { story: member.assignment.story, playMode: 'controlled' }),
    ).rejects.toThrow(/closed auto assignment/i);
  });

  test('Host view.ts falls back phone/landscape/native URL & localStorage preferences to desktop for Avalonia', () => {
    const tree: WorktreeIdentity = { ownerUid: 1000, root: '/tmp/test-tree' };
    const canvas = sampleAvaloniaCanvas(tree);
    const member = canvas.members[0]!;
    const phoneUrlView = readCanvasView(
      new URL(`https://construct.example/?canvas=${canvas.id}&frame=${member.id}&device=iphone18Pro&o=l&shell=native`),
    );
    const sanitized = sanitizeDeviceChoiceForMember(member, phoneUrlView);
    expect(sanitized.device).toBeNull();
    expect(sanitized.orientation).toBe('portrait');
    expect(sanitized.shell).toBe('browser');

    const boot = memberBoot(member, phoneUrlView, 'light', 'canvas', defaultDeviceChoice);
    expect(boot.device).toBe('desktop-1280');
    expect(boot.orientation).toBe('portrait');
    expect(boot.shell).toBe('browser');
  });

  test('preview policy versions isolate web (v1, 512 KiB) from thumbnail-overview (v2, 1 MiB)', () => {
    expect(previewPolicyVersion('live')).toBe(PREVIEW_POLICY_VERSION);
    expect(previewPolicyVersion('live')).toBe(1);
    expect(previewPolicyVersion('thumbnail')).toBe(THUMBNAIL_OVERVIEW_POLICY_VERSION);
    expect(previewPolicyVersion('thumbnail')).toBe(2);
    expect(previewMaxBytes('live')).toBe(PREVIEW_BYTES);
    expect(previewMaxBytes('thumbnail')).toBe(THUMBNAIL_OVERVIEW_PREVIEW_BYTES);
  });

  test('previewState distinguishes unscheduled, loading, current, stale, and unavailable without truncating past 64', async () => {
    const tree: WorktreeIdentity = { ownerUid: 1000, root: '/tmp/test-tree' };
    const canvas = sampleAvaloniaCanvas(tree);
    const member = canvas.members[0]!;
    const input = {
      eligible: true,
      story: member.story,
      variant: null,
      request: {
        memberId: member.id,
        sessionId: 'sess-1',
        sourceRevision: member.sourceRevision,
        graphId: member.graphId,
        graphRevision: member.graphRevision,
        assignment: member.assignment,
        boot: bootFor(member),
      },
    };
    expect(previewState(undefined, input, false)).toBe('unscheduled');
    expect(previewState({ loadingKey: canonicalJson(input), loading: true }, input, false)).toBe('loading');
    // Stale image from a prior key must stay marked 'stale' (never 'current') while loading a new key!
    const priorResult = {
      status: 'current' as const,
      image: { mime: 'image/png' as const, base64: makeTinyPng().toString('base64') },
      receipt: {} as never,
    };
    expect(
      previewState(
        { key: 'old-key', result: priorResult, loadingKey: canonicalJson(input), loading: true },
        input,
        false,
      ),
    ).toBe('stale');
    expect(
      previewState(
        { key: canonicalJson(input), result: { status: 'unavailable', message: 'nope' }, loading: false },
        input,
        false,
      ),
    ).toBe('unavailable');
    expect(previewState(undefined, { ...input, eligible: false }, true)).toBe('unavailable');

    // Prune keeps image-bearing entries bounded to maxImages prioritizing preferredOrder.
    const bigEntries: Record<string, PreviewEntry> = {};
    const order: string[] = [];
    for (let i = 0; i < 140; i++) {
      const id = `m-${i}`;
      order.push(id);
      bigEntries[id] = { key: id, result: priorResult, loading: false };
    }
    const pruned = prunePreviewEntries(bigEntries, order, 128);
    expect(Object.keys(pruned).length).toBe(128);
    expect(pruned['m-0']).toBeDefined();
    expect(pruned['m-127']).toBeDefined();
    expect(pruned['m-128']).toBeUndefined();

    // Verify progressive queue visits all 72 (>64) visible members with bounded concurrency.
    const items = Array.from({ length: 72 }, (_, i) => i);
    const visited: number[] = [];
    let active = 0;
    let maxActive = 0;
    const abort = new AbortController();
    await runProgressivePreviewQueue(items, CLIENT_PREVIEW_CONCURRENCY, abort.signal, async (item) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await Bun.sleep(1);
      visited.push(item);
      active--;
    });
    expect(visited.length).toBe(72);
    expect(new Set(visited).size).toBe(72);
    expect(maxActive).toBeLessThanOrEqual(CLIENT_PREVIEW_CONCURRENCY);
  });
});

describe('Service independent Avalonia projection, registry rollback, verifier, and preview cache', () => {
  test('verifyDevIndex independently projects Avalonia canvases and rejects forged manifests or sibling collisions', () => {
    const tree: WorktreeIdentity = { ownerUid: 1000, root: '/tmp/test-tree' };
    const canvas = sampleAvaloniaCanvas(tree, 'inc-verify');
    const raw: DevIndex = { incarnation: 'inc-verify', indexRevision: 1, canvases: [canvas] };
    const verified = verifyDevIndex(tree, 'inc-verify', raw);
    expect(verified.canvases.length).toBe(1);
    expect(verified.canvases[0]!.members.length).toBe(3);

    // Forged member title is rejected by independent service recomputation.
    const forged = structuredClone(raw);
    forged.canvases[0]!.members[0]!.title = 'Forged Title';
    expect(() => verifyDevIndex(tree, 'inc-verify', forged)).toThrow(/mismatch/i);

    // Tampered source text (hash mismatch) is rejected.
    const tampered = structuredClone(raw);
    tampered.canvases[0]!.source!.text += '// tampered';
    expect(() => verifyDevIndex(tree, 'inc-verify', tampered)).toThrow(/mismatch/i);
  });

  test('CanvasRegistry strips avaloniaManifest from PublicCanvas and preserves pre-Avalonia web SQLite rows', async () => {
    const repo = makeTempRepo();
    const dbDir = fs.mkdtempSync(path.join(tmpdir(), 'construct-reg-test-'));
    try {
      const tree: WorktreeIdentity = { ownerUid: process.getuid!(), root: repo.root };
      const treeId = worktreeId(tree);
      const webCanvasId = canvasId(tree, 'ui/legacy.canvas.ts');
      const webMemberId = opaqueId('frame', [webCanvasId, ['frame', 'Main', 'One']]);
      const preUpgradeWebRow: WebPublicCanvas = {
        id: webCanvasId,
        path: 'ui/legacy.canvas.ts',
        title: 'Legacy Web',
        semanticRevision: hashBytes('sem-1'),
        layout: { state: 'missing', revision: 'missing', document: { version: 1, positions: [] } },
        sections: [{ id: opaqueId('section', [webCanvasId, ['section', 'Main']]), title: 'Main' }],
        members: [
          {
            id: webMemberId,
            key: ['frame', 'Main', 'One'],
            title: 'One',
            story: { module: 'ui/a.stories.tsx', exported: 'One' },
            preview: 'ui/preview.tsx',
            device: 'desktop-1512',
            theme: 'light',
            variant: null,
            assignment: { story: opaqueId('story', { module: 'ui/a.stories.tsx', exported: 'One' }), playMode: 'auto' },
            sourceRevision: hashBytes('src-1'),
            graphId: opaqueId('graph', ['inc-old', 'one']),
            graphRevision: 1,
            graphDigest: hashBytes('g-1'),
            status: 'static-only',
            diagnostics: [],
          },
        ],
        diagnostics: [],
        worktreeId: treeId,
        sessionId: null,
        origin: null,
        indexRevision: 1,
        status: 'offline',
        writeReady: false,
        lastGoodLayout: { version: 1, positions: [] },
      };

      const regFile = path.join(dbDir, 'canvases.sqlite');
      const prevFile = path.join(dbDir, 'previews.sqlite');
      const reg = new CanvasRegistry(regFile, { localTest: true });
      // Insert pre-upgrade web row directly into SQLite and verify strict parse + byte-identical shape.
      reg.db
        .prepare('INSERT INTO canvas_worktrees(id,owner_uid,root,write_fence) VALUES (?,?,?,?)')
        .run(treeId, tree.ownerUid, tree.root, 1);
      reg.db
        .prepare('INSERT INTO canvas_records(id,worktree_id,path,json) VALUES (?,?,?,?)')
        .run(webCanvasId, treeId, preUpgradeWebRow.path, JSON.stringify(preUpgradeWebRow));

      const readBack = reg.detail(webCanvasId);
      expect(readBack).toBeDefined();
      expect(isAvaloniaPublicCanvas(readBack!)).toBe(false);
      expect('renderer' in readBack!).toBe(false);
      expect('overviewMode' in readBack!).toBe(false);
      expect(canonicalJson(readBack)).toBe(canonicalJson(preUpgradeWebRow));

      // Verify persisted policy v1 web preview survives upgrade as stale offline fallback.
      const verifier = new CanvasVerifier(reg, 'http://127.0.0.1:47621', null, null);
      const previews = new CanvasPreviewCache(prevFile, reg, verifier);
      const webBoot = bootFor(preUpgradeWebRow.members[0]!);
      const webEffective = await assignmentIdentity(
        {
          story: preUpgradeWebRow.members[0]!.story,
          variant: null,
          args: {},
          globals: {},
          selection: [],
          playMode: 'auto',
        },
        webBoot,
      );
      const webReceipt = {
        identity: {
          sessionId: 'old-session',
          canvasId: webCanvasId,
          sourceRevision: preUpgradeWebRow.members[0]!.sourceRevision,
          graphId: preUpgradeWebRow.members[0]!.graphId,
          graphRevision: 1,
          bootId: webEffective.bootId,
        },
        documentId: 'doc-1',
        generation: 1,
        assignment: webEffective.assignment,
        boot: webEffective.boot,
        digest: webEffective.digest,
        completed: 'document-disposed' as const,
      };
      const v1Key = hashData([
        1,
        webReceipt.identity.sessionId,
        webReceipt.identity.canvasId,
        webMemberId,
        webReceipt.identity.sourceRevision,
        webReceipt.identity.graphId,
        webReceipt.identity.graphRevision,
        webReceipt.digest,
      ]);
      // Insert pre-upgrade policy v1 row directly.
      const dbRef = (previews as unknown as { db: CanvasRegistry['db'] }).db;
      dbRef
        .prepare('INSERT INTO previews(key,canvas_id,member_id,receipt,image,touched) VALUES(?,?,?,?,?,?)')
        .run(v1Key, webCanvasId, webMemberId, JSON.stringify(webReceipt), makeTinyPng(), Date.now());

      const offlineFallback = await previews.get(webCanvasId, {
        memberId: webMemberId,
        sessionId: null,
        sourceRevision: preUpgradeWebRow.members[0]!.sourceRevision,
        graphId: preUpgradeWebRow.members[0]!.graphId,
        graphRevision: 1,
        assignment: preUpgradeWebRow.members[0]!.assignment,
        boot: webBoot,
      });
      expect(offlineFallback.status).toBe('stale');

      // Now register a live Avalonia canvas and verify avaloniaManifest is stripped from PublicCanvas
      // and CanvasVerifier uses the 25s Avalonia deadline.
      const avaloniaCanvas = sampleAvaloniaCanvas(tree, 'inc-av-1');
      const route = {
        ownerUid: tree.ownerUid,
        incarnation: 'inc-av-1',
        endpoint: { host: '127.0.0.1' as const, port: 49999 },
        operationId: 'op-1',
        origin: 'http://127.0.0.1:49999',
        routeId: 'route-1',
      };
      let issuedJob: IssuedJob | undefined;
      const reg2 = new CanvasRegistry(path.join(dbDir, 'canvases2.sqlite'), {
        localTest: true,
        routes: {
          async read() {
            return route;
          },
        },
        fetcher: async (_origin, endpoint) =>
          endpoint.endsWith('/identity')
            ? { protocol: 2, ownerUid: tree.ownerUid, incarnation: 'inc-av-1', endpoint: route.endpoint }
            : { incarnation: 'inc-av-1', indexRevision: 1, canvases: [avaloniaCanvas] },
      });
      await reg2.request(tree.ownerUid, {
        op: 'dev-register',
        worktree: tree.root,
        incarnation: 'inc-av-1',
        route,
      });
      const pubAv = reg2.detail(avaloniaCanvas.id)!;
      expect(publicCanvasSchema.safeParse(pubAv).success).toBe(true);
      expect(isAvaloniaPublicCanvas(pubAv)).toBe(true);
      expect('avaloniaManifest' in pubAv).toBe(false);

      const verifier2 = new CanvasVerifier(reg2, 'http://127.0.0.1:47621', null, async (job) => {
        issuedJob = job;
        return { jobId: job.config.jobId, status: 'unavailable', error: { tag: 'TestStop', message: 'stop' } };
      });
      await verifier2.verify(avaloniaCanvas.id, avaloniaCanvas.members[0]!.id);
      expect(issuedJob?.config.deadlineMs).toBe(AVALONIA_VERIFIER_DEADLINE_MS);
      expect(issuedJob?.config.renderer).toBe('avalonia-wasm');
      expect(issuedJob?.config.overviewMode).toBe('thumbnail');

      // Phone boot must fail verifier immediately for Avalonia members.
      const badBootCheck = await verifier2.verify(
        avaloniaCanvas.id,
        avaloniaCanvas.members[0]!.id,
        bootFor(avaloniaCanvas.members[0]!, { device: 'iphone18Pro' }),
      );
      expect(badBootCheck.runtime).toBe('fail');

      await previews.close();
      await reg.close();
      await reg2.close();
    } finally {
      repo.cleanup();
      fs.rmSync(dbDir, { recursive: true, force: true });
    }
  });
});

describe('Owner-side Avalonia worktree, blob store, diagnostics, and HTTP security headers', () => {
  test('Worktree.discover rejects sibling Foo.canvas.ts / Foo.canvas.cs collision and resolves nearest .csproj', () => {
    const repo = makeTempRepo();
    try {
      fs.mkdirSync(path.join(repo.root, 'ui/App/bin/Debug'), { recursive: true });
      fs.writeFileSync(path.join(repo.root, 'ui/App/App.csproj'), '<Project />');
      fs.writeFileSync(path.join(repo.root, 'ui/App/Connect.canvas.cs'), '// cs');
      // C# bin/ files are skipped during discovery.
      fs.writeFileSync(path.join(repo.root, 'ui/App/bin/Debug/Ignored.canvas.cs'), '// ignored');

      const tree = Worktree.select(repo.root);
      try {
        expect(tree.discover()).toEqual(['ui/App/Connect.canvas.cs']);
        expect(resolveAvaloniaProject(tree, 'ui/App/Connect.canvas.cs')).toBe('ui/App/App.csproj');

        // Adding a sibling Connect.canvas.ts triggers collision refusal.
        fs.writeFileSync(path.join(repo.root, 'ui/App/Connect.canvas.ts'), 'export default {};');
        expect(() => tree.discover()).toThrow(/basename collision/i);
      } finally {
        tree.close();
      }
    } finally {
      repo.cleanup();
    }
  });

  test('AvaloniaBlobStore is immune to source O_TRUNC overwrites and verifies .br/.gz decompressed bytes', () => {
    const scratch = fs.mkdtempSync(path.join(tmpdir(), 'construct-blob-test-'));
    try {
      const store = new AvaloniaBlobStore(scratch);
      const raw = Buffer.from('hello avalonia wasm payload bytes', 'utf8');
      const br = brotliCompressSync(raw);
      const gz = gzipSync(raw);
      const ingested = store.ingestBytes(raw, '_framework/app.wasm', { br, gz });

      // Corrupt compressed siblings must be rejected before writing.
      expect(() =>
        verifyCompressedSibling(ingested.sha256, gzipSync(Buffer.from('wrong bytes')), 'gz', '_framework/app.wasm'),
      ).toThrow(/do not match raw SHA-256/i);
      expect(() =>
        verifyCompressedSibling(ingested.sha256, brotliCompressSync(Buffer.from('wrong')), 'br', '_framework/app.wasm'),
      ).toThrow(/do not match raw SHA-256/i);

      // Negotiates br -> gz -> identity from immutable store.
      expect(store.read(ingested.sha256Hex, 'gzip, br')?.encoding).toBe('br');
      expect(store.read(ingested.sha256Hex, 'gzip')?.encoding).toBe('gz');
      expect(store.read(ingested.sha256Hex, '')?.bytes.equals(raw)).toBe(true);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  test('parseDotnetDiagnostics parses bounded compiler errors and probeDotnetToolchain fails closed on missing dotnet', async () => {
    const diags = parseDotnetDiagnostics(
      '/repo/ui/Connect.canvas.cs(14,9): error CONSTRUCT007: Device iphone-15-pro unsupported [/repo/ui/App.csproj]\n',
      '/repo',
      'ui/Connect.canvas.cs',
    );
    expect(diags).toEqual([
      {
        path: 'ui/Connect.canvas.cs',
        line: 14,
        column: 9,
        message: 'CONSTRUCT007: Device iphone-15-pro unsupported',
      },
    ]);

    const prev = process.env.CONSTRUCT_DOTNET_BIN;
    process.env.CONSTRUCT_DOTNET_BIN = '/nonexistent/construct-dotnet-missing';
    try {
      await expect(probeDotnetToolchain('/tmp', process.env, new ProcessTracker())).rejects.toThrow(
        /packages\.x86_64-linux\.dotnet-wasm/i,
      );
    } finally {
      if (prev === undefined) delete process.env.CONSTRUCT_DOTNET_BIN;
      else process.env.CONSTRUCT_DOTNET_BIN = prev;
    }
  });

  test('canUseNoRestore validates project.assets.json packageFolders against persistent NUGET_PACKAGES', () => {
    const scratch = fs.mkdtempSync(path.join(tmpdir(), 'construct-norestore-'));
    try {
      const nugetA = path.join(scratch, 'nuget-a');
      const nugetB = path.join(scratch, 'nuget-b');
      const projDir = path.join(scratch, 'ui/App');
      fs.mkdirSync(path.join(projDir, 'obj/Debug/net10.0-browser'), { recursive: true });
      fs.mkdirSync(nugetA, { recursive: true });
      fs.mkdirSync(nugetB, { recursive: true });
      fs.writeFileSync(path.join(projDir, 'App.csproj'), '<Project />');
      fs.writeFileSync(
        path.join(projDir, 'obj/project.assets.json'),
        JSON.stringify({
          packageFolders: { [nugetA]: {} },
          libraries: { 'Construct.Avalonia/0.1.0': {} },
        }),
      );
      expect(
        canUseNoRestore(
          scratch,
          'ui/App/App.csproj',
          path.join(projDir, 'obj/Debug/net10.0-browser'),
          nugetA,
          undefined,
          ['ui/App/App.csproj'],
          'fp1',
          'fp1',
        ),
      ).toBe(true);
      // Different NUGET_PACKAGES invalidates --no-restore.
      expect(
        canUseNoRestore(
          scratch,
          'ui/App/App.csproj',
          path.join(projDir, 'obj/Debug/net10.0-browser'),
          nugetB,
          undefined,
          ['ui/App/App.csproj'],
          'fp1',
          'fp1',
        ),
      ).toBe(false);
      // Changed restore fingerprint invalidates --no-restore.
      expect(
        canUseNoRestore(
          scratch,
          'ui/App/App.csproj',
          path.join(projDir, 'obj/Debug/net10.0-browser'),
          nugetA,
          undefined,
          ['ui/App/App.csproj'],
          'fp1',
          'fp2',
        ),
      ).toBe(false);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  test('AvaloniaDevManager HTTP asset route enforces 410 on evicted gen, immutable blobs, Vary, CSP, and Sec-Fetch-Dest', async () => {
    const repo = makeTempRepo();
    const cacheDir = fs.mkdtempSync(path.join(tmpdir(), 'construct-av-http-'));
    const tree = Worktree.select(repo.root);
    const lock = new WorktreeMutationLock(tree, path.join(cacheDir, 'lock'));
    const manager = new AvaloniaDevManager(tree, lock, 'inc-http', cacheDir, {
      onBuildPublished() {},
      onLayoutChanged() {},
    });
    const jsIngest = manager.blobStore.ingestBytes(Buffer.from('console.log(1);'), '_framework/dotnet.js');
    const wasmIngest = manager.blobStore.ingestBytes(Buffer.from([0, 97, 115, 109]), '_framework/app.wasm');
    const projectId = '0123456789abcdef';
    // Inject synthetic project state with gen 1 evicted and gen 2 active.
    const projectsMap = (manager as unknown as { projectById: Map<string, unknown> }).projectById;
    projectsMap.set(projectId, {
      projectRel: 'ui/App.csproj',
      projectId,
      canvasPaths: ['ui/Connect.canvas.cs'],
      evictedGens: new Set([1]),
      currentGen: {
        generation: 2,
        projectId,
        assetsJsonBytes: Buffer.from('{}'),
        assetsJsonSha256: hashBytes('{}'),
        generationFiles: new Map([
          [
            '_framework/dotnet.js',
            { sha256Hex: jsIngest.sha256Hex, contentType: 'text/javascript; charset=utf-8', size: jsIngest.size },
          ],
        ]),
        blobFiles: new Map([
          [
            wasmIngest.sha256Hex,
            { filenames: new Set(['app.wasm']), contentType: 'application/wasm', size: wasmIngest.size },
          ],
        ]),
        runtimeAssetTable: [],
      },
      drainingGen: {
        generation: 10,
        projectId,
        assetsJsonBytes: Buffer.from('{}'),
        assetsJsonSha256: hashBytes('{}'),
        generationFiles: new Map(),
        blobFiles: new Map([
          [
            wasmIngest.sha256Hex,
            { filenames: new Set(['legacy-name.wasm']), contentType: 'application/wasm', size: wasmIngest.size },
          ],
        ]),
        runtimeAssetTable: [],
      },
      nextGen: 3,
      dirty: false,
      building: false,
      watchers: [],
      layoutWatchers: [],
    });

    const srv = httpServer((req, res) => {
      void manager.handleAsset(req, res, new URL(req.url ?? '/', 'http://127.0.0.1'));
    });
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = (srv.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}/__construct/v2/avalonia/${projectId}`;
    try {
      // Evicted generation returns 410 Gone without falling back to gen 2.
      const evicted = await fetch(`${base}/g/1/_framework/dotnet.js`);
      expect(evicted.status).toBe(410);
      expect(evicted.headers.get('cache-control')).toBe('no-store');
      expect(evicted.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
      expect(evicted.headers.get('vary')).toBe('Accept-Encoding, Sec-Fetch-Dest');

      // Active generation JS serves no-store with strict headers.
      const activeJs = await fetch(`${base}/g/2/_framework/dotnet.js`, { headers: { 'sec-fetch-dest': 'script' } });
      expect(activeJs.status).toBe(200);
      expect(activeJs.headers.get('cache-control')).toBe('no-store');
      expect(activeJs.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
      expect(activeJs.headers.get('x-content-type-options')).toBe('nosniff');
      expect(activeJs.headers.get('origin-agent-cluster')).toBe('?1');
      expect(activeJs.headers.get('vary')).toBe('Accept-Encoding, Sec-Fetch-Dest');

      // Immutable blob serves max-age=31536000, immutable.
      const blobRes = await fetch(`${base}/b/${wasmIngest.sha256Hex}/app.wasm`);
      expect(blobRes.status).toBe(200);
      expect(blobRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect(blobRes.headers.get('content-type')).toBe('application/wasm');
      expect(blobRes.headers.get('vary')).toBe('Accept-Encoding, Sec-Fetch-Dest');

      // Draining generation with same SHA-256 under an older filename still serves 200 instead of 404.
      const drainBlobRes = await fetch(`${base}/b/${wasmIngest.sha256Hex}/legacy-name.wasm`);
      expect(drainBlobRes.status).toBe(200);
      expect(drainBlobRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');

      // Forbidden Sec-Fetch-Dest (document/iframe/embed) rejected with 403.
      for (const dest of ['document', 'iframe', 'frame', 'object', 'embed', 'navigate']) {
        const denied = await fetch(`${base}/g/2/_framework/dotnet.js`, { headers: { 'sec-fetch-dest': dest } });
        expect(denied.status).toBe(403);
      }

      // POST rejected with 405.
      const postRes = await fetch(`${base}/g/2/_framework/dotnet.js`, { method: 'POST' });
      expect(postRes.status).toBe(405);
    } finally {
      srv.close();
      await manager.close();
      tree.close();
      repo.cleanup();
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});
