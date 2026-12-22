// Owner-side Avalonia WebAssembly project resolution, MSBuild-evaluated
// containment, serialized incremental build, immutable SHA-256 blob store,
// split /g/<gen> and /b/<sha256> serving, and independent layout watching.
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import {
  type AvaloniaAssetEntry,
  type AvaloniaGenerationAssets,
  avaloniaProjectManifestSchema,
  isAvaloniaBootValid,
} from '../../packages/construct-core/src/avalonia';
import { type BootEnvironment, canonicalJson } from '../../packages/construct-core/src/identity';
import { INDEX_BYTES, type LayoutRead, utf8Bytes } from '../../packages/construct-core/src/layout-contract';
import type {
  AvaloniaCanvasSource,
  AvaloniaIndexedMember,
  FrameIdentity,
  SourceText,
} from '../../packages/construct-core/src/registry-contract';
import {
  assertNoCanvasBasenameCollision,
  CanvasInputError,
  canvasId,
  excludedComponent,
  hashBytes,
  hashData,
  isAvaloniaCanvasPath,
  layoutPath,
  opaqueId,
  safePath,
} from '../../shared/canvasPaths';
import { diagnostic, projectAvaloniaCanvas } from '../../shared/canvasSource';
import { avaloniaBootstrapPath, avaloniaNugetDirectory } from './format-root';
import type { WorktreeMutationLock } from './lock';
import { readLayout } from './static';
import { sourceText, type Worktree } from './worktree';

const FORBIDDEN_ASSET_DESTINATIONS = new Set(['document', 'iframe', 'frame', 'object', 'embed', 'navigate']);

const ALLOWED_ASSET_MIME: Record<string, { contentType: string; delivery: 'generation' | 'blob' }> = {
  '.js': { contentType: 'text/javascript; charset=utf-8', delivery: 'generation' },
  '.mjs': { contentType: 'text/javascript; charset=utf-8', delivery: 'generation' },
  '.json': { contentType: 'application/json; charset=utf-8', delivery: 'generation' },
  '.css': { contentType: 'text/css; charset=utf-8', delivery: 'generation' },
  '.wasm': { contentType: 'application/wasm', delivery: 'blob' },
  '.dat': { contentType: 'application/octet-stream', delivery: 'blob' },
  '.icu': { contentType: 'application/octet-stream', delivery: 'blob' },
  '.pdb': { contentType: 'application/octet-stream', delivery: 'blob' },
  '.symbols': { contentType: 'application/octet-stream', delivery: 'blob' },
  '.otf': { contentType: 'font/otf', delivery: 'blob' },
  '.ttf': { contentType: 'font/ttf', delivery: 'blob' },
  '.woff2': { contentType: 'font/woff2', delivery: 'blob' },
  '.png': { contentType: 'image/png', delivery: 'blob' },
  '.svg': { contentType: 'image/svg+xml', delivery: 'blob' },
  '.webp': { contentType: 'image/webp', delivery: 'blob' },
};

const RESTORE_INPUT_RE =
  /(?:^|\/)(?:[^/]+\.csproj|Directory\.Build\.props|Directory\.Build\.targets|Directory\.Packages\.props|NuGet\.Config|global\.json|packages\.lock\.json)$/i;

export interface AvaloniaDiagnostic {
  path: string;
  message: string;
  line?: number;
  column?: number;
}

export interface DotnetToolchain {
  dotnetBin: string;
  sdkVersion: string;
  dotnetRoot: string;
}

export interface EvaluatedAvaloniaProject {
  project: string;
  projectId: string;
  targetFramework: string;
  outputDir: string;
  intermediateDir: string;
  watchFiles: string[];
  watchDirs: string[];
  restoreFiles: string[];
}

export interface PublishedGeneration {
  generation: number;
  projectId: string;
  assetsJsonBytes: Buffer;
  assetsJsonSha256: string;
  generationFiles: Map<string, { sha256Hex: string; contentType: string; size: number }>;
  blobFiles: Map<string, { filenames: Set<string>; contentType: string; size: number }>;
  runtimeAssetTable: [string, string][];
}

export interface AvaloniaProjectBuild {
  project: string;
  projectId: string;
  status: 'ok' | 'invalid';
  canvases: AvaloniaCanvasSource[];
  diagnostics: AvaloniaDiagnostic[];
  generation?: PublishedGeneration;
  inputSnapshot: Map<string, string>;
  discoveredCanvases: string[];
  watchFiles: string[];
  watchDirs: string[];
  restoreFingerprint: string;
  inputFingerprint: string;
}

export function resolveNugetPackagesDir(): string {
  const configured = process.env.NUGET_PACKAGES?.trim();
  const base =
    configured || path.join(process.env.XDG_CACHE_HOME?.trim() || path.join(homedir(), '.cache'), 'construct', 'nuget');
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  return fs.realpathSync(base);
}

export function avaloniaProjectId(tree: Worktree, projectRel: string): string {
  return opaqueId('project', [tree.ownerUid, tree.root, safePath(projectRel)]).slice(8, 24);
}

export function resolveAvaloniaProject(tree: Worktree, canvasRel: string): string {
  safePath(canvasRel);
  if (!isAvaloniaCanvasPath(canvasRel)) throw new CanvasInputError('InvalidCanvas', canvasRel, 'Expected *.canvas.cs');
  let dir = path.posix.dirname(canvasRel);
  for (;;) {
    const normalized = dir === '.' ? '' : dir;
    const entries = tree.list(normalized);
    const projects = entries
      .filter((e) => e.isFile() && !e.isSymbolicLink() && e.name.endsWith('.csproj'))
      .map((e) => (normalized ? `${normalized}/${e.name}` : e.name))
      .sort();
    if (projects.length === 1) return safePath(projects[0]!);
    if (projects.length > 1)
      throw new CanvasInputError(
        'AmbiguousProject',
        canvasRel,
        `Multiple *.csproj files in '${normalized || '.'}': ${projects.join(', ')}`,
      );
    if (!normalized) break;
    dir = path.posix.dirname(normalized);
  }
  throw new CanvasInputError('MissingProject', canvasRel, 'No ancestor *.csproj found inside canonical worktree');
}

function isWithinDirectory(root: string, target: string): boolean {
  const cleanRoot = root.endsWith(path.sep) ? root.slice(0, -1) : root;
  return target === cleanRoot || target.startsWith(`${cleanRoot}${path.sep}`);
}

function assertNoSymlinkRelative(root: string, absPath: string, diagnosticPath: string): string {
  const resolved = path.resolve(absPath);
  if (!isWithinDirectory(root, resolved))
    throw new CanvasInputError('UnsafePath', diagnosticPath, `Path escapes canonical worktree: ${resolved}`);
  const rel = path.relative(root, resolved);
  if (!rel) return '';
  const parts = rel.split(path.sep);
  let cursor = root;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    try {
      const stat = fs.lstatSync(cursor);
      if (stat.isSymbolicLink())
        throw new CanvasInputError(
          'UnsafePath',
          diagnosticPath,
          `Symlink forbidden inside Avalonia project closure: ${part}`,
        );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') break;
      throw error;
    }
  }
  return parts.join('/');
}

function isTrustedExternalPath(absPath: string, trustedRoots: readonly string[]): boolean {
  const resolved = path.resolve(absPath);
  if (resolved.startsWith('/nix/store/')) return true;
  for (const root of trustedRoots) {
    if (root && isWithinDirectory(root, resolved)) return true;
  }
  return false;
}

export function verifyCompressedSibling(
  rawSha256: string,
  compressedBytes: Buffer,
  encoding: 'br' | 'gz',
  relPath: string,
) {
  let decompressed: Buffer;
  try {
    decompressed = encoding === 'br' ? brotliDecompressSync(compressedBytes) : gunzipSync(compressedBytes);
  } catch (error) {
    throw new CanvasInputError(
      'CorruptCompressedAsset',
      relPath,
      `Failed to decompress .${encoding} asset: ${error instanceof Error ? error.message : String(error)}`,
      true,
    );
  }
  if (hashBytes(decompressed) !== rawSha256)
    throw new CanvasInputError(
      'CorruptCompressedAsset',
      relPath,
      `Decompressed .${encoding} asset bytes do not match raw SHA-256`,
      true,
    );
}

