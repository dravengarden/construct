// Owner-side effective graph. Local reads use the same contained handles as
// Canvas resolution. The graph is a snapshot, not a process-wide alias map.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import {
  type AuthoringDiagnostic,
  checkAuthoring,
  roleOf,
  type VerifiedAuthoringFile,
} from '../../packages/construct-core/src/authoring';
import { indexVariant } from '../../packages/construct-core/src/indexer';
import {
  type CanvasSource,
  type IndexedMember,
  isAvaloniaMember,
  type WebIndexedMember,
} from '../../packages/construct-core/src/registry-contract';
import type {
  GraphEdge,
  GraphNode,
  Kind,
  PackageEdge,
  ScopedGraph,
} from '../../packages/construct-core/src/scoped-graph-types';
import { CanvasInputError, excludedComponent, hashData, relativeRef, safePath } from '../../shared/canvasPaths';
import { variantMaps } from '../../shared/canvasSource';
import { ancestors, projectRoot } from './project-root';
import { type FileSnapshot, sourceText, type Worktree } from './worktree';

const codeExtension = /\.[cm]?[jt]sx?$/;
const assetExtension = /\.(?:svg|png|jpe?g|gif|webp|avif|woff2?|ttf|ico)$/i;
const sharedPackage =
  /^(?:@construct\/(?:runtime|core|react|device-catalogue)|react(?:-dom)?|effect|@effect\/atom-react|@testing-library\/(?:dom|user-event))(?:\/|$)/;
const constructPackages = ['runtime', 'core', 'react', 'device-catalogue'];
type FileEntries = { files: string[]; directories: string[] };
type MatchFiles = (
  dir: string,
  extensions: readonly string[] | undefined,
  excludes: readonly string[] | undefined,
  includes: readonly string[] | undefined,
  caseSensitive: boolean,
  cwd: string,
  depth: number | undefined,
  entries: (p: string) => FileEntries,
  realpath: (p: string) => string,
) => string[];
const matchFiles = Reflect.get(ts, 'matchFiles') as MatchFiles;

function issue(file: string, message: string, line = 1, column = 1): AuthoringDiagnostic {
  return { path: file, line, column, message };
}
function graphError(file: string, message: string): never {
  throw new CanvasInputError('InvalidGraph', file, message);
}
function kindOf(p: string): Kind {
  if (codeExtension.test(p)) return 'code';
  if (p.endsWith('.css')) return 'css';
  if (p.endsWith('.json')) return 'json';
  if (assetExtension.test(p)) return 'asset';
  return graphError(p, 'Unsupported local renderer edge suffix');
}
function location(source: ts.SourceFile, node: ts.Node) {
  const at = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { line: at.line + 1, column: at.character + 1 };
}
function queryOf(specifier: string) {
  const i = specifier.indexOf('?');
  if (i < 0) return { bare: specifier, query: '' };
  const query = specifier.slice(i + 1);
  if (!['raw', 'url', 'inline'].includes(query)) graphError(specifier, 'Unsupported local import query');
  return { bare: specifier.slice(0, i), query };
}
function ext(p: string): ts.Extension {
  if (p.endsWith('.d.ts')) return ts.Extension.Dts;
  if (p.endsWith('.tsx')) return ts.Extension.Tsx;
  if (p.endsWith('.mts')) return ts.Extension.Mts;
  if (p.endsWith('.cts')) return ts.Extension.Cts;
  if (p.endsWith('.jsx')) return ts.Extension.Jsx;
  if (p.endsWith('.mjs')) return ts.Extension.Mjs;
  if (p.endsWith('.cjs')) return ts.Extension.Cjs;
  if (p.endsWith('.js')) return ts.Extension.Js;
  if (p.endsWith('.json')) return ts.Extension.Json;
  return ts.Extension.Ts;
}

