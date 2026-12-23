// Packs the adopter-facing packages as compiled ESM with declarations.
// The output depends only on the sources, the locked compiler and the pinned
// Bun (its deflate differs from Node's), so repeated runs produce identical
// bytes. This never publishes anything.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, relative, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import ts from 'typescript';

const workspace = resolve(import.meta.dirname, '..');
const packed = ['construct-runtime', 'construct-core', 'construct-react', 'device-catalogue'] as const;

// Packages whose module identity crosses the adopter's own code are peers: the
// adopter owns the single copy, and no nested React, Effect or Construct can
// appear. Construct's own packages move together, so their range is exact.
const peerRanges: Readonly<Record<string, (pinned: string) => string>> = {
  effect: (pinned) => `^${pinned}`,
  '@effect/atom-react': (pinned) => `^${pinned}`,
  react: () => '^19.0.0',
  'react-dom': () => '^19.0.0',
  // The lifecycle adapter uses Storybook internals and is proven on one version.
  storybook: (pinned) => pinned,
  '@storybook/react': (pinned) => pinned,
};
const optionalPeers: Readonly<Record<string, readonly string[]>> = {
  '@construct/runtime': ['react', '@effect/atom-react'],
};
const bins: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  '@construct/core': {
    'construct-authoring': './dist/authoring-cli.js',
    'construct-stories': './dist/story-check-cli.js',
  },
};
const extraFiles: Readonly<Record<string, readonly string[]>> = { '@construct/core': ['biome.authoring.json'] };

interface Manifest {
  name: string;
  version: string;
  license?: string;
  description?: string;
  sideEffects?: boolean;
  exports: Record<string, string>;
  dependencies?: Record<string, string>;
}
export interface PackedPackage {
  readonly name: string;
  readonly version: string;
  readonly file: string;
  readonly sha256: string;
}

const sorted = (record: Record<string, string>) =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));
function readManifest(directory: string) {
  return JSON.parse(readFileSync(join(workspace, directory, 'package.json'), 'utf8')) as Manifest;
}

export function publishedManifest(source: Manifest, versions: ReadonlyMap<string, string>, license?: string) {
  const dependencies: Record<string, string> = {};
  const peers: Record<string, string> = {};
  for (const [name, pinned] of Object.entries(source.dependencies ?? {})) {
    const own = versions.get(name);
    if (own) peers[name] = own;
    else if (peerRanges[name]) peers[name] = peerRanges[name](pinned);
    else if (/^\d+\.\d+\.\d+$/.test(pinned)) dependencies[name] = pinned;
    else throw new Error(`${source.name}: ${name}@${pinned} is not installable outside the workspace`);
  }
  // Bun asks the registry for every required peer, even one the project already
  // supplies by URL, and these names are not on a registry. Optional peers keep
  // the version constraint without that lookup.
  const optional = [
    ...(optionalPeers[source.name] ?? []),
    ...Object.keys(source.dependencies ?? {}).filter((name) => versions.has(name)),
  ].sort();
  for (const name of optional) if (!peers[name]) throw new Error(`${source.name}: stale optional peer ${name}`);
  const entry = (path: string) => {
    const base = /^\.\/src\/(.+)\.tsx?$/.exec(path)?.[1];
    if (!base) throw new Error(`${source.name}: unsupported export ${path}`);
    return { types: `./dist/${base}.d.ts`, default: `./dist/${base}.js` };
  };
  const extras = extraFiles[source.name] ?? [];
  return {
    name: source.name,
    version: source.version,
    ...(source.description ? { description: source.description } : {}),
    ...((source.license ?? license) ? { license: source.license ?? license } : {}),
    type: 'module',
    ...(source.sideEffects === undefined ? {} : { sideEffects: source.sideEffects }),
    exports: {
      ...Object.fromEntries(Object.entries(source.exports).map(([key, path]) => [key, entry(path)])),
      ...Object.fromEntries(extras.map((file) => [`./${file}`, `./${file}`])),
      './package.json': './package.json',
    },
    ...(bins[source.name] ? { bin: bins[source.name] } : {}),
    files: ['dist', ...extras],
    ...(Object.keys(dependencies).length ? { dependencies: sorted(dependencies) } : {}),
    ...(Object.keys(peers).length ? { peerDependencies: sorted(peers) } : {}),
    ...(optional.length
      ? { peerDependenciesMeta: Object.fromEntries(optional.map((name) => [name, { optional: true }])) }
      : {}),
  };
}