export class AvaloniaBlobStore {
  readonly dir: string;
  constructor(cacheDir: string) {
    this.dir = path.join(cacheDir, 'avalonia', 'blobs');
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }
  private writeAtomic(name: string, bytes: Uint8Array) {
    const dest = path.join(this.dir, name);
    if (fs.existsSync(dest)) return;
    const tmp = path.join(this.dir, `.${name}.${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(tmp, bytes, { mode: 0o600 });
      fs.renameSync(tmp, dest);
    } finally {
      if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
    }
  }
  ingestBytes(
    bytes: Buffer,
    relPath: string,
    siblings?: { br?: Buffer; gz?: Buffer },
  ): { sha256: string; sha256Hex: string; integrity: string; size: number } {
    const digest = createHash('sha256').update(bytes).digest();
    const sha256Hex = digest.toString('hex');
    const sha256 = `sha256:${sha256Hex}`;
    const integrity = `sha256-${digest.toString('base64')}`;
    this.writeAtomic(sha256Hex, bytes);
    if (siblings?.br) {
      verifyCompressedSibling(sha256, siblings.br, 'br', relPath);
      this.writeAtomic(`${sha256Hex}.br`, siblings.br);
    }
    if (siblings?.gz) {
      verifyCompressedSibling(sha256, siblings.gz, 'gz', relPath);
      this.writeAtomic(`${sha256Hex}.gz`, siblings.gz);
    }
    return { sha256, sha256Hex, integrity, size: bytes.byteLength };
  }
  read(sha256Hex: string, acceptEncoding: string): { bytes: Buffer; encoding?: 'br' | 'gz' } | undefined {
    if (!/^[a-f0-9]{64}$/.test(sha256Hex)) return;
    if (acceptEncoding.includes('br')) {
      const brPath = path.join(this.dir, `${sha256Hex}.br`);
      if (fs.existsSync(brPath)) return { bytes: fs.readFileSync(brPath), encoding: 'br' };
    }
    if (acceptEncoding.includes('gzip')) {
      const gzPath = path.join(this.dir, `${sha256Hex}.gz`);
      if (fs.existsSync(gzPath)) return { bytes: fs.readFileSync(gzPath), encoding: 'gz' };
    }
    const rawPath = path.join(this.dir, sha256Hex);
    if (fs.existsSync(rawPath)) return { bytes: fs.readFileSync(rawPath) };
    return;
  }
  prune(retainedHexes: ReadonlySet<string>) {
    if (!fs.existsSync(this.dir)) return;
    for (const entry of fs.readdirSync(this.dir)) {
      if (entry.startsWith('.')) continue;
      const base = entry.replace(/\.(br|gz)$/, '');
      if (!retainedHexes.has(base)) fs.rmSync(path.join(this.dir, entry), { force: true });
    }
  }
}

export class ProcessTracker {
  private readonly children = new Set<ChildProcess>();
  run(
    command: string,
    args: string[],
    options: { cwd: string; env: NodeJS.ProcessEnv; signal?: AbortSignal; timeoutMs?: number },
  ): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      if (options.signal?.aborted) {
        reject(new CanvasInputError('Cancelled', options.cwd, 'Avalonia command cancelled', true));
        return;
      }
      const child = spawn(command, args, {
        cwd: options.cwd,
        env: options.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.children.add(child);
      let stdout = '';
      let stderr = '';
      const maxOutput = 4 * 1024 * 1024;
      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < maxOutput) stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < maxOutput) stderr += chunk.toString('utf8');
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      let abortReason: 'signal' | 'timeout' | undefined;
      const killChild = (reason: 'signal' | 'timeout') => {
        if (!abortReason) abortReason = reason;
        try {
          child.kill('SIGTERM');
        } catch {
          // Process already exited.
        }
        setTimeout(() => {
          try {
            if (child.exitCode === null) child.kill('SIGKILL');
          } catch {
            // Process already exited.
          }
        }, 2000).unref();
      };
      const onSignalAbort = () => killChild('signal');
      if (options.timeoutMs) {
        timer = setTimeout(() => killChild('timeout'), options.timeoutMs);
        timer.unref();
      }
      options.signal?.addEventListener('abort', onSignalAbort, { once: true });
      child.on('error', (error) => {
        this.children.delete(child);
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener('abort', onSignalAbort);
        reject(error);
      });
      child.on('close', (code) => {
        this.children.delete(child);
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener('abort', onSignalAbort);
        if (abortReason === 'timeout')
          reject(new CanvasInputError('BuildTimeout', options.cwd, 'Avalonia command timed out', true));
        else if (abortReason === 'signal')
          reject(new CanvasInputError('Cancelled', options.cwd, 'Avalonia command interrupted', true));
        else resolve({ exitCode: code ?? 1, stdout, stderr });
      });
    });
  }
  async killAll() {
    const active = [...this.children];
    await Promise.allSettled(
      active.map(
        (child) =>
          new Promise<void>((resolve) => {
            if (child.exitCode !== null) {
              resolve();
              return;
            }
            const done = () => resolve();
            child.once('close', done);
            try {
              child.kill('SIGTERM');
            } catch {
              resolve();
              return;
            }
            setTimeout(() => {
              try {
                if (child.exitCode === null) child.kill('SIGKILL');
              } catch {
                // Ignore.
              }
              resolve();
            }, 2500).unref();
          }),
      ),
    );
  }
}

export function buildDotnetEnv(cacheDir: string, nugetPackagesDir: string): NodeJS.ProcessEnv {
  const cliHome = path.join(cacheDir, 'dotnet-cli-home');
  const tmp = path.join(cacheDir, 'dotnet-tmp');
  fs.mkdirSync(cliHome, { recursive: true, mode: 0o700 });
  fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
  return {
    ...process.env,
    NUGET_PACKAGES: nugetPackagesDir,
    DOTNET_CLI_HOME: cliHome,
    TMPDIR: tmp,
    DOTNET_SKIP_WORKLOAD_INTEGRITY_CHECK: '1',
    DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    AVALONIA_TELEMETRY_OPTOUT: '1',
    DOTNET_NOLOGO: '1',
  };
}

export async function shutdownDotnetBuildServers(
  dotnetBin: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  tracker = new ProcessTracker(),
) {
  try {
    await tracker.run(dotnetBin, ['build-server', 'shutdown'], { cwd, env, timeoutMs: 10_000 });
  } catch {
    // Best-effort build-server cleanup.
  }
}

export async function probeDotnetToolchain(
  projectDir: string,
  env: NodeJS.ProcessEnv,
  tracker: ProcessTracker,
  signal?: AbortSignal,
): Promise<DotnetToolchain> {
  const dotnetBin = process.env.CONSTRUCT_DOTNET_BIN?.trim() || 'dotnet';
  let info: { exitCode: number; stdout: string; stderr: string };
  try {
    info = await tracker.run(dotnetBin, ['--info'], { cwd: projectDir, env, signal, timeoutMs: 20_000 });
  } catch (error) {
    if (error instanceof CanvasInputError && error.code === 'Cancelled') throw error;
    throw new CanvasInputError(
      'ToolchainUnavailable',
      projectDir,
      `Pinned .NET 10 SDK with wasm-tools is required (provide packages.x86_64-linux.dotnet-wasm or devShells.x86_64-linux.avalonia via PATH or CONSTRUCT_DOTNET_BIN). Failed to run '${dotnetBin}': ${error instanceof Error ? error.message : String(error)}`,
      true,
    );
  }
  if (info.exitCode !== 0)
    throw new CanvasInputError(
      'ToolchainUnavailable',
      projectDir,
      `dotnet --info failed in project directory (respecting global.json): ${(info.stderr || info.stdout).trim().slice(0, 512)}`,
      true,
    );
  const versionMatch = /^\s*Version:\s*(10\.\d+\.\d+[^\s]*)/m.exec(info.stdout);
  if (!versionMatch)
    throw new CanvasInputError(
      'ToolchainUnavailable',
      projectDir,
      'Active project SDK is not .NET 10 (packages.x86_64-linux.dotnet-wasm required; check global.json and PATH / CONSTRUCT_DOTNET_BIN)',
      true,
    );
  const basePathMatch = /^\s*Base Path:\s*(.+)$/m.exec(info.stdout);
  let dotnetRoot = '';
  if (basePathMatch) {
    const basePath = basePathMatch[1]!.trim();
    dotnetRoot = path.resolve(basePath, '..', '..');
  } else if (process.env.DOTNET_ROOT) {
    dotnetRoot = path.resolve(process.env.DOTNET_ROOT);
  }
  const workloads = await tracker.run(dotnetBin, ['workload', 'list'], {
    cwd: projectDir,
    env,
    signal,
    timeoutMs: 20_000,
  });
  if (workloads.exitCode !== 0 || !/\bwasm-tools\b/.test(workloads.stdout))
    throw new CanvasInputError(
      'ToolchainUnavailable',
      projectDir,
      `Required 'wasm-tools' workload is missing on active .NET ${versionMatch[1]} SDK (provide packages.x86_64-linux.dotnet-wasm or devShells.x86_64-linux.avalonia; Construct never downloads workloads into TMPDIR)`,
      true,
    );
  return { dotnetBin, sdkVersion: versionMatch[1]!, dotnetRoot };
}

interface MsbuildEvalJson {
  Properties?: Record<string, string>;
  Items?: Record<string, Array<{ Identity?: string; FullPath?: string }>>;
}

export async function evaluateAvaloniaProject(
  tree: Worktree,
  projectRel: string,
  toolchain: DotnetToolchain,
  env: NodeJS.ProcessEnv,
  trustedRoots: readonly string[],
  tracker: ProcessTracker,
  signal?: AbortSignal,
): Promise<EvaluatedAvaloniaProject> {
  const watchFiles = new Set<string>();
  const watchDirs = new Set<string>();
  const restoreFiles = new Set<string>();
  const visitedProjects = new Set<string>();
  let rootOutputDir = '';
  let rootIntermediateDir = '';
  let rootTargetFramework = '';

  const inspectProject = async (currentRel: string, isRoot: boolean, depth: number) => {
    if (depth > 8) throw new CanvasInputError('OverLimit', currentRel, 'ProjectReference depth exceeds limit');
    if (visitedProjects.has(currentRel)) return;
    visitedProjects.add(currentRel);
    safePath(currentRel);
    const projectAbs = path.join(tree.root, currentRel);
    assertNoSymlinkRelative(tree.root, projectAbs, currentRel);
    const projectDir = path.dirname(projectAbs);

    const evalRes = await tracker.run(
      toolchain.dotnetBin,
      [
        'msbuild',
        projectAbs,
        '-nologo',
        '-p:Configuration=Debug',
        `-p:ConstructWorktreeRoot=${tree.root}`,
        `-p:ConstructProjectRelativePath=${currentRel}`,
        '-getProperty:TargetFramework,OutputPath,IntermediateOutputPath,BaseIntermediateOutputPath,MSBuildAllProjects,DirectoryBuildPropsPath,DirectoryBuildTargetsPath,DirectoryPackagesPropsPath',
        '-getItem:Compile,AvaloniaResource,AvaloniaXaml,EmbeddedResource,AdditionalFiles,ProjectReference,Content,None',
      ],
      { cwd: projectDir, env, signal, timeoutMs: 45_000 },
    );
    if (evalRes.exitCode !== 0)
      throw new CanvasInputError(
        'ProjectEvalFailed',
        currentRel,
        `MSBuild evaluation failed: ${(evalRes.stderr || evalRes.stdout).trim().slice(0, 1024)}`,
      );
    let parsed: MsbuildEvalJson;
    try {
      const jsonStart = evalRes.stdout.indexOf('{');
      parsed = JSON.parse(jsonStart >= 0 ? evalRes.stdout.slice(jsonStart) : evalRes.stdout) as MsbuildEvalJson;
    } catch {
      throw new CanvasInputError('ProjectEvalFailed', currentRel, 'Invalid MSBuild JSON evaluation response');
    }
    const props = parsed.Properties ?? {};
    const items = parsed.Items ?? {};

    const tfm = (props.TargetFramework ?? '').trim();
    if (isRoot) {
      if (!/^net10\.0-browser(?:[0-9.]*)?$/i.test(tfm))
        throw new CanvasInputError(
          'InvalidTargetFramework',
          currentRel,
          `Avalonia Canvas project must target net10.0-browser (got '${tfm || '(empty)'}')`,
        );
      rootTargetFramework = tfm;
    }

    const resolveProjPath = (raw: string) => {
      const normalized = raw.replaceAll('\\', '/');
      return path.isAbsolute(normalized) ? path.resolve(normalized) : path.resolve(projectDir, normalized);
    };

    for (const outProp of ['OutputPath', 'IntermediateOutputPath', 'BaseIntermediateOutputPath'] as const) {
      const val = (props[outProp] ?? '').trim();
      if (!val) continue;
      const abs = resolveProjPath(val);
      assertNoSymlinkRelative(tree.root, abs, currentRel);
      if (isRoot && outProp === 'OutputPath') rootOutputDir = abs;
      if (isRoot && outProp === 'IntermediateOutputPath') rootIntermediateDir = abs;
    }

    const checkImportPath = (rawPath: string) => {
      const trimmed = rawPath.trim();
      if (!trimmed) return;
      const abs = resolveProjPath(trimmed);
      if (isTrustedExternalPath(abs, trustedRoots)) return;
      const rel = assertNoSymlinkRelative(tree.root, abs, currentRel);
      if (rel && !isExcludedWatchPath(rel)) {
        watchFiles.add(rel);
        watchDirs.add(path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel));
        if (RESTORE_INPUT_RE.test(rel)) restoreFiles.add(rel);
      }
    };

    for (const entry of (props.MSBuildAllProjects ?? '').split(';')) checkImportPath(entry);
    for (const dirProp of [
      'DirectoryBuildPropsPath',
      'DirectoryBuildTargetsPath',
      'DirectoryPackagesPropsPath',
    ] as const) {
      const val = (props[dirProp] ?? '').trim();
      if (val) checkImportPath(val);
    }

    // Also verify no ancestor Directory.Build.{props,targets} or Directory.Packages.props outside worktree were silently resolved.
    const projectRelDir = path.posix.dirname(currentRel);
    watchFiles.add(currentRel);
    restoreFiles.add(currentRel);
    watchDirs.add(projectRelDir === '.' ? '' : projectRelDir);

    // Track global.json and NuGet.Config inside worktree ancestors.
    let ancestor = projectRelDir === '.' ? '' : projectRelDir;
    for (;;) {
      for (const cfg of ['global.json', 'NuGet.Config', 'nuget.config', 'packages.lock.json']) {
        const candidate = ancestor ? `${ancestor}/${cfg}` : cfg;
        const abs = path.join(tree.root, candidate);
        if (fs.existsSync(abs)) {
          assertNoSymlinkRelative(tree.root, abs, candidate);
          watchFiles.add(candidate);
          restoreFiles.add(candidate);
        }
      }
      if (!ancestor) break;
      const next = path.posix.dirname(ancestor);
      ancestor = next === '.' ? '' : next;
    }

    const childProjects: string[] = [];
    for (const group of [
      'Compile',
      'AvaloniaResource',
      'AvaloniaXaml',
      'EmbeddedResource',
      'AdditionalFiles',
      'ProjectReference',
      'Content',
      'None',
    ]) {
      for (const item of items[group] ?? []) {
        const raw = item.FullPath || item.Identity;
        if (!raw) continue;
        const abs = resolveProjPath(raw);
        if (isTrustedExternalPath(abs, trustedRoots)) continue;
        const rel = assertNoSymlinkRelative(tree.root, abs, currentRel);
        if (group === 'ProjectReference') {
          if (rel.endsWith('.csproj')) childProjects.push(rel);
          continue;
        }
        if (rel && !isExcludedWatchPath(rel)) {
          watchFiles.add(rel);
          const dir = path.posix.dirname(rel);
          watchDirs.add(dir === '.' ? '' : dir);
          if (RESTORE_INPUT_RE.test(rel)) restoreFiles.add(rel);
        }
      }
    }

    for (const childRel of childProjects.sort()) {
      await inspectProject(childRel, false, depth + 1);
    }
  };

  await inspectProject(projectRel, true, 0);
  if (!rootOutputDir || !rootIntermediateDir)
    throw new CanvasInputError(
      'ProjectEvalFailed',
      projectRel,
      'MSBuild evaluation omitted OutputPath or IntermediateOutputPath',
    );

  return {
    project: projectRel,
    projectId: avaloniaProjectId(tree, projectRel),
    targetFramework: rootTargetFramework,
    outputDir: rootOutputDir,
    intermediateDir: rootIntermediateDir,
    watchFiles: [...watchFiles].sort(),
    watchDirs: [...watchDirs].sort(),
    restoreFiles: [...restoreFiles].sort(),
  };
}

function isExcludedWatchPath(relative: string): boolean {
  if (relative.endsWith('.canvas.layout.json')) return true;
  const parts = relative.split('/');
  return parts.some((p) => excludedComponent(p) || p === 'bin' || p === 'obj' || p === 'drafts');
}

function hashFileList(
  treeRoot: string,
  files: readonly string[],
): { fingerprint: string; hashes: Map<string, string> } {
  const hashes = new Map<string, string>();
  for (const rel of files) {
    const abs = path.join(treeRoot, rel);
    try {
      const stat = fs.lstatSync(abs);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        hashes.set(rel, 'missing');
        continue;
      }
      hashes.set(rel, hashBytes(fs.readFileSync(abs)));
    } catch {
      hashes.set(rel, 'missing');
    }
  }
  return {
    fingerprint: hashData([...hashes.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
    hashes,
  };
}

export function canUseNoRestore(
  treeRoot: string,
  projectRel: string,
  intermediateDir: string,
  nugetPackagesDir: string,
  constructNugetDir: string | undefined,
  restoreFiles: readonly string[],
  previousRestoreFingerprint?: string,
  currentRestoreFingerprint?: string,
): boolean {
  if (previousRestoreFingerprint !== undefined && currentRestoreFingerprint !== undefined) {
    if (previousRestoreFingerprint !== currentRestoreFingerprint) return false;
  }
  const assetsFile = path.join(path.dirname(path.join(treeRoot, projectRel)), 'obj', 'project.assets.json');
  const altAssets = path.join(intermediateDir, '..', '..', 'project.assets.json');
  const candidate = fs.existsSync(assetsFile) ? assetsFile : fs.existsSync(altAssets) ? altAssets : undefined;
  if (!candidate) return false;
  try {
    const stat = fs.lstatSync(candidate);
    if (stat.isSymbolicLink() || !stat.isFile()) return false;
    // If we have no prior in-memory fingerprint (cold restart), ensure no restore input is newer than project.assets.json.
    if (previousRestoreFingerprint === undefined) {
      for (const rel of restoreFiles) {
        const abs = path.join(treeRoot, rel);
        if (!fs.existsSync(abs)) return false;
        if (fs.lstatSync(abs).mtimeMs > stat.mtimeMs) return false;
      }
    }
    const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as {
      packageFolders?: Record<string, unknown>;
      project?: { restore?: { sources?: Record<string, unknown> } };
      libraries?: Record<string, unknown>;
    };
    const folders = Object.keys(parsed.packageFolders ?? {}).map((f) => path.resolve(f));
    const canonicalNuget = path.resolve(nugetPackagesDir);
    if (!folders.some((f) => f === canonicalNuget)) return false;
    if (constructNugetDir) {
      const canonicalConstruct = path.resolve(constructNugetDir);
      const sources = Object.keys(parsed.project?.restore?.sources ?? {}).map((s) =>
        s.startsWith('/') ? path.resolve(s) : s,
      );
      const hasConstructLib = Object.keys(parsed.libraries ?? {}).some((k) =>
        k.toLowerCase().startsWith('construct.avalonia/'),
      );
      if (!hasConstructLib && !sources.includes(canonicalConstruct)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function parseDotnetDiagnostics(output: string, treeRoot: string, fallbackPath: string): AvaloniaDiagnostic[] {
  const results: AvaloniaDiagnostic[] = [];
  const seen = new Set<string>();
  const lineRe = /^\s*(.+?)\((\d+),(\d+)\):\s+error\s+([A-Za-z0-9_]+):\s*(.+?)(?:\s+\[[^\]]+\])?\s*$/;
  const genericRe = /^\s*(?:MSBUILD|CSC|error)\s*:\s*error\s+([A-Za-z0-9_]+):\s*(.+)$/i;
  for (const rawLine of output.split(/\r?\n/)) {
    if (results.length >= 64) break;
    const m = lineRe.exec(rawLine);
    if (m) {
      let rel = fallbackPath;
      const rawPath = m[1]!.trim();
      if (path.isAbsolute(rawPath) && isWithinDirectory(treeRoot, rawPath)) {
        const candidate = path.relative(treeRoot, rawPath).split(path.sep).join('/');
        try {
          rel = safePath(candidate);
        } catch {
          rel = fallbackPath;
        }
      }
      const line = Number(m[2]);
      const column = Number(m[3]);
      const message = `${m[4]}: ${m[5]!.trim()}`.slice(0, 4096);
      const dedupeKey = `${rel}:${line}:${column}:${message}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        results.push({ path: rel, line, column, message });
      }
      continue;
    }
    const g = genericRe.exec(rawLine);
    if (g) {
      const message = `${g[1]}: ${g[2]!.trim()}`.slice(0, 4096);
      if (!seen.has(message)) {
        seen.add(message);
        results.push({ path: fallbackPath, message });
      }
    }
  }
  if (!results.length) {
    const trimmed = output.trim();
    results.push({
      path: fallbackPath,
      message: (trimmed.slice(-2048) || 'dotnet build failed').slice(0, 4096),
    });
  }
  return results;
}