export type { ScopedGraph } from '../../packages/construct-core/src/scoped-graph-types';
export function graphScope(id: string, revision: number) {
  return `${id}@${revision}`;
}
type BuiltGraph = Omit<ScopedGraph, 'graphId' | 'scope' | 'revision'>;
interface Probes {
  files: Map<string, string | undefined>;
  directories: Map<string, boolean>;
  // A refused read has no revision to compare with the next scan's.
  failed: boolean;
}
// The effective graph depends only on its declared modules, the project's
// configuration and what it read. Stories that share a module therefore share
// one build, and a later scan reuses it while every probe, including those of
// absent files, still gives the same answer.
export class GraphCache {
  private entries = new Map<string, { graph: BuiltGraph; probes: Probes }>();
  private used = new Set<string>();
  begin() {
    this.used.clear();
  }
  end() {
    for (const key of this.entries.keys()) if (!this.used.has(key)) this.entries.delete(key);
  }
  get(key: string, current: (probes: Probes) => boolean) {
    const entry = this.entries.get(key);
    // One scan reads each file once, so an entry checked in it stays valid.
    if (!entry || !(this.used.has(key) || current(entry.probes))) return;
    this.used.add(key);
    return entry.graph;
  }
  set(key: string, graph: BuiltGraph, probes: Probes) {
    this.entries.set(key, { graph, probes });
    this.used.add(key);
  }
}
function importedNames(node: ts.ImportDeclaration | ts.ExportDeclaration): PackageEdge['names'] {
  const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
  if (clause?.isTypeOnly || (ts.isExportDeclaration(node) && node.isTypeOnly)) return [];
  if (clause?.name) return 'full';
  const bindings = ts.isExportDeclaration(node) ? node.exportClause : clause?.namedBindings;
  if (!bindings || ts.isNamespaceImport(bindings) || ts.isNamespaceExport(bindings)) return 'full';
  const names = bindings.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text);
  return !bindings.elements.length || names.includes('default') ? 'full' : names;
}

