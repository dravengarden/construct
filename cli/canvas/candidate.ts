// Candidate preflight executes only an owner-private isolated overlay, with
// the same internal Host parent and portable renderer admission as T3b.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { type RuntimeReceipt, verifiedReceiptIdentity } from '../../packages/construct-core/src/canvas-bridge';
import { matchesAssignment, sameIdentity } from '../../packages/construct-core/src/canvas-client';
import { decodeFrameUrl, requestedAssignmentId } from '../../packages/construct-core/src/frame-request';
import { type BootEnvironment, canonicalJson } from '../../packages/construct-core/src/identity';
import type { IndexedMember } from '../../packages/construct-core/src/registry-contract';
import { verificationResultSchema } from '../../packages/construct-core/src/verification-job';
import { chromiumArgs, chromiumPath } from '../../packages/scripts/chromium';
import type { startDevVite } from '../../packages/scripts/dev-vite';
import { admissionFor, InternalCanvasJobs, runCdpVerification } from '../../service/canvas-verifier';
import { CanvasInputError, hashBytes, hashData, safePath } from '../../shared/canvasPaths';
import { formatDirectory, hostDirectory } from './format-root';
import { ancestors, projectRoot } from './project-root';
import { graphScope, packageEdges, type ScopedGraph, ScopedGraphCompiler } from './scoped-graph';
import { resolveCanvas } from './static';
import { Worktree } from './worktree';