interface StaticWebAssetsBuildJson {
  Assets?: Array<{
    Identity?: string;
    RelativePath?: string;
    BasePath?: string;
    RelatedAsset?: string;
    Fingerprint?: string;
    AssetTraitName?: string;
    AssetTraitValue?: string;
  }>;
  Endpoints?: Array<{
    Route?: string;
    AssetFile?: string;
    ResponseHeaders?: Array<{ Name?: string; Value?: string }>;
  }>;
}

function collectRuntimeAssets(
  evaluated: EvaluatedAvaloniaProject,
  treeRoot: string,
  trustedRoots: readonly string[],
  blobStore: AvaloniaBlobStore,
  bootstrapAbsPath: string,
  generationNumber: number,
): PublishedGeneration {
  const candidates = new Map<
    string,
    { rawFile: string; brFile?: string; gzFile?: string; contentType: string; delivery: 'generation' | 'blob' }
  >();

  const validateSourceFile = (absPath: string, relRoute: string) => {
    const resolved = path.resolve(absPath);
    if (isWithinDirectory(treeRoot, resolved)) {
      // Component-wise symlink refusal on every parent segment inside the worktree.
      assertNoSymlinkRelative(treeRoot, resolved, relRoute);
      const stat = fs.lstatSync(resolved);
      if (stat.isSymbolicLink() || !stat.isFile())
        throw new CanvasInputError('UnsafePath', relRoute, `Asset must be a regular non-symlink file: ${relRoute}`);
      return resolved;
    }
    if (isTrustedExternalPath(resolved, trustedRoots)) {
      const real = fs.realpathSync(resolved);
      if (!isTrustedExternalPath(real, trustedRoots))
        throw new CanvasInputError(
          'UnsafePath',
          relRoute,
          `Trusted external asset symlink escapes allowed roots: ${relRoute}`,
        );
      const stat = fs.statSync(real);
      if (!stat.isFile())
        throw new CanvasInputError('UnsafePath', relRoute, `Asset must be a regular file: ${relRoute}`);
      return real;
    }
    throw new CanvasInputError('UnsafePath', relRoute, `Asset escapes allowed roots: ${resolved}`);
  };

  const registerFile = (routePath: string, absPath: string) => {
    const clean = routePath.replace(/^\/+/, '');
    if (!clean || clean.includes('..') || clean.startsWith('_construct/')) return;
    if (clean.endsWith('.br') || clean.endsWith('.gz')) return;
    const ext = path.posix.extname(clean).toLowerCase();
    const spec = ALLOWED_ASSET_MIME[ext];
    if (!spec) return; // Never ingest .html, .map, or unknown MIME types.
    const verified = validateSourceFile(absPath, clean);
    const existing = candidates.get(clean);
    if (!existing) {
      candidates.set(clean, {
        rawFile: verified,
        contentType: spec.contentType,
        delivery: spec.delivery,
      });
    }
  };

  const attachCompressed = (routePath: string, encoding: 'br' | 'gz', absPath: string) => {
    const clean = routePath.replace(/^\/+/, '');
    const entry = candidates.get(clean);
    if (!entry) return;
    const verified = validateSourceFile(absPath, `${clean}.${encoding}`);
    if (encoding === 'br') entry.brFile = verified;
    else entry.gzFile = verified;
  };

  // 1. Read staticwebassets.build.json (covers NuGet assets like _framework/avalonia.js & fingerprinted _framework/*).
  const swaJsonPath = path.join(evaluated.intermediateDir, 'staticwebassets.build.json');
  const swaEndpointsPath = path.join(evaluated.intermediateDir, 'staticwebassets.build.endpoints.json');
  const assetByRel = new Map<string, string>();
  if (fs.existsSync(swaJsonPath)) {
    validateSourceFile(swaJsonPath, 'staticwebassets.build.json');
    const swa = JSON.parse(fs.readFileSync(swaJsonPath, 'utf8')) as StaticWebAssetsBuildJson;
    for (const asset of swa.Assets ?? []) {
      if (!asset.Identity || !asset.RelativePath || !fs.existsSync(asset.Identity)) continue;
      // Materialize fingerprinted route using staticwebassets Fingerprint metadata.
      let rel = asset.RelativePath.replace(/^\/+/, '');
      if (rel.includes('#[')) {
        const fp = asset.Fingerprint ? `.${asset.Fingerprint}` : '';
        rel = rel.replace(/#\[\.\{fingerprint\}\]!?/g, fp);
      }
      assetByRel.set(rel, asset.Identity);
      if (asset.AssetTraitName !== 'Content-Encoding') {
        registerFile(rel, asset.Identity);
      }
    }
    if (fs.existsSync(swaEndpointsPath)) {
      validateSourceFile(swaEndpointsPath, 'staticwebassets.build.endpoints.json');
      const epDoc = JSON.parse(fs.readFileSync(swaEndpointsPath, 'utf8')) as StaticWebAssetsBuildJson;
      for (const ep of epDoc.Endpoints ?? []) {
        if (!ep.Route || !ep.AssetFile) continue;
        const route = ep.Route.replace(/^\/+/, '');
        const assetFile = ep.AssetFile.replace(/^\/+/, '');
        const encodingHeader = ep.ResponseHeaders?.find((h) => h.Name?.toLowerCase() === 'content-encoding')?.Value;
        const physical =
          assetByRel.get(assetFile) ??
          (fs.existsSync(path.join(evaluated.outputDir, 'wwwroot', assetFile))
            ? path.join(evaluated.outputDir, 'wwwroot', assetFile)
            : undefined);
        if (!physical || !fs.existsSync(physical)) continue;
        if (!encodingHeader) {
          registerFile(route, physical);
        }
      }
      for (const ep of epDoc.Endpoints ?? []) {
        if (!ep.Route || !ep.AssetFile) continue;
        const route = ep.Route.replace(/^\/+/, '');
        const assetFile = ep.AssetFile.replace(/^\/+/, '');
        const encodingHeader = ep.ResponseHeaders?.find((h) => h.Name?.toLowerCase() === 'content-encoding')?.Value;
        if (encodingHeader !== 'br' && encodingHeader !== 'gzip') continue;
        const physical =
          assetByRel.get(assetFile) ??
          (fs.existsSync(path.join(evaluated.outputDir, 'wwwroot', assetFile))
            ? path.join(evaluated.outputDir, 'wwwroot', assetFile)
            : undefined);
        if (!physical || !fs.existsSync(physical)) continue;
        attachCompressed(route, encodingHeader === 'br' ? 'br' : 'gz', physical);
      }
    }
  }

  // 2. Also walk $(OutputPath)wwwroot/ for any emitted runtime files and precompressed siblings.
  const wwwrootDir = path.join(evaluated.outputDir, 'wwwroot');
  if (fs.existsSync(wwwrootDir)) {
    assertNoSymlinkRelative(treeRoot, wwwrootDir, 'wwwroot');
    const walkWww = (dir: string, prefix: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const abs = path.join(dir, entry.name);
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isSymbolicLink())
          throw new CanvasInputError('UnsafePath', rel, `Symlink forbidden in Avalonia wwwroot: ${rel}`);
        if (entry.isDirectory()) {
          if (rel === '_construct') continue;
          walkWww(abs, rel);
        } else if (entry.isFile()) {
          registerFile(rel, abs);
        }
      }
    };
    walkWww(wwwrootDir, '');
    // Attach sibling .br/.gz directly in wwwroot if present.
    for (const [rel, entry] of candidates) {
      const brAbs = `${entry.rawFile}.br`;
      if (!entry.brFile && fs.existsSync(brAbs)) attachCompressed(rel, 'br', brAbs);
      const gzAbs = `${entry.rawFile}.gz`;
      if (!entry.gzFile && fs.existsSync(gzAbs)) attachCompressed(rel, 'gz', gzAbs);
    }
  }

  // 3. Ingest all collected assets atomically into the immutable SHA-256 blob store.
  const assets: AvaloniaAssetEntry[] = [];
  const generationFiles = new Map<string, { sha256Hex: string; contentType: string; size: number }>();
  const blobFiles = new Map<string, { filenames: Set<string>; contentType: string; size: number }>();
  const runtimeAssetTable: [string, string][] = [];

  for (const rel of [...candidates.keys()].sort()) {
    const item = candidates.get(rel)!;
    const rawBytes = fs.readFileSync(item.rawFile);
    const brBytes = item.brFile ? fs.readFileSync(item.brFile) : undefined;
    const gzBytes = item.gzFile ? fs.readFileSync(item.gzFile) : undefined;
    const ingested = blobStore.ingestBytes(rawBytes, rel, {
      ...(brBytes ? { br: brBytes } : {}),
      ...(gzBytes ? { gz: gzBytes } : {}),
    });
    assets.push({
      path: rel,
      sha256: ingested.sha256,
      size: ingested.size,
      contentType: item.contentType,
      delivery: item.delivery,
      integrity: ingested.integrity,
    });
    runtimeAssetTable.push([rel, ingested.sha256]);
    if (item.delivery === 'generation') {
      generationFiles.set(rel, { sha256Hex: ingested.sha256Hex, contentType: item.contentType, size: ingested.size });
    } else {
      const existing = blobFiles.get(ingested.sha256Hex);
      if (existing) {
        existing.filenames.add(path.posix.basename(rel));
      } else {
        blobFiles.set(ingested.sha256Hex, {
          filenames: new Set([path.posix.basename(rel)]),
          contentType: item.contentType,
          size: ingested.size,
        });
      }
    }
  }

  // 4. Ingest Construct's own frame-bootstrap.js into this generation.
  const bootstrapBytes = fs.readFileSync(bootstrapAbsPath);
  const bootstrapIngested = blobStore.ingestBytes(bootstrapBytes, 'frame-bootstrap.js');
  generationFiles.set('frame-bootstrap.js', {
    sha256Hex: bootstrapIngested.sha256Hex,
    contentType: 'text/javascript; charset=utf-8',
    size: bootstrapIngested.size,
  });
  runtimeAssetTable.push(['frame-bootstrap.js', bootstrapIngested.sha256]);
  runtimeAssetTable.sort((a, b) => a[0].localeCompare(b[0]));

  const assetsDoc: AvaloniaGenerationAssets = {
    version: 1,
    projectId: evaluated.projectId,
    generation: generationNumber,
    assets,
  };
  const assetsJsonBytes = Buffer.from(canonicalJson(assetsDoc), 'utf8');
  const assetsJsonIngested = blobStore.ingestBytes(assetsJsonBytes, 'assets.json');
  generationFiles.set('assets.json', {
    sha256Hex: assetsJsonIngested.sha256Hex,
    contentType: 'application/json; charset=utf-8',
    size: assetsJsonIngested.size,
  });

  return {
    generation: generationNumber,
    projectId: evaluated.projectId,
    assetsJsonBytes,
    assetsJsonSha256: assetsJsonIngested.sha256,
    generationFiles,
    blobFiles,
    runtimeAssetTable,
  };
}