// Sources use extensionless relative specifiers for the workspace bundlers.
// Node's ESM loader (the checker bin, Vitest externals) needs real file names.
function withExtensions(file: string, text: string, files: ReadonlySet<string>) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const edits: { start: number; end: number; value: string }[] = [];
  const visit = (node: ts.Node) => {
    const parent = node.parent;
    const specifier =
      ts.isStringLiteral(node) &&
      (((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node) ||
        (ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword) ||
        (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent)));
    if (specifier && node.text.startsWith('.')) {
      const target = posix.normalize(posix.join(posix.dirname(file), node.text));
      if (!files.has(`${target}.js`)) throw new Error(`${file}: ${node.text} is outside the packed package`);
      edits.push({ start: node.getStart(source) + 1, end: node.end - 1, value: `${node.text}.js` });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return edits.reduceRight((out, e) => out.slice(0, e.start) + e.value + out.slice(e.end), text);
}

function compile(): Map<string, Map<string, string>> {
  const roots = packed.flatMap((directory) =>
    readdirSync(join(workspace, directory, 'src'), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => join(workspace, directory, 'src', file)),
  );
  const config = ts.readConfigFile(join(workspace, 'tsconfig.json'), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, workspace);
  const program = ts.createProgram(roots.sort(), {
    ...options,
    noEmit: false,
    noEmitOnError: true,
    allowImportingTsExtensions: false,
    declaration: true,
    rootDir: workspace,
    outDir: workspace,
    newLine: ts.NewLineKind.LineFeed,
  });
  const outputs = new Map<string, Map<string, string>>(packed.map((directory) => [directory, new Map()]));
  const result = program.emit(undefined, (path, text) => {
    const [directory, src, ...rest] = relative(workspace, path).split(sep);
    const files = directory === undefined ? undefined : outputs.get(directory);
    if (!files || src !== 'src') throw new Error(`Unexpected compiler output: ${path}`);
    files.set(rest.join('/'), text);
  });
  const errors = [...ts.getPreEmitDiagnostics(program), ...result.diagnostics].filter(
    (d) => d.category === ts.DiagnosticCategory.Error,
  );
  if (errors.length || result.emitSkipped)
    throw new Error(
      ts.formatDiagnostics(errors, {
        getCanonicalFileName: (name) => name,
        getCurrentDirectory: () => workspace,
        getNewLine: () => '\n',
      }),
    );
  for (const files of outputs.values()) {
    const names = new Set(files.keys());
    for (const [name, text] of files) files.set(name, withExtensions(name, text, names));
  }
  return outputs;
}

// Plain ustar with fixed metadata: no timestamps, owners or host tar version.
export function tarball(files: ReadonlyMap<string, { data: Buffer; mode: number }>) {
  const blocks: Buffer[] = [];
  for (const [name, { data, mode }] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (Buffer.byteLength(name) > 100) throw new Error(`Archive path is too long: ${name}`);
    const header = Buffer.alloc(512);
    const octal = (value: number, at: number, length: number) =>
      header.write(`${value.toString(8).padStart(length - 1, '0')}\0`, at, 'latin1');
    header.write(name, 0, 'utf8');
    octal(mode, 100, 8);
    octal(0, 108, 8);
    octal(0, 116, 8);
    octal(data.length, 124, 12);
    octal(0, 136, 12);
    header.write('        ', 148, 'latin1');
    header.write('0', 156, 'latin1');
    header.write('ustar\u000000', 257, 'latin1');
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks), { level: 9 });
}

export function packAll(output: string): PackedPackage[] {
  const manifests = new Map(packed.map((directory) => [directory, readManifest(directory)]));
  const versions = new Map([...manifests.values()].map((manifest) => [manifest.name, manifest.version]));
  const root = JSON.parse(readFileSync(resolve(workspace, '../package.json'), 'utf8')) as { license?: string };
  const licenseFile = resolve(workspace, '../LICENSE');
  const compiled = compile();
  mkdirSync(output, { recursive: true });
  const results = packed.map((directory): PackedPackage => {
    const manifest = manifests.get(directory)!;
    const published = publishedManifest(manifest, versions, root.license);
    const executable = new Set(Object.values(bins[manifest.name] ?? {}).map((path) => path.slice(2)));
    const files = new Map<string, { data: Buffer; mode: number }>();
    const add = (path: string, data: string | Buffer) =>
      files.set(`package/${path}`, { data: Buffer.from(data), mode: executable.has(path) ? 0o755 : 0o644 });
    add('package.json', `${JSON.stringify(published, null, 2)}\n`);
    if (existsSync(licenseFile)) add('LICENSE', readFileSync(licenseFile));
    for (const file of extraFiles[manifest.name] ?? []) add(file, readFileSync(join(workspace, file)));
    for (const [path, text] of compiled.get(directory)!) add(`dist/${path}`, text);
    const bytes = tarball(files);
    const file = `${manifest.name.slice(1).replace('/', '-')}-${manifest.version}.tgz`;
    writeFileSync(join(output, file), bytes);
    return {
      name: manifest.name,
      version: manifest.version,
      file,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  });
  writeFileSync(join(output, 'SHA256SUMS'), results.map(({ sha256, file }) => `${sha256}  ${file}\n`).join(''));
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2);
  if (args.length > 1 || args[0]?.startsWith('-')) throw new Error('Usage: bun scripts/pack.ts [output directory]');
  const output = resolve(args[0] ?? 'dist/packages');
  // A second compile and archive must agree before anything is reported.
  const again = mkdtempSync(join(tmpdir(), 'construct-pack-'));
  try {
    const results = packAll(output);
    const repeated = packAll(again);
    for (const [i, result] of results.entries())
      if (repeated[i]?.sha256 !== result.sha256) throw new Error(`Not reproducible: ${result.file}`);
    console.log(`Packed into ${output}`);
    for (const { sha256, file } of results) console.log(`${sha256}  ${file}`);
  } finally {
    rmSync(again, { recursive: true, force: true });
  }
}