export interface CandidateSource {
  graph: ScopedGraph;
  files: ReadonlyMap<string, Uint8Array>;
  member: IndexedMember;
  root: string;
  project: string;
}
function invalid(relative: string, message: string): never {
  throw new CanvasInputError('InvalidCandidate', relative, message);
}
function relocated(graph: ScopedGraph, physical: string) {
  const dest = graph.mappings.find((m) => m.to === physical)?.from ?? physical;
  if (dest.split('/').includes('drafts')) return invalid(physical, 'Unmapped private import cannot be promoted');
  return dest;
}
export function candidateFiles(source: CandidateSource, boot: BootEnvironment) {
  const files = new Map<string, Uint8Array>();
  for (const [relative, bytes] of source.files) {
    if (
      !relative.split('/').includes('drafts') &&
      !relative.endsWith('.canvas.ts') &&
      !relative.endsWith('.canvas.layout.json')
    )
      files.set(safePath(relative), bytes);
  }
  const expected = new Map([...source.graph.nodes.values()].map((node) => [relocated(source.graph, node.path), node]));
  if (expected.size !== source.graph.nodes.size)
    return invalid(source.member.story.module, 'Relocated graph paths overlap');
  for (const [relative, node] of expected) files.set(relative, node.bytes);
  const canvasPath = path.posix.join(source.project, '.construct-candidate.canvas.ts');
  if (files.has(canvasPath)) return invalid(canvasPath, 'Candidate name conflicts with a source input');
  const ref = source.member.story;
  const storyModule = path.posix.relative(source.project, ref.module);
  files.set(
    canvasPath,
    Buffer.from(
      `import {canvas,section,frame} from '@construct/core/canvas';import {${ref.exported} as CandidateStory} from ${JSON.stringify(storyModule.startsWith('../') ? storyModule : `./${storyModule}`)};export default canvas({title:'Candidate',sections:[section('Candidate',[frame('Candidate',CandidateStory,{device:${JSON.stringify(boot.device)},theme:${JSON.stringify(boot.theme)}})])]});\n`,
    ),
  );
  const digest = hashData(
    [...files].map(([p, bytes]) => [p, hashBytes(bytes)]).sort((a, b) => a[0]!.localeCompare(b[0]!)),
  );
  return { files, expected, canvasPath, digest };
}
export async function verifyCandidate(
  source: CandidateSource,
  boot: BootEnvironment,
): Promise<{ receipt: RuntimeReceipt; contentDigest: string }> {
  const overlay = candidateFiles(source, boot);
  const scratch = fs.mkdtempSync(path.join(tmpdir(), 'construct-candidate-'));
  const root = path.join(scratch, 'worktree');
  let tree: Worktree | undefined;
  let vite: Awaited<ReturnType<typeof startDevVite>> | undefined;
  let host: ReturnType<typeof Bun.serve> | undefined;
  let chrome: ReturnType<typeof Bun.spawn> | undefined;
  try {
    fs.mkdirSync(root, { mode: 0o700 });
    for (const [relative, bytes] of overlay.files) {
      const dest = path.join(root, relative);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, bytes);
    }
    // Resolve the same installed package identities, without changing
    // dependencies, running an install, or copying a user's Git metadata.
    for (const directory of ancestors(source.project)) {
      const modules = path.join(source.root, directory, 'node_modules');
      if (!fs.existsSync(modules)) continue;
      fs.mkdirSync(path.join(root, directory), { recursive: true });
      fs.symlinkSync(fs.realpathSync(modules), path.join(root, directory, 'node_modules'));
    }
    execFileSync('git', ['init', '-q', root], { stdio: 'ignore' });
    tree = Worktree.select(root);
    const incarnation = crypto.randomUUID();
    const canvas = resolveCanvas(tree, overlay.canvasPath, incarnation);
    const member = canvas.members[0];
    if (canvas.status !== 'static-only' || !member || member.status !== 'static-only' || member.variant !== null)
      return invalid(source.member.story.module, 'Candidate base AST did not resolve');
    if (Object.keys(member.assignment).some((key) => key !== 'story' && key !== 'playMode'))
      return invalid(source.member.story.module, 'Candidate must mount without input overrides');
    const project = projectRoot(tree, overlay.canvasPath);
    if (project !== source.project)
      return invalid(source.member.story.module, 'Candidate project root differs from the reviewed project root');
    const compiler = new ScopedGraphCompiler(tree, project);
    const graph = compiler.build(canvas, member);
    const types = compiler.checkTypes(canvas, member, graph);
    if (graph.diagnostics.length || types.length)
      return invalid(
        source.member.story.module,
        [...graph.diagnostics, ...types]
          .slice(0, 6)
          .map((d) => `${d.path}:${d.line} ${d.message}`)
          .join('; '),
      );
    if (graph.nodes.size !== overlay.expected.size)
      return invalid(source.member.story.module, 'Relocated graph gained or lost source dependencies');
    for (const [relative, original] of overlay.expected) {
      const candidate = graph.nodes.get(relative);
      if (!candidate || candidate.sha256 !== original.sha256)
        return invalid(relative, 'Candidate does not use the reviewed mapped source bytes');
      const edges = (node: typeof original, sourceGraph: ScopedGraph) =>
        node.edges.map((e) => [e.module, e.kind, e.query, e.target ? relocated(sourceGraph, e.target) : null]);
      if (canonicalJson(edges(original, source.graph)) !== canonicalJson(edges(candidate, graph)))
        return invalid(relative, 'Relocated imports no longer address the reviewed effective modules');
    }
    const scope = graphScope(member.graphId, 1);
    member.graphDigest = graph.digest;
    const hostDir = hostDirectory();
    let jobs: InternalCanvasJobs;
    host = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname.startsWith('/__construct/internal/v2/job/')) return jobs.serve(url);
        if (req.method === 'GET' && !url.search && /^\/assets\/[A-Za-z0-9_.-]+\.(?:js|css)$/.test(url.pathname)) {
          const file = Bun.file(path.join(hostDir, url.pathname));
          return new Response(file, {
            headers: {
              'content-type': url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css',
              'x-content-type-options': 'nosniff',
            },
          });
        }
        return new Response('Not found', { status: 404 });
      },
    });
    const hostOrigin = `http://127.0.0.1:${host.port}`;
    jobs = new InternalCanvasJobs(hostOrigin, hostDir);
    const formatRoot = formatDirectory();
    const sessionId = crypto.randomUUID();
    let admittedUrl: string | undefined;
    const plugin = (await import(pathToFileURL(path.join(formatRoot, 'scripts/dev-vite.ts')).href)) as {
      startDevVite: typeof startDevVite;
    };
    vite = await plugin.startDevVite({
      root,
      formatRoot,
      hostOrigin,
      cacheDir: path.join(scratch, 'vite'),
      identity: () => ({ protocol: 2, incarnation }),
      index: () => ({ status: 'candidate-private' }),
      graph: (id) => (id === scope ? { ...graph, scope, revision: 1 } : undefined),
      packages: () => packageEdges([graph]),
      changed: () => undefined,
      layout: async () => new Response('Read-only candidate', { status: 403 }),
      async frame(url) {
        const request = await decodeFrameUrl(url);
        if (
          !request ||
          !admittedUrl ||
          url.pathname !== new URL(admittedUrl).pathname ||
          url.search !== new URL(admittedUrl).search ||
          request.address.assignmentId !== (await requestedAssignmentId(member.id, member.assignment))
        )
          return;
        return {
          config: {
            boot: request.boot,
            identity: request.identity,
            memberId: member.id,
            storyId: member.assignment.story,
            story: member.story,
            assignmentId: request.address.assignmentId,
            hostOrigin,
          },
          storyPath: graph.storyPath,
          previewPath: graph.previewPath,
          scope,
          glob: { canvasPath: canvas.path, patterns: [], keys: [] },
        };
      },
    });
    const admission = await admissionFor(
      { id: canvas.id, status: 'live', origin: vite.origin, sessionId },
      member,
      boot,
    );
    admittedUrl = admission.url;
    const job = jobs.issue(admission);
    const profile = path.join(scratch, 'browser');
    fs.mkdirSync(profile, { mode: 0o700 });
    chrome = Bun.spawn(
      [
        chromiumPath(),
        '--headless',
        '--remote-debugging-port=0',
        '--remote-debugging-address=127.0.0.1',
        `--user-data-dir=${profile}`,
        ...chromiumArgs,
        'about:blank',
      ],
      { stdout: 'ignore', stderr: 'ignore' },
    );
    const portPath = path.join(profile, 'DevToolsActivePort');
    const deadline = performance.now() + 10000;
    while (!fs.existsSync(portPath)) {
      if (chrome.exitCode !== null || performance.now() > deadline)
        throw new CanvasInputError(
          'CandidateUnavailable',
          source.member.story.module,
          'Private Chromium unavailable',
          true,
        );
      await Bun.sleep(20);
    }
    const port = Number(fs.readFileSync(portPath, 'utf8').split('\n')[0]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid private Chromium port');
    const result = verificationResultSchema.parse(await runCdpVerification(`http://127.0.0.1:${port}`, job));
    if (result.status !== 'pass')
      throw new CanvasInputError(
        'CandidateUnavailable',
        source.member.story.module,
        `${result.error.tag}: ${result.error.message}`,
        true,
      );
    const receipt = await verifiedReceiptIdentity(result.receipt);
    if (
      !receipt ||
      !jobs.consumed(job.config.jobId) ||
      result.jobId !== job.config.jobId ||
      receipt.documentId !== job.config.documentId ||
      !sameIdentity(receipt.identity, admission.identity) ||
      receipt.assignment.variant !== null ||
      canonicalJson(receipt.boot) !== canonicalJson(boot) ||
      canonicalJson(receipt.assignment.story) !== canonicalJson(source.member.story) ||
      !matchesAssignment({ ...receipt.assignment, story: member.assignment.story }, member.assignment)
    )
      throw new CanvasInputError(
        'CandidateUnavailable',
        source.member.story.module,
        'Candidate receipt does not match unoverridden base admission',
        true,
      );
    return { receipt, contentDigest: overlay.digest };
  } finally {
    try {
      if (chrome) {
        chrome.kill();
        await chrome.exited;
      }
      if (vite) await vite.close();
    } finally {
      host?.stop(true);
      tree?.close();
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }
}