function readAvaloniaSourceText(tree: Worktree, relative: string): SourceText {
  const snap = tree.read(relative);
  if (!snap) throw new CanvasInputError('Missing', relative, 'Avalonia Canvas source missing');
  const text = sourceText(snap.bytes, relative);
  return { path: relative, sha256: snap.revision, text };
}

function invalidAvaloniaCanvas(
  tree: Worktree,
  relative: string,
  project: string,
  source: SourceText | null,
  layout: LayoutRead,
  diagnostics: AvaloniaDiagnostic[],
): AvaloniaCanvasSource {
  const bounded = diagnostics.slice(0, 64);
  return {
    renderer: 'avalonia-wasm',
    overviewMode: 'thumbnail',
    id: canvasId(tree, relative),
    path: relative,
    project,
    title: path.posix.basename(relative),
    source,
    avaloniaManifest: null,
    semanticRevision: hashData(['avalonia-wasm', relative, source?.sha256 ?? null, bounded]),
    layout,
    previews: [],
    stories: [],
    variants: [],
    sections: [],
    members: [],
    status: 'invalid',
    diagnostics: bounded,
  };
}

export async function runAvaloniaProjectBuild(options: {
  tree: Worktree;
  lock: WorktreeMutationLock;
  projectRel: string;
  canvasPaths: string[];
  incarnation: string;
  cacheDir: string;
  blobStore: AvaloniaBlobStore;
  tracker: ProcessTracker;
  generationNumber: number;
  graphHistory?: Map<string, { digest: string; revision: number }>;
  previousRestoreFingerprint?: string;
  signal?: AbortSignal;
}): Promise<{ build: AvaloniaProjectBuild; toolchain: DotnetToolchain }> {
  const { tree, lock, projectRel, canvasPaths, incarnation, cacheDir, blobStore, tracker, signal } = options;
  const nugetPackagesDir = resolveNugetPackagesDir();
  const constructNugetDir = avaloniaNugetDirectory();
  const bootstrapAbsPath = avaloniaBootstrapPath();
  const env = buildDotnetEnv(cacheDir, nugetPackagesDir);
  const projectAbs = path.join(tree.root, projectRel);
  const projectDir = path.dirname(projectAbs);

  return lock.avaloniaBuild(async () => {
    const toolchain = await probeDotnetToolchain(projectDir, env, tracker, signal);
    const trustedRoots = [
      toolchain.dotnetRoot,
      nugetPackagesDir,
      ...(constructNugetDir ? [constructNugetDir] : []),
      cacheDir,
    ];
    const evaluated = await evaluateAvaloniaProject(tree, projectRel, toolchain, env, trustedRoots, tracker, signal);
    const allWatchFiles = [...new Set([...evaluated.watchFiles, ...canvasPaths])].sort();
    const { fingerprint: inputFingerprint, hashes: inputSnapshot } = hashFileList(tree.root, allWatchFiles);
    const { fingerprint: restoreFingerprint } = hashFileList(tree.root, evaluated.restoreFiles);

    const noRestore = canUseNoRestore(
      tree.root,
      projectRel,
      evaluated.intermediateDir,
      nugetPackagesDir,
      constructNugetDir,
      evaluated.restoreFiles,
      options.previousRestoreFingerprint,
      restoreFingerprint,
    );

    const buildArgs = [
      'build',
      projectAbs,
      '-c',
      'Debug',
      '-nologo',
      `-p:ConstructWorktreeRoot=${tree.root}`,
      `-p:ConstructProjectRelativePath=${projectRel}`,
    ];
    if (constructNugetDir) buildArgs.push(`-p:RestoreAdditionalProjectSources=${constructNugetDir}`);
    if (noRestore) buildArgs.push('--no-restore');

    const res = await tracker.run(toolchain.dotnetBin, buildArgs, {
      cwd: projectDir,
      env,
      signal,
      timeoutMs: 180_000,
    });

    const discoveredCanvases = tree.discover();
    if (res.exitCode !== 0) {
      const diagnostics = parseDotnetDiagnostics(
        `${res.stdout}\n${res.stderr}`,
        tree.root,
        canvasPaths[0] ?? projectRel,
      );
      const canvases = canvasPaths.map((rel) => {
        let src: SourceText | null = null;
        try {
          src = readAvaloniaSourceText(tree, rel);
        } catch {
          src = null;
        }
        const layout = readLayout(tree, rel);
        const relevant = diagnostics.filter((d) => d.path === rel);
        return invalidAvaloniaCanvas(tree, rel, projectRel, src, layout, relevant.length ? relevant : diagnostics);
      });
      return {
        toolchain,
        build: {
          project: projectRel,
          projectId: evaluated.projectId,
          status: 'invalid',
          canvases,
          diagnostics,
          inputSnapshot,
          discoveredCanvases,
          watchFiles: allWatchFiles,
          watchDirs: evaluated.watchDirs,
          restoreFingerprint,
          inputFingerprint,
        },
      };
    }

    // Validate $(OutputPath)wwwroot/_construct/manifest.json strictly while holding avalonia-build.lock.
    // Before initial restore, WebAssembly SDK may report a trailing /browser-wasm segment in OutputPath /
    // IntermediateOutputPath while actual build outputs land in the parent TFM directory.
    let actualOutputDir = evaluated.outputDir;
    if (
      !fs.existsSync(path.join(actualOutputDir, 'wwwroot', '_construct', 'manifest.json')) &&
      path.basename(actualOutputDir) === 'browser-wasm' &&
      fs.existsSync(path.join(path.dirname(actualOutputDir), 'wwwroot', '_construct', 'manifest.json'))
    ) {
      actualOutputDir = path.dirname(actualOutputDir);
    }
    let actualIntermediateDir = evaluated.intermediateDir;
    if (
      !fs.existsSync(path.join(actualIntermediateDir, 'staticwebassets.build.json')) &&
      path.basename(actualIntermediateDir) === 'browser-wasm' &&
      fs.existsSync(path.join(path.dirname(actualIntermediateDir), 'staticwebassets.build.json'))
    ) {
      actualIntermediateDir = path.dirname(actualIntermediateDir);
    }
    const resolvedEvaluated: EvaluatedAvaloniaProject = {
      ...evaluated,
      outputDir: actualOutputDir,
      intermediateDir: actualIntermediateDir,
    };

    const manifestAbs = path.join(resolvedEvaluated.outputDir, 'wwwroot', '_construct', 'manifest.json');
    assertNoSymlinkRelative(tree.root, manifestAbs, projectRel);
    if (!fs.existsSync(manifestAbs))
      throw new CanvasInputError(
        'MissingManifest',
        projectRel,
        'Build succeeded without producing wwwroot/_construct/manifest.json (reference Construct.Avalonia package)',
      );
    const manifestRaw = fs.readFileSync(manifestAbs, 'utf8');
    if (utf8Bytes(manifestRaw) > INDEX_BYTES)
      throw new CanvasInputError('OverLimit', projectRel, 'Avalonia manifest.json exceeds 5 MiB');
    const parsedManifest = avaloniaProjectManifestSchema.safeParse(JSON.parse(manifestRaw));
    if (!parsedManifest.success)
      throw new CanvasInputError(
        'InvalidManifest',
        projectRel,
        parsedManifest.error.issues.map((i) => i.message).join('; '),
      );
    if (parsedManifest.data.project !== projectRel)
      throw new CanvasInputError('ProjectMismatch', projectRel, 'Avalonia project manifest path mismatch');

    const generation = collectRuntimeAssets(
      resolvedEvaluated,
      tree.root,
      trustedRoots,
      blobStore,
      bootstrapAbsPath,
      options.generationNumber,
    );

    const manifestByCanvas = new Map(parsedManifest.data.canvases.map((c) => [c.canvasPath, c]));
    const manifestRelBase = `${projectRel.slice(0, -'.csproj'.length)}.construct-manifest.json`;
    const canvases: AvaloniaCanvasSource[] = [];

    for (const rel of canvasPaths) {
      const layout = readLayout(tree, rel);
      const src = readAvaloniaSourceText(tree, rel);
      const slice = manifestByCanvas.get(rel);
      if (!slice) {
        canvases.push(
          invalidAvaloniaCanvas(tree, rel, projectRel, src, layout, [
            { path: rel, message: 'Canvas file is not compiled by its nearest Avalonia project manifest' },
          ]),
        );
        continue;
      }
      if (slice.sourceSha256 !== src.sha256) {
        canvases.push(
          invalidAvaloniaCanvas(tree, rel, projectRel, src, layout, [
            { path: rel, message: 'Canvas source changed during build (SHA-256 mismatch with Roslyn manifest)' },
          ]),
        );
        continue;
      }
      const sliceText = canonicalJson(slice);
      const sliceSource: SourceText = {
        path: manifestRelBase,
        sha256: hashBytes(sliceText),
        text: sliceText,
      };
      const projected = projectAvaloniaCanvas(tree, rel, projectRel, incarnation, src, sliceSource, layout);
      if (projected.status === 'static-only') {
        const canonicalGraphDigest = hashData([generation.runtimeAssetTable, sliceSource.sha256]);
        for (const member of projected.members) {
          const prior = options.graphHistory?.get(member.graphId);
          const nextRev = prior ? (prior.digest === canonicalGraphDigest ? prior.revision : prior.revision + 1) : 1;
          member.graphRevision = nextRev;
          member.graphDigest = canonicalGraphDigest;
          options.graphHistory?.set(member.graphId, { digest: canonicalGraphDigest, revision: nextRev });
        }
      }
      canvases.push(projected);
    }

    // Verify build inputs did not drift between pre-build snapshot and post-build collection.
    // Publishing artifacts built from older files under a newer postSnapshot would let
    // verifyLayoutPreCommit accept stale builds.
    const postSnapshot = hashFileList(tree.root, allWatchFiles);
    if (postSnapshot.fingerprint !== inputFingerprint) {
      throw new CanvasInputError(
        'InputChangedDuringBuild',
        projectRel,
        'Avalonia build inputs changed during compilation; rebuilding cleanly',
        true,
      );
    }
    return {
      toolchain,
      build: {
        project: projectRel,
        projectId: evaluated.projectId,
        status: 'ok',
        canvases,
        diagnostics: [],
        generation,
        inputSnapshot,
        discoveredCanvases: canvasPaths.slice().sort(),
        watchFiles: allWatchFiles,
        watchDirs: evaluated.watchDirs,
        restoreFingerprint,
        inputFingerprint,
      },
    };
  });
}