// Keep importer information until Vite resolves each installation.
export function packageEdges(graphs: Iterable<ScopedGraph>): PackageEdge[] {
  const result: PackageEdge[] = [];
  for (const graph of graphs)
    for (const node of graph.nodes.values())
      for (const edge of node.edges)
        if (edge.kind === 'import' && edge.target === null && edge.names?.length !== 0)
          result.push({ importer: node.path, module: edge.module, names: edge.names ?? 'full' });
  return result;
}
export class ScopedGraphCompiler {
  private cache = new Map<string, FileSnapshot | undefined>();
  private probes: Probes | undefined;
  private configKey: string | undefined;
  readonly options: ts.CompilerOptions;
  readonly configDiagnostics: AuthoringDiagnostic[] = [];
  readonly configDigest: string;
  readonly defaultIncludesDrafts: boolean;
  private typeCache: Map<string, AuthoringDiagnostic[]>;
  private dependencyRoots: string[] = [];
  private dependencyCache = new Map<string, boolean>();
  private libDirectory: string;
  private formatModules: string[];
  private ownsConstruct: boolean;
  private projectDirectory: string;
  constructor(
    readonly tree: Worktree,
    // Worktree-relative directory of the owning project, from projectRoot().
    readonly project: string,
    typeCache = new Map<string, AuthoringDiagnostic[]>(),
    private graphs = new GraphCache(),
  ) {
    this.typeCache = typeCache;
    this.projectDirectory = path.join(tree.root, project);
    const configPath = path.posix.join(project, 'tsconfig.json');
    // Follow installed dependency trees, not arbitrary out-of-worktree
    // imports encountered while the native compiler checks original types.
    const canonicalDirectory = (p: string) => {
      try {
        const real = fs.realpathSync(p);
        return fs.statSync(real).isDirectory() ? real : undefined;
      } catch {
        return;
      }
    };
    // Node resolution order: the project's own installation, then any hoisted
    // one up to the Git root, never above it.
    const own = ancestors(project).map((dir) => path.join(tree.root, dir, 'node_modules'));
    const format = [
      path.resolve(import.meta.dir, '../../packages/node_modules'),
      path.resolve(path.dirname(process.execPath), '../share/construct/packages/node_modules'),
    ];
    const installed = [...own, ...format];
    this.formatModules = format.filter((p) => canonicalDirectory(p));
    const owners = constructPackages.map((name) =>
      own.find((modules) => canonicalDirectory(path.join(modules, '@construct', name))),
    );
    this.ownsConstruct = owners[0] !== undefined && owners.every((modules) => modules === owners[0]);
    for (const modules of installed) {
      for (const dir of [modules, ...constructPackages.map((name) => path.join(modules, '@construct', name))]) {
        const root = canonicalDirectory(dir);
        if (root) this.dependencyRoots.push(root);
      }
    }
    this.libDirectory =
      [...installed.map((p) => path.join(p, 'typescript/lib')), path.dirname(ts.getDefaultLibFilePath({}))]
        .map(canonicalDirectory)
        .find((p) => p && fs.existsSync(path.join(p, 'lib.es2022.d.ts'))) ?? path.dirname(ts.getDefaultLibFilePath({}));
    this.dependencyRoots.push(this.libDirectory);
    const defaults: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.ReactJSX,
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      allowImportingTsExtensions: true,
      resolveJsonModule: true,
      allowJs: true,
    };
    const config = this.file(configPath);
    if (!config) {
      this.options = defaults;
      this.configDigest = hashData(['default', project]);
      this.defaultIncludesDrafts = true;
      return;
    }
    const raw = sourceText(config.bytes, configPath);
    const decoded = ts.parseConfigFileTextToJson(path.join(tree.root, configPath), raw);
    if (decoded.error) {
      this.configDiagnostics.push(issue(configPath, ts.flattenDiagnosticMessageText(decoded.error.messageText, ' ')));
      this.options = defaults;
      this.configDigest = config.revision;
      this.defaultIncludesDrafts = true;
      return;
    }
    const parsed = ts.parseJsonConfigFileContent(
      decoded.config,
      {
        useCaseSensitiveFileNames: true,
        readFile: (absolute) => this.configRead(absolute),
        fileExists: (absolute) => this.configRead(absolute) !== undefined,
        readDirectory: (dir, extensions, excludes, includes, depth) =>
          matchFiles(
            dir,
            extensions,
            excludes,
            includes,
            true,
            this.projectDirectory,
            depth,
            (p) => this.entries(p),
            (p) => p,
          ),
      },
      this.projectDirectory,
      defaults,
      path.join(tree.root, configPath),
    );
    this.options = {
      ...parsed.options,
      ...defaults,
      baseUrl: parsed.options.baseUrl,
      paths: parsed.options.paths,
      ...(parsed.options.types ? { types: parsed.options.types } : {}),
      ...(parsed.options.lib ? { lib: parsed.options.lib } : {}),
      ...(parsed.options.typeRoots ? { typeRoots: parsed.options.typeRoots } : {}),
    };
    // Some adopters select explicit libs/types/plugin options. Actual
    // resolved aliases remain from their locked TS configuration.
    for (const diag of parsed.errors)
      if (diag.code !== 18003)
        this.configDiagnostics.push(issue(configPath, ts.flattenDiagnosticMessageText(diag.messageText, ' ')));
    this.defaultIncludesDrafts = parsed.fileNames.some((file) => file.split(path.sep).includes('drafts'));
    this.configDigest = hashData([
      project,
      config.revision,
      JSON.stringify(parsed.options),
      this.defaultIncludesDrafts,
    ]);
  }
  private relative(absolute: string): string | undefined {
    const p = path.resolve(this.projectDirectory, absolute);
    if (!p.startsWith(`${this.tree.root}/`)) return;
    const relative = path.relative(this.tree.root, p);
    if (relative.split('/').some(excludedComponent)) return;
    return relative;
  }
  file(relative: string): FileSnapshot | undefined {
    safePath(relative);
    let data = this.cache.get(relative);
    if (!this.cache.has(relative)) {
      try {
        data = this.tree.read(relative, true);
      } catch (error) {
        if (!(error instanceof CanvasInputError && error.code === 'NotRegular')) {
          if (this.probes) this.probes.failed = true;
          throw error;
        }
      }
      this.cache.set(relative, data);
    }
    this.probes?.files.set(relative, data?.revision);
    return data;
  }
  snapshots() {
    return new Map([...this.cache].filter((entry): entry is [string, FileSnapshot] => entry[1] !== undefined));
  }
  private required(relative: string) {
    const result = this.file(relative);
    return result ?? graphError(relative, 'Missing contained local graph source');
  }
  private configRead(absolute: string) {
    const relative = this.relative(absolute);
    if (relative) {
      const file = this.file(relative);
      return file ? sourceText(file.bytes, relative) : undefined;
    }
    // Standard TS configuration dependencies, not arbitrary adopter source.
    if (this.dependency(absolute)) return ts.sys.readFile(absolute);
    return;
  }
  private dependency(absolute: string) {
    const cached = this.dependencyCache.get(absolute);
    if (cached !== undefined) return cached;
    let allowed = false;
    try {
      const real = fs.realpathSync(absolute);
      allowed = this.dependencyRoots.some((root) => real === root || real.startsWith(`${root}/`));
    } catch {}
    this.dependencyCache.set(absolute, allowed);
    return allowed;
  }
  private entries(absolute: string): FileEntries {
    const relative = path.resolve(absolute) === this.tree.root ? '' : this.relative(absolute);
    if (relative === undefined) return { files: [], directories: [] };
    try {
      const entries = this.tree.list(relative, true).filter((d) => !excludedComponent(d.name) && !d.isSymbolicLink());
      return {
        files: entries.filter((d) => d.isFile()).map((d) => d.name),
        directories: entries.filter((d) => d.isDirectory()).map((d) => d.name),
      };
    } catch {
      return { files: [], directories: [] };
    }
  }
  private directoryExists(absolute: string) {
    const relative = path.resolve(absolute) === this.tree.root ? '' : this.relative(absolute);
    if (relative === undefined) return false;
    const exists = this.isDirectory(relative);
    this.probes?.directories.set(relative, exists);
    return exists;
  }
  private isDirectory(relative: string) {
    try {
      const dir = this.tree.directory(relative, true);
      if (!dir) return false;
      dir.close();
      return true;
    } catch {
      return false;
    }
  }
  private localHost(): ts.ModuleResolutionHost {
    return {
      fileExists: (absolute) => {
        const p = this.relative(absolute);
        return p !== undefined && this.file(p) !== undefined;
      },
      readFile: (absolute) => {
        const p = this.relative(absolute);
        if (p === undefined) return;
        const f = this.file(p);
        return f ? sourceText(f.bytes, p) : undefined;
      },
      directoryExists: (absolute) => this.directoryExists(absolute),
      realpath: (absolute) => absolute,
      useCaseSensitiveFileNames: true,
      getCurrentDirectory: () => this.projectDirectory,
    };
  }
  private aliases(specifier: string) {
    return Object.entries(this.options.paths ?? {}).flatMap(([pattern, targets]) => {
      const [prefix, suffix] = pattern.split('*');
      const star = pattern.includes('*');
      if (star ? !(specifier.startsWith(prefix!) && specifier.endsWith(suffix ?? '')) : specifier !== pattern)
        return [];
      const captured = star ? specifier.slice(prefix!.length, specifier.length - (suffix ?? '').length) : '';
      // Without baseUrl, TypeScript resolves paths beside the config declaring them.
      const declared = Reflect.get(this.options, 'pathsBasePath') as string | undefined;
      const base = this.options.baseUrl ?? declared ?? this.projectDirectory;
      return targets.map((target) => path.resolve(base, target.replace('*', captured)));
    });
  }
  resolve(from: string, specifier: string, style = false): { target: string | null; query: string } {
    const { bare, query } = queryOf(specifier);
    if (bare.includes('\0') || bare.includes('\\')) return graphError(from, 'Invalid literal import');
    if (style && /^(?:data:|https?:|#)/.test(bare)) return { target: null, query };
    const relative = bare.startsWith('.');
    const aliasTargets = this.aliases(bare);
    if (aliasTargets.length && sharedPackage.test(bare))
      return graphError(from, `Local alias shadows shared package: ${specifier}`);
    // Exact asset and style files aren't represented as TS module files.
    let candidates: string[] = [];
    if (relative) candidates = [relativeRef(from, bare)];
    else if (bare.startsWith('/')) {
      const contained = this.relative(bare);
      if (contained) candidates = [contained];
      else if (style) candidates = [safePath(path.posix.join(this.project, bare.slice(1)))];
      else return graphError(from, `Absolute local import leaves worktree: ${bare}`);
    } else if (aliasTargets.length)
      candidates = aliasTargets.map(
        (target) => this.relative(target) ?? graphError(from, `Alias leaves worktree: ${bare}`),
      );
    if (
      style &&
      !relative &&
      !bare.startsWith('/') &&
      !aliasTargets.length &&
      !bare.startsWith('@') &&
      /\.(?:css|svg|png|jpe?g|gif|webp|woff2?|ttf|ico)$/i.test(bare)
    )
      candidates = [relativeRef(from, `./${bare}`)];
    const exact = candidates.filter((candidate) => this.file(candidate) !== undefined);
    if (exact.length > 1) return graphError(from, `Ambiguous alias: ${specifier}`);
    if (exact.length === 1) return { target: exact[0]!, query };
    const resolved = ts.resolveModuleName(
      bare,
      path.join(this.tree.root, from),
      this.options,
      this.localHost(),
    ).resolvedModule;
    if (resolved) {
      const target = this.relative(resolved.resolvedFileName);
      if (!target) return graphError(from, `Resolved edge leaves worktree: ${specifier}`);
      if (sharedPackage.test(bare)) return graphError(from, `Local alias shadows shared package: ${specifier}`);
      return { target, query };
    }
    if (
      relative ||
      aliasTargets.length ||
      bare.startsWith('/') ||
      bare.startsWith('#') ||
      !/^(?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(bare)
    )
      return graphError(from, `Unverified local import: ${specifier}`);
    return { target: null, query };
  }
  private unchanged(probes: Probes) {
    try {
      for (const [relative, revision] of probes.files) if (this.file(relative)?.revision !== revision) return false;
      for (const [relative, exists] of probes.directories) if (this.isDirectory(relative) !== exists) return false;
      return true;
    } catch {
      return false;
    }
  }
  build(canvas: CanvasSource, member: IndexedMember): ScopedGraph {
    if (isAvaloniaMember(member))
      throw new CanvasInputError('InvalidCanvas', member.story.module, 'Avalonia members do not use TS scoped graphs');
    this.configKey ??= hashData([this.project, this.configDigest, this.configDiagnostics]);
    const key = hashData([this.configKey, canvas.path, member.story.module, member.preview, member.variant ?? null]);
    let graph = this.graphs.get(key, (probes) => this.unchanged(probes));
    if (!graph) {
      const probes: Probes = { files: new Map(), directories: new Map(), failed: false };
      this.probes = probes;
      try {
        graph = this.compile(canvas, member);
      } finally {
        this.probes = undefined;
      }
      if (!probes.failed) this.graphs.set(key, graph, probes);
    }
    return { ...graph, graphId: member.graphId, scope: graphScope(member.graphId, 1), revision: 1 };
  }
  private compile(canvas: CanvasSource, member: WebIndexedMember): BuiltGraph {
    const nodes = new Map<string, GraphNode>();
    const diagnostics = [...this.configDiagnostics];
    const descriptor = member.variant;
    const companion = descriptor?.slice(0, -'.variant.tsx'.length);
    let mappings: { from: string; to: string }[] = [];
    let descriptorDigest: string | null = null;
    let complete = false;
    let storyPath = member.story.module,
      previewPath = member.preview;
    try {
      if (descriptor) {
        const snapshot = this.required(descriptor);
        descriptorDigest = snapshot.revision;
        const data = indexVariant(descriptor, sourceText(snapshot.bytes, descriptor));
        mappings = variantMaps(descriptor, data.options).sort((a, b) => a.from.localeCompare(b.from));
        if (this.defaultIncludesDrafts)
          diagnostics.push(issue(descriptor, 'Default production tsconfig must exclude drafts'));
      }
      const byOriginal = new Map(mappings.map((m) => [m.from, m.to]));
      const byReplacement = new Map(mappings.map((m) => [m.to, m.from]));
      const used = new Set<string>();
      for (const map of mappings) {
        this.required(map.from);
        this.required(map.to);
        const role = roleOf(path.join(this.tree.root, map.from));
        if (role === 'other' || role === 'draft' || role === 'test')
          graphError(map.from, 'Replacement requires a verified original logical layer role');
      }
      let total = 0;
      function inheritedRole(tree: Worktree, physical: string, logical: string) {
        if (physical !== logical) return roleOf(path.join(tree.root, logical));
        if (physical.split('/').includes('drafts')) {
          const role = roleOf(path.join(tree.root, physical), true);
          if (role === 'other' || role === 'draft' || role === 'test')
            return graphError(physical, 'Private Variant companion requires an explicit logical layer suffix');
          return role;
        }
        return roleOf(path.join(tree.root, logical));
      }
      const visit = (requested: string, explicitDraft = false): string => {
        if (requested.split('/').includes('drafts')) {
          if (!companion || !requested.startsWith(`${companion}/`) || !explicitDraft)
            return graphError(requested, 'Production or cross-Variant draft import is forbidden');
        }
        const physical = byOriginal.get(requested) ?? requested;
        const logical = byReplacement.get(physical) ?? requested;
        if (byOriginal.has(requested)) used.add(requested);
        if (nodes.has(physical)) return physical;
        const snapshot = this.required(physical),
          kind = kindOf(physical);
        total += snapshot.bytes.byteLength;
        if (nodes.size >= 4096 || total > 32 * 1024 * 1024)
          return graphError(physical, 'Effective graph exceeds bounded local source budget');
        const role = kind === 'code' ? inheritedRole(this.tree, physical, logical) : 'other';
        const node: GraphNode = {
          path: physical,
          logicalPath: logical,
          role,
          kind,
          sha256: snapshot.revision,
          bytes: snapshot.bytes,
          edges: [],
          ...(kind === 'asset' ? {} : { text: sourceText(snapshot.bytes, physical) }),
        };
        nodes.set(physical, node);
        const add = (
          specifier: string,
          kind: GraphEdge['kind'],
          start?: number,
          end?: number,
          at?: { line: number; column: number },
          names: PackageEdge['names'] = 'full',
        ) => {
          try {
            const resolved = this.resolve(
              physical,
              specifier,
              kind === 'css-import' || kind === 'css-url' || kind === 'url',
            );
            const target =
              resolved.target === null ? null : visit(resolved.target, physical.split('/').includes('drafts'));
            node.edges.push({
              module: specifier,
              ...(target === null ? { names } : {}),
              original: resolved.target,
              target,
              query: resolved.query,
              kind,
              ...(start === undefined ? {} : { start }),
              ...(end === undefined ? {} : { end }),
            });
          } catch (error) {
            diagnostics.push(
              issue(physical, error instanceof Error ? error.message : String(error), at?.line, at?.column),
            );
          }
        };
        if (kind === 'code') {
          const source = ts.createSourceFile(physical, node.text!, ts.ScriptTarget.Latest, true);
          const walk = (n: ts.Node) => {
            if (
              (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) &&
              n.moduleSpecifier &&
              ts.isStringLiteral(n.moduleSpecifier)
            )
              add(n.moduleSpecifier.text, 'import', undefined, undefined, location(source, n), importedNames(n));
            else if (
              ts.isImportTypeNode(n) &&
              ts.isLiteralTypeNode(n.argument) &&
              ts.isStringLiteral(n.argument.literal)
            )
              add(n.argument.literal.text, 'import', undefined, undefined, location(source, n), []);
            else if (
              ts.isImportEqualsDeclaration(n) &&
              ts.isExternalModuleReference(n.moduleReference) &&
              n.moduleReference.expression &&
              ts.isStringLiteral(n.moduleReference.expression)
            )
              add(n.moduleReference.expression.text, 'import', undefined, undefined, location(source, n));
            else if (
              ts.isCallExpression(n) &&
              (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(n.expression) && n.expression.text === 'require'))
            ) {
              const arg = n.arguments[0];
              if (arg && ts.isStringLiteral(arg)) add(arg.text, 'import', undefined, undefined, location(source, n));
              else
                diagnostics.push(
                  issue(
                    physical,
                    'Dynamic local edge is not a supported literal',
                    ...(Object.values(location(source, n)) as [number, number]),
                  ),
                );
            } else if (
              ts.isNewExpression(n) &&
              ts.isIdentifier(n.expression) &&
              n.expression.text === 'URL' &&
              n.arguments?.[1]?.getText(source) === 'import.meta.url'
            ) {
              const arg = n.arguments[0];
              if (arg && ts.isStringLiteral(arg))
                add(arg.text, 'url', arg.getStart(source), arg.end, location(source, n));
              else {
                const at = location(source, n);
                diagnostics.push(issue(physical, 'Dynamic local asset URL is unsupported', at.line, at.column));
              }
            } else if (ts.isCallExpression(n) && n.expression.getText(source) === 'import.meta.glob') {
              const at = location(source, n);
              diagnostics.push(
                issue(physical, 'Adopter globs are not part of the verified literal graph', at.line, at.column),
              );
            }
            ts.forEachChild(n, walk);
          };
          walk(source);
        } else if (kind === 'css') {
          const text = node.text!;
          const importRanges: { start: number; end: number }[] = [];
          for (const match of text.matchAll(
            /@import\s+(?:url\(\s*['"]?([^'")\s]+)['"]?\s*\)|['"]([^'"]+)['"])\s*([^;]*);/g,
          )) {
            const start = match.index!,
              end = start + match[0].length;
            importRanges.push({ start, end });
            if (match[3]?.trim())
              diagnostics.push(issue(physical, 'Scoped local CSS import modifiers are unsupported'));
            add(match[1] ?? match[2]!, 'css-import', start, end);
          }
          for (const match of text.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
            const start = match.index!,
              end = start + match[0].length;
            if (importRanges.some((r) => start >= r.start && start < r.end)) continue;
            add(match[2]!.trim(), 'css-url', start, end);
          }
        }
        return physical;
      };
      storyPath = visit(storyPath);
      previewPath = visit(previewPath);
      for (const map of mappings)
        if (!used.has(map.from))
          diagnostics.push(issue(map.from, 'Override is not reached by this scoped Story graph'));
      const verified = new Map<string, VerifiedAuthoringFile>();
      for (const node of nodes.values())
        if (node.kind === 'code')
          verified.set(path.join(this.tree.root, node.path), {
            text: node.text!,
            role: node.role,
            imports: new Map(
              node.edges
                .filter((e) => e.kind === 'import')
                .map((e) => [
                  e.module,
                  e.target && nodes.get(e.target)?.kind === 'code' ? path.join(this.tree.root, e.target) : null,
                ]),
            ),
          });
      complete = diagnostics.length === 0;
      diagnostics.push(
        ...checkAuthoring({
          root: this.tree.root,
          entries: [path.join(this.tree.root, storyPath), path.join(this.tree.root, previewPath)],
          verified,
        }),
      );
    } catch (error) {
      diagnostics.push(
        issue(
          error instanceof CanvasInputError ? error.path : canvas.path,
          error instanceof Error ? error.message : String(error),
        ),
      );
    }
    const digest = hashData([
      this.configDigest,
      mappings,
      descriptorDigest,
      [...nodes.values()]
        .map((n) => [n.path, n.sha256, n.logicalPath, n.role, n.edges])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ]);
    return {
      digest,
      storyPath,
      previewPath,
      nodes,
      mappings,
      diagnostics,
      complete,
    };
  }
  checkTypes(canvas: CanvasSource, member: IndexedMember, graph: ScopedGraph): AuthoringDiagnostic[] {
    if (!graph.complete) return [issue(canvas.path, 'Typecheck unavailable for incomplete effective graph')];
    const fingerprint = hashData([
      graph.digest,
      canvas.source?.sha256 ?? null,
      member.variant,
      member.variant ? this.required(member.variant).revision : null,
      graph.mappings.map((m) => [m.from, this.required(m.from).revision]),
    ]);
    const cached = this.typeCache.get(fingerprint);
    if (cached) return cached;
    const host = ts.createCompilerHost(this.options);
    host.getCurrentDirectory = () => this.projectDirectory;
    host.getDefaultLibLocation = () => this.libDirectory;
    host.getDefaultLibFileName = (options) => path.join(this.libDirectory, ts.getDefaultLibFileName(options));
    const standard = {
      readFile: host.readFile.bind(host),
      fileExists: host.fileExists.bind(host),
      getSourceFile: host.getSourceFile.bind(host),
      directoryExists: host.directoryExists?.bind(host),
      realpath: host.realpath?.bind(host),
    };
    const synthetic = path.join(this.projectDirectory, '.construct-typecheck.ts');
    const compare = graph.mappings
      .map(
        (m, i) =>
          `import * as O${i} from ${JSON.stringify(path.join(this.tree.root, m.from))};import * as R${i} from ${JSON.stringify(path.join(this.tree.root, m.to))};const compatible${i}:typeof O${i}=R${i};void compatible${i};`,
      )
      .join('\n');
    host.readFile = (file) => {
      if (file === synthetic) return compare;
      const relative = this.relative(file);
      if (relative !== undefined) {
        const snapshot = this.file(relative);
        return snapshot ? sourceText(snapshot.bytes, relative) : undefined;
      }
      return this.dependency(file) ? standard.readFile(file) : undefined;
    };
    host.fileExists = (file) =>
      file === synthetic ||
      (this.relative(file) !== undefined
        ? this.file(this.relative(file)!) !== undefined
        : this.dependency(file) && standard.fileExists(file));
    host.getSourceFile = (file, version, onError, shouldCreate) => {
      const relative = this.relative(file);
      if (file === synthetic || relative !== undefined) {
        const text = host.readFile(file);
        return text === undefined ? undefined : ts.createSourceFile(file, text, version, true);
      }
      return this.dependency(file) ? standard.getSourceFile(file, version, onError, shouldCreate) : undefined;
    };
    host.directoryExists = (dir) =>
      this.relative(dir) !== undefined || path.resolve(dir) === this.tree.root
        ? this.directoryExists(dir)
        : this.dependency(dir) && (standard.directoryExists?.(dir) ?? false);
    host.realpath = (file) => (this.relative(file) !== undefined ? file : (standard.realpath?.(file) ?? file));
    host.resolveModuleNames = (names, containing) =>
      names.map((name) => {
        const relative = this.relative(containing),
          node = relative ? graph.nodes.get(relative) : undefined;
        const edge = node?.edges.find((e) => e.kind === 'import' && e.module === name);
        if (edge?.target) {
          const target = graph.nodes.get(edge.target)!;
          if (target.kind === 'code' || target.kind === 'json')
            return { resolvedFileName: path.join(this.tree.root, target.path), extension: ext(target.path) };
        }
        // Construct's classes are nominal types, so all of its packages come
        // from one installation: the worktree's when complete, else the format
        // workspace's. A lone @construct/runtime dependency must not be mixed
        // with the workspace's @construct/core.
        const foreign = relative !== undefined && name.startsWith('@construct/') && !this.ownsConstruct;
        const resolved = foreign
          ? undefined
          : ts.resolveModuleName(name, containing, this.options, host).resolvedModule;
        if (resolved || !sharedPackage.test(name)) return resolved;
        // The renderer serves shared packages from the installed format
        // workspace, so a worktree need not install its own copy.
        for (const modules of this.formatModules) {
          const shared = ts.resolveModuleName(
            name,
            path.join(modules, '../scripts/dev-vite.ts'),
            this.options,
            host,
          ).resolvedModule;
          if (shared) return shared;
        }
        return undefined;
      });
    const roots = [graph.storyPath, graph.previewPath, canvas.path, ...(member.variant ? [member.variant] : [])].map(
      (p) => path.join(this.tree.root, p),
    );
    if (compare) roots.push(synthetic);
    const program = ts.createProgram({ rootNames: [...new Set(roots)], options: this.options, host });
    const diagnostics = ts.getPreEmitDiagnostics(program).map((diag) => {
      const file = diag.file;
      const relative = file ? this.relative(file.fileName) : undefined;
      const at =
        file && diag.start !== undefined ? file.getLineAndCharacterOfPosition(diag.start) : { line: 0, character: 0 };
      return issue(
        file?.fileName === synthetic ? (member.variant ?? canvas.path) : (relative ?? canvas.path),
        ts.flattenDiagnosticMessageText(diag.messageText, ' '),
        at.line + 1,
        at.character + 1,
      );
    });
    this.typeCache.set(fingerprint, diagnostics);
    while (this.typeCache.size > 128) this.typeCache.delete(this.typeCache.keys().next().value!);
    return diagnostics;
  }
}
export function staticGraphChecks(tree: Worktree, canvas: CanvasSource) {
  const compiler = new ScopedGraphCompiler(tree, projectRoot(tree, canvas.path));
  const authoring: AuthoringDiagnostic[] = [],
    types: AuthoringDiagnostic[] = [];
  const digests = new Map<string, string>();
  for (const member of canvas.members) {
    if (member.status !== 'static-only') continue;
    const graph = compiler.build(canvas, member);
    digests.set(member.id, graph.digest);
    authoring.push(...graph.diagnostics);
    types.push(...compiler.checkTypes(canvas, member, graph));
  }
  const unique = (values: AuthoringDiagnostic[]) => [
    ...new Map(values.map((value) => [JSON.stringify(value), value])).values(),
  ];
  return { authoring: unique(authoring), types: unique(types), digests };
}