interface ActiveProjectState {
  projectRel: string;
  projectId: string;
  canvasPaths: string[];
  latestBuild?: AvaloniaProjectBuild;
  currentGen?: PublishedGeneration;
  drainingGen?: PublishedGeneration;
  evictedGens: Set<number>;
  nextGen: number;
  dirty: boolean;
  building: boolean;
  rebuildTimer?: ReturnType<typeof setTimeout>;
  watchers: fs.FSWatcher[];
  layoutWatchers: fs.FSWatcher[];
  inFlight?: Promise<void>;
  restoreFingerprint?: string;
}

export class AvaloniaDevManager {
  readonly blobStore: AvaloniaBlobStore;
  readonly tracker = new ProcessTracker();
  private readonly projects = new Map<string, ActiveProjectState>();
  private readonly projectById = new Map<string, ActiveProjectState>();
  private readonly canvasToProject = new Map<string, string>();
  private readonly graphHistory = new Map<string, { digest: string; revision: number }>();
  private readonly abortController = new AbortController();
  private toolchain?: DotnetToolchain;
  private closed = false;
  constructor(
    readonly tree: Worktree,
    readonly lock: WorktreeMutationLock,
    readonly incarnation: string,
    readonly cacheDir: string,
    readonly callbacks: { onBuildPublished(): void; onLayoutChanged(): void },
    signal?: AbortSignal,
  ) {
    this.blobStore = new AvaloniaBlobStore(cacheDir);
    if (signal) {
      if (signal.aborted) this.abortController.abort();
      else signal.addEventListener('abort', () => this.abortController.abort(), { once: true });
    }
  }
  cancelInFlight() {
    this.abortController.abort();
    void this.tracker.killAll().catch(() => undefined);
  }
  hasProjects() {
    return this.projects.size > 0;
  }
  syncDiscoveredCanvases(avaloniaCanvasPaths: string[]) {
    if (this.closed) return;
    const grouped = new Map<string, string[]>();
    const nextCanvasToProject = new Map<string, string>();
    for (const canvasRel of avaloniaCanvasPaths) {
      try {
        const projectRel = resolveAvaloniaProject(this.tree, canvasRel);
        const list = grouped.get(projectRel) ?? [];
        list.push(canvasRel);
        grouped.set(projectRel, list);
        nextCanvasToProject.set(canvasRel, projectRel);
      } catch {
        // Unresolvable canvas stays reported invalid by DevIndexStore.
      }
    }
    this.canvasToProject.clear();
    for (const [k, v] of nextCanvasToProject) this.canvasToProject.set(k, v);

    // Update existing projects or mark newly discovered projects for build.
    for (const [projectRel, list] of grouped) {
      const sorted = list.sort();
      const existing = this.projects.get(projectRel);
      if (!existing) {
        const projectId = avaloniaProjectId(this.tree, projectRel);
        const state: ActiveProjectState = {
          projectRel,
          projectId,
          canvasPaths: sorted,
          evictedGens: new Set(),
          nextGen: 1,
          dirty: true,
          building: false,
          watchers: [],
          layoutWatchers: [],
        };
        this.projects.set(projectRel, state);
        this.projectById.set(projectId, state);
        this.installWatchers(state);
        this.scheduleRebuild(state);
      } else if (canonicalJson(existing.canvasPaths) !== canonicalJson(sorted)) {
        existing.canvasPaths = sorted;
        this.installWatchers(existing);
        this.scheduleRebuild(existing);
      }
    }

    // Clean up projects whose last *.canvas.cs was removed.
    for (const [projectRel, state] of [...this.projects.entries()]) {
      if (!grouped.has(projectRel)) {
        state.canvasPaths = [];
        if (state.rebuildTimer !== undefined) {
          clearTimeout(state.rebuildTimer);
          state.rebuildTimer = undefined;
        }
        for (const w of [...state.watchers, ...state.layoutWatchers]) {
          try {
            w.close();
          } catch {
            // Ignore.
          }
        }
        state.watchers.length = 0;
        state.layoutWatchers.length = 0;
        this.projects.delete(projectRel);
        this.projectById.delete(state.projectId);
        this.pruneBlobs();
      }
    }
  }
  canvases(): AvaloniaCanvasSource[] {
    const result: AvaloniaCanvasSource[] = [];
    for (const state of this.projects.values()) {
      if (!state.latestBuild) continue;
      for (const canvas of state.latestBuild.canvases) {
        // Refresh sibling layout read from disk without rebuilding C#.
        const layout = readLayout(this.tree, canvas.path);
        result.push({ ...canvas, layout });
      }
    }
    return result.sort((a, b) => a.path.localeCompare(b.path));
  }
  getCanvas(relative: string): AvaloniaCanvasSource | undefined {
    const projectRel = this.canvasToProject.get(relative);
    if (!projectRel) return;
    const state = this.projects.get(projectRel);
    const canvas = state?.latestBuild?.canvases.find((c) => c.path === relative);
    if (!canvas) return;
    return { ...canvas, layout: readLayout(this.tree, relative) };
  }
  verifyLayoutPreCommit(canvasRel: string): { ok: true } | { ok: false; reason: string } {
    const projectRel = this.canvasToProject.get(canvasRel);
    const state = projectRel ? this.projects.get(projectRel) : undefined;
    if (!state?.latestBuild) return { ok: false, reason: 'Avalonia Canvas has no published build snapshot' };
    if (state.building || state.dirty)
      return {
        ok: false,
        reason: 'Avalonia project build is dirty or in-flight; wait for rebuild before committing layout',
      };
    if (state.latestBuild.status !== 'ok')
      return { ok: false, reason: 'Avalonia project has compile errors; layout writes blocked until clean build' };
    // Verify sibling basename collisions globally and verify this project's
    // own Canvas membership & ownership have not drifted (unrelated projects do not block).
    try {
      const currentDiscovered = this.tree.discover();
      assertNoCanvasBasenameCollision(currentDiscovered);
      if (!currentDiscovered.includes(canvasRel))
        return { ok: false, reason: `Avalonia Canvas no longer exists: ${canvasRel}` };
      if (resolveAvaloniaProject(this.tree, canvasRel) !== state.projectRel)
        return { ok: false, reason: `Avalonia Canvas project ownership changed: ${canvasRel}` };
      const projectCanvases = currentDiscovered
        .filter((p) => {
          if (!isAvaloniaCanvasPath(p)) return false;
          try {
            return resolveAvaloniaProject(this.tree, p) === state.projectRel;
          } catch {
            return false;
          }
        })
        .sort();
      if (canonicalJson(projectCanvases) !== canonicalJson(state.latestBuild.discoveredCanvases))
        return { ok: false, reason: 'Avalonia project Canvas set changed since published build' };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
    // Synchronously verify every watched input and *.canvas.cs raw SHA-256 matches the published build snapshot.
    for (const [rel, expectedSha] of state.latestBuild.inputSnapshot) {
      const abs = path.join(this.tree.root, rel);
      try {
        const stat = fs.lstatSync(abs);
        if (stat.isSymbolicLink() || !stat.isFile()) {
          if (expectedSha !== 'missing') return { ok: false, reason: `Avalonia build input disappeared: ${rel}` };
          continue;
        }
        const actualSha = hashBytes(fs.readFileSync(abs));
        if (actualSha !== expectedSha)
          return { ok: false, reason: `Avalonia build input changed since last published build: ${rel}` };
      } catch {
        if (expectedSha !== 'missing') return { ok: false, reason: `Avalonia build input unreadable: ${rel}` };
      }
    }
    return { ok: true };
  }
  async initialBuild(avaloniaCanvasPaths: string[]) {
    assertNoCanvasBasenameCollision(this.tree.discover());
    const grouped = new Map<string, string[]>();
    for (const canvasRel of avaloniaCanvasPaths) {
      const projectRel = resolveAvaloniaProject(this.tree, canvasRel);
      const list = grouped.get(projectRel) ?? [];
      list.push(canvasRel);
      grouped.set(projectRel, list);
      this.canvasToProject.set(canvasRel, projectRel);
    }
    for (const [projectRel, canvasPaths] of [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const projectId = avaloniaProjectId(this.tree, projectRel);
      const state: ActiveProjectState = {
        projectRel,
        projectId,
        canvasPaths: canvasPaths.sort(),
        evictedGens: new Set(),
        nextGen: 1,
        dirty: false,
        building: false,
        watchers: [],
        layoutWatchers: [],
      };
      this.projects.set(projectRel, state);
      this.projectById.set(projectId, state);
      await this.rebuildProject(state, false);
      if (!this.closed) this.installWatchers(state);
    }
  }
  private pruneBlobs() {
    const retained = new Set<string>();
    for (const state of this.projects.values()) {
      for (const gen of [state.currentGen, state.drainingGen]) {
        if (!gen) continue;
        for (const f of gen.generationFiles.values()) retained.add(f.sha256Hex);
        for (const hex of gen.blobFiles.keys()) retained.add(hex);
      }
    }
    this.blobStore.prune(retained);
  }
  private async rebuildProject(state: ActiveProjectState, notify: boolean) {
    if (this.closed || this.abortController.signal.aborted) return;
    if (state.inFlight) {
      state.dirty = true;
      await state.inFlight;
      return;
    }
    const work = (async () => {
      let midBuildRetries = 0;
      do {
        state.dirty = false;
        state.building = true;
        try {
          // Refresh this project's canvasPaths from current worktree discovery so
          // added, renamed, or deleted *.canvas.cs files are compiled cleanly.
          try {
            const currentAvalonia = this.tree.discover().filter(isAvaloniaCanvasPath);
            const belonging: string[] = [];
            for (const rel of currentAvalonia) {
              try {
                if (resolveAvaloniaProject(this.tree, rel) === state.projectRel) {
                  belonging.push(rel);
                  this.canvasToProject.set(rel, state.projectRel);
                }
              } catch {
                // Ignore unresolvable unrelated files.
              }
            }
            state.canvasPaths = belonging.sort();
          } catch {
            // Keep existing canvasPaths if discovery failed; build/check reports error.
          }
          if (state.canvasPaths.length === 0) {
            state.latestBuild = undefined;
            if (notify && !this.closed) this.callbacks.onBuildPublished();
            break;
          }
          const genNumber = state.nextGen;
          const { build, toolchain } = await runAvaloniaProjectBuild({
            tree: this.tree,
            lock: this.lock,
            projectRel: state.projectRel,
            canvasPaths: state.canvasPaths,
            incarnation: this.incarnation,
            cacheDir: this.cacheDir,
            blobStore: this.blobStore,
            tracker: this.tracker,
            generationNumber: genNumber,
            graphHistory: this.graphHistory,
            previousRestoreFingerprint: state.restoreFingerprint,
            signal: this.abortController.signal,
          });
          this.toolchain = toolchain;
          midBuildRetries = 0;
          const prevWatchDirs = state.latestBuild?.watchDirs ?? [];
          // Only cache restoreFingerprint after a verified passing build; a failed build/restore
          // clears it so the next rebuild never falsely passes --no-restore.
          state.restoreFingerprint = build.status === 'ok' ? build.restoreFingerprint : undefined;
          state.latestBuild = build;
          if (build.status === 'ok' && build.generation) {
            state.nextGen = genNumber + 1;
            if (state.drainingGen) state.evictedGens.add(state.drainingGen.generation);
            state.drainingGen = state.currentGen;
            state.currentGen = build.generation;
            this.pruneBlobs();
            if (!this.closed && canonicalJson(prevWatchDirs) !== canonicalJson(build.watchDirs)) {
              this.installWatchers(state);
            }
          }
          if (notify && !this.closed) this.callbacks.onBuildPublished();
        } catch (error) {
          if (this.closed || (error instanceof CanvasInputError && error.code === 'Cancelled')) return;
          if (error instanceof CanvasInputError && error.code === 'InputChangedDuringBuild') {
            if (midBuildRetries < 3) {
              midBuildRetries++;
              state.dirty = true;
              continue;
            }
          }
          // Any failed rebuild invalidates cached restoreFingerprint.
          state.restoreFingerprint = undefined;
          // Only abort startup on fatal toolchain/containment/TFM errors during initialBuild (!notify).
          // During watcher-triggered rebuilds, publish status: 'invalid' with diagnostics instead of
          // silently retaining the stale healthy snapshot.
          if (
            !notify &&
            error instanceof CanvasInputError &&
            (error.code === 'ToolchainUnavailable' ||
              error.code === 'UnsafePath' ||
              error.code === 'InvalidTargetFramework')
          ) {
            throw error;
          }
          const diag = diagnostic(error, state.canvasPaths[0] ?? state.projectRel);
          state.latestBuild = {
            project: state.projectRel,
            projectId: state.projectId,
            status: 'invalid',
            canvases: state.canvasPaths.map((rel) =>
              invalidAvaloniaCanvas(this.tree, rel, state.projectRel, null, readLayout(this.tree, rel), [diag]),
            ),
            diagnostics: [diag],
            inputSnapshot: state.latestBuild?.inputSnapshot ?? new Map(),
            discoveredCanvases: state.canvasPaths.slice().sort(),
            watchFiles: state.latestBuild?.watchFiles ?? [],
            watchDirs: state.latestBuild?.watchDirs ?? [],
            restoreFingerprint: '',
            inputFingerprint: '',
          };
          if (notify && !this.closed) this.callbacks.onBuildPublished();
        } finally {
          state.building = false;
        }
      } while (state.dirty && !this.closed && !this.abortController.signal.aborted);
    })();
    state.inFlight = work;
    try {
      await work;
    } finally {
      if (state.inFlight === work) state.inFlight = undefined;
    }
  }
  private scheduleRebuild(state: ActiveProjectState) {
    if (this.closed) return;
    state.dirty = true;
    if (state.rebuildTimer !== undefined) clearTimeout(state.rebuildTimer);
    state.rebuildTimer = setTimeout(() => {
      state.rebuildTimer = undefined;
      if (!this.closed) void this.rebuildProject(state, true).catch(() => undefined);
    }, 80);
  }
  private installWatchers(state: ActiveProjectState) {
    const closeWatchers = (list: fs.FSWatcher[]) => {
      for (const w of list) {
        try {
          w.close();
        } catch {
          // Ignore close errors.
        }
      }
      list.length = 0;
    };
    closeWatchers(state.watchers);
    closeWatchers(state.layoutWatchers);

    const watchFileSet = new Set<string>(state.latestBuild?.watchFiles ?? []);
    const watchDirSet = new Set<string>(state.latestBuild?.watchDirs ?? [path.posix.dirname(state.projectRel)]);
    const layoutNamesByDir = new Map<string, Set<string>>();
    for (const canvasRel of state.canvasPaths) {
      const lp = layoutPath(canvasRel);
      const dir = path.posix.dirname(lp) === '.' ? '' : path.posix.dirname(lp);
      watchDirSet.add(dir);
      const set = layoutNamesByDir.get(dir) ?? new Set();
      set.add(path.posix.basename(lp));
      layoutNamesByDir.set(dir, set);
    }

    for (const relDir of watchDirSet) {
      const absDir = relDir ? path.join(this.tree.root, relDir) : this.tree.root;
      if (!fs.existsSync(absDir)) continue;
      try {
        const watcher = fs.watch(absDir, { persistent: false }, (eventType, fileName) => {
          if (this.closed || !fileName) return;
          const name = String(fileName);
          if (name.startsWith('.construct-')) return; // Ignore atomic layout temp files.
          const rel = relDir ? `${relDir}/${name}` : name;
          if (layoutNamesByDir.get(relDir)?.has(name)) {
            this.callbacks.onLayoutChanged();
            return;
          }
          if (isExcludedWatchPath(rel)) return;
          if (watchFileSet.has(rel)) {
            this.scheduleRebuild(state);
            return;
          }
          // Also watch for newly added/renamed subdirectories or any project/source/resource file.
          if (eventType === 'rename') {
            try {
              const st = fs.lstatSync(path.join(this.tree.root, rel));
              if (st.isDirectory()) {
                this.scheduleRebuild(state);
                return;
              }
            } catch {
              // File/dir removed inside watched dir -> trigger re-evaluation if relevant.
              if (name.endsWith('.cs') || name.endsWith('.axaml') || name.endsWith('.csproj') || !name.includes('.')) {
                this.scheduleRebuild(state);
                return;
              }
            }
          }
          if (
            name.endsWith('.cs') ||
            name.endsWith('.axaml') ||
            name.endsWith('.xaml') ||
            name.endsWith('.csproj') ||
            name.endsWith('.props') ||
            name.endsWith('.targets') ||
            name.endsWith('.resx') ||
            name.endsWith('.json') ||
            name.endsWith('.config') ||
            name.endsWith('.Config') ||
            name.endsWith('.otf') ||
            name.endsWith('.ttf') ||
            name.endsWith('.woff2') ||
            name.endsWith('.png') ||
            name.endsWith('.svg') ||
            name.endsWith('.webp')
          ) {
            this.scheduleRebuild(state);
          }
        });
        state.watchers.push(watcher);
      } catch {
        // Non-fatal if directory disappeared.
      }
    }
  }
  frameHtml(
    canvas: AvaloniaCanvasSource,
    member: AvaloniaIndexedMember,
    boot: BootEnvironment,
    identity: FrameIdentity,
    assignmentId: string,
    hostOrigin: string,
  ): string | undefined {
    if (!isAvaloniaBootValid(boot)) return;
    const state = this.projects.get(canvas.project);
    const gen = state?.currentGen;
    if (!state || !gen) return;
    const base = `/__construct/v2/avalonia/${encodeURIComponent(state.projectId)}`;
    const generationBaseUrl = `${base}/g/${gen.generation}`;
    const blobBaseUrl = `${base}/b`;
    const config = {
      boot,
      identity,
      memberId: member.id,
      storyId: member.assignment.story,
      story: member.story,
      assignmentId,
      hostOrigin,
      generationBaseUrl,
      blobBaseUrl,
      assetsUrl: `${generationBaseUrl}/assets.json`,
      deadlineMs: 25_000,
    };
    const serialized = JSON.stringify(config).replaceAll('<', '\\u003c');
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Construct Avalonia Frame</title><style>html,body,#out{margin:0;width:100vw;height:100vh;overflow:hidden;}</style></head><body><div id="out"></div><script type="module">import { startAvaloniaFrame } from ${JSON.stringify(`${generationBaseUrl}/frame-bootstrap.js`)}; startAvaloniaFrame(${serialized}).catch((e) => { document.getElementById('out').textContent = String(e); });</script></body></html>`;
  }
  async handleAsset(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const baseHeaders: Record<string, string> = {
      'x-content-type-options': 'nosniff',
      'content-security-policy': "frame-ancestors 'none'",
      vary: 'Accept-Encoding, Sec-Fetch-Dest',
      'origin-agent-cluster': '?1',
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...baseHeaders, 'cache-control': 'no-store' });
      res.end('Method not allowed');
      return;
    }
    const dest = String(req.headers['sec-fetch-dest'] ?? '').toLowerCase();
    if (dest && FORBIDDEN_ASSET_DESTINATIONS.has(dest)) {
      res.writeHead(403, { ...baseHeaders, 'cache-control': 'no-store' });
      res.end('Forbidden fetch destination');
      return;
    }
    const acceptEncoding = String(req.headers['accept-encoding'] ?? '');

    // Generation-bound route: /__construct/v2/avalonia/<project-id>/g/<gen>/<path>
    const genMatch = /^\/__construct\/v2\/avalonia\/([a-f0-9]{16})\/g\/([1-9][0-9]*)\/(.+)$/.exec(url.pathname);
    if (genMatch && !url.search) {
      const projectId = genMatch[1]!;
      const genNum = Number(genMatch[2]!);
      let assetRel: string;
      try {
        assetRel = decodeURIComponent(genMatch[3]!);
      } catch {
        res.writeHead(400, { ...baseHeaders, 'cache-control': 'no-store' });
        res.end('Bad path');
        return;
      }
      const state = this.projectById.get(projectId);
      if (!state) {
        res.writeHead(404, { ...baseHeaders, 'cache-control': 'no-store' });
        res.end('Unknown project');
        return;
      }
      if (state.evictedGens.has(genNum)) {
        res.writeHead(410, { ...baseHeaders, 'cache-control': 'no-store' });
        res.end('Evicted generation');
        return;
      }
      const gen =
        state.currentGen?.generation === genNum
          ? state.currentGen
          : state.drainingGen?.generation === genNum
            ? state.drainingGen
            : undefined;
      if (!gen) {
        res.writeHead(404, { ...baseHeaders, 'cache-control': 'no-store' });
        res.end('Unknown generation');
        return;
      }
      const entry = gen.generationFiles.get(assetRel);
      if (!entry) {
        res.writeHead(404, { ...baseHeaders, 'cache-control': 'no-store' });
        res.end('Asset not in generation');
        return;
      }
      const blob = this.blobStore.read(entry.sha256Hex, acceptEncoding);
      if (!blob) {
        res.writeHead(404, { ...baseHeaders, 'cache-control': 'no-store' });
        res.end('Blob missing');
        return;
      }
      res.writeHead(200, {
        ...baseHeaders,
        'content-type': entry.contentType,
        'cache-control': 'no-store',
        ...(blob.encoding ? { 'content-encoding': blob.encoding === 'br' ? 'br' : 'gzip' } : {}),
      });
      res.end(req.method === 'HEAD' ? undefined : blob.bytes);
      return;
    }

    // Immutable content-addressed blob route: /__construct/v2/avalonia/<project-id>/b/<sha256>/<filename>
    const blobMatch = /^\/__construct\/v2\/avalonia\/([a-f0-9]{16})\/b\/([a-f0-9]{64})\/([^/]+)$/.exec(url.pathname);
    if (blobMatch && !url.search) {
      const projectId = blobMatch[1]!;
      const shaHex = blobMatch[2]!;
      let filename: string;
      try {
        filename = decodeURIComponent(blobMatch[3]!);
      } catch {
        res.writeHead(400, { ...baseHeaders, 'cache-control': 'no-store' });
        res.end('Bad filename');
        return;
      }
      const state = this.projectById.get(projectId);
      if (!state) {
        res.writeHead(404, { ...baseHeaders, 'cache-control': 'no-store' });
        res.end('Unknown project');
        return;
      }
      const cur = state.currentGen?.blobFiles.get(shaHex);
      const drain = state.drainingGen?.blobFiles.get(shaHex);
      const mapped = cur?.filenames.has(filename) ? cur : drain?.filenames.has(filename) ? drain : undefined;
      if (!mapped) {
        res.writeHead(404, { ...baseHeaders, 'cache-control': 'no-store' });
        res.end('Unmapped blob');
        return;
      }
      const blob = this.blobStore.read(shaHex, acceptEncoding);
      if (!blob) {
        res.writeHead(404, { ...baseHeaders, 'cache-control': 'no-store' });
        res.end('Blob missing');
        return;
      }
      res.writeHead(200, {
        ...baseHeaders,
        'content-type': mapped.contentType,
        'cache-control': 'public, max-age=31536000, immutable',
        ...(blob.encoding ? { 'content-encoding': blob.encoding === 'br' ? 'br' : 'gzip' } : {}),
      });
      res.end(req.method === 'HEAD' ? undefined : blob.bytes);
      return;
    }

    res.writeHead(404, { ...baseHeaders, 'cache-control': 'no-store' });
    res.end('Not found');
  }
  async close() {
    this.closed = true;
    this.abortController.abort();
    for (const state of this.projects.values()) {
      if (state.rebuildTimer !== undefined) {
        clearTimeout(state.rebuildTimer);
        state.rebuildTimer = undefined;
      }
      for (const w of [...state.watchers, ...state.layoutWatchers]) {
        try {
          w.close();
        } catch {
          // Ignore.
        }
      }
      state.watchers.length = 0;
      state.layoutWatchers.length = 0;
    }
    await this.tracker.killAll();
    await Promise.allSettled([...this.projects.values()].map((s) => s.inFlight).filter(Boolean));
    const nugetDir = resolveNugetPackagesDir();
    const env = buildDotnetEnv(this.cacheDir, nugetDir);
    const dotnetBin = this.toolchain?.dotnetBin || process.env.CONSTRUCT_DOTNET_BIN?.trim() || 'dotnet';
    await this.lock
      .avaloniaBuild(() => shutdownDotnetBuildServers(dotnetBin, this.tree.root, env, new ProcessTracker()), 15_000)
      .catch(() => undefined);
  }
}

export async function checkAvaloniaCanvasStatic(
  tree: Worktree,
  lock: WorktreeMutationLock,
  relative: string,
  cacheDir: string,
  signal?: AbortSignal,
): Promise<{ canvas: AvaloniaCanvasSource; digests: Map<string, string>; diagnostics: AvaloniaDiagnostic[] }> {
  assertNoCanvasBasenameCollision(tree.discover());
  const projectRel = resolveAvaloniaProject(tree, relative);
  const blobStore = new AvaloniaBlobStore(cacheDir);
  const tracker = new ProcessTracker();
  const nugetDir = resolveNugetPackagesDir();
  const env = buildDotnetEnv(cacheDir, nugetDir);
  let dotnetBin = process.env.CONSTRUCT_DOTNET_BIN?.trim() || 'dotnet';
  try {
    const { build, toolchain } = await runAvaloniaProjectBuild({
      tree,
      lock,
      projectRel,
      canvasPaths: [relative],
      incarnation: 'offline',
      cacheDir,
      blobStore,
      tracker,
      generationNumber: 1,
      signal,
    });
    dotnetBin = toolchain.dotnetBin;
    const canvas = build.canvases[0]!;
    const digests = new Map(canvas.members.map((m) => [m.id, m.graphDigest]));
    return { canvas, digests, diagnostics: build.diagnostics };
  } finally {
    await tracker.killAll();
    await lock
      .avaloniaBuild(() => shutdownDotnetBuildServers(dotnetBin, tree.root, env, new ProcessTracker()), 15_000)
      .catch(() => undefined);
  }
}
