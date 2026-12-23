import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

export type AuthoringRole =
  | 'domain'
  | 'service'
  | 'model'
  | 'connector'
  | 'view'
  | 'frame'
  | 'fixture'
  | 'live'
  | 'runtime'
  | 'entry'
  | 'story'
  | 'canvas'
  | 'test'
  | 'draft'
  | 'other';
type Role = AuthoringRole;
export interface AuthoringDiagnostic {
  path: string;
  line: number;
  column: number;
  message: string;
  // The intended way to write it. Not part of a baseline's identity, so the
  // wording can improve without invalidating committed baselines.
  hint?: string;
}
export interface AuthoringReport {
  diagnostics: AuthoringDiagnostic[];
  // Component files whose name declares no layer: nothing checks their role.
  unlayered: string[];
  excluded: { path: string; files: number }[];
  // Service declarations whose key is not a static string: they are not
  // compared with the others.
  computedServiceKeys: { path: string; line: number }[];
}
export interface AuthoringOptions {
  root: string;
  // Files or directories below the root whose content is not checked. Imports
  // of them count as package imports unless their name declares a layer.
  exclude?: readonly string[];
  entries?: readonly string[];
  tsconfig?: string;
  // P2 supplies the verified effective graph: no raw filesystem resolution
  // or draft-role exemption in this mode.
  verified?: ReadonlyMap<string, VerifiedAuthoringFile>;
}
export interface VerifiedAuthoringFile {
  text: string;
  role: AuthoringRole;
  imports: ReadonlyMap<string, string | null>;
}
const codeFile = /\.(?:[cm]?[jt]sx?|vue|svelte)$/;
const framework =
  /^(?:react(?:-dom)?(?:\/|$)|@effect\/atom-(?:react|vue|solid)(?:\/|$)|@mui\/|vue(?:\/|$)|svelte(?:\/|$)|solid-js(?:\/|$)|@construct\/react(?:\/|$)|@construct\/runtime\/react$|@storybook\/)/;
const viewLibrary =
  /^(?:effect(?:\/|$)|@effect\/|@construct\/(?:core|runtime|react)(?:\/|$)|axios(?:\/|$)|ky(?:\/|$)|zustand(?:\/|$)|redux(?:\/|$)|@reduxjs\/)/;
// @construct/core re-exports the runtime helpers; either entry is the same
// binding, so every rule about them must match both.
const runtimeModules = ['@construct/core', '@construct/runtime'] as const;
const fixtureModules = ['@construct/core'] as const;
// Imports that a bundler handles as data are not edges of the code graph.
const dataFile =
  /\.(?:css|s[ac]ss|less|svg|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp[34]|webm|ogg|wav|pdf|txt|md|wasm|json)$/i;
// Rejected in a Frame in addition; Views keep their published list.
const stateLibrary =
  /^(?:@tanstack\/[a-z-]*(?:query|store)[a-z-]*|swr|jotai|mobx[a-z-]*|recoil|valtio|xstate|@xstate\/)/;
const forbiddenGlobals = new Set(['fetch', 'WebSocket', 'EventSource', 'localStorage', 'sessionStorage']);
const frameGlobals = new Set([
  ...forbiddenGlobals,
  'XMLHttpRequest',
  'indexedDB',
  'sendBeacon',
  'cookieStore',
  'BroadcastChannel',
]);
// Vocabulary of DOM state: what a browser element is doing, not what the
// application knows. Matched at the start of each word of a name, so that
// "dragOffset" passes and "playbackTime" does not.
const domWord =
  /^(?:open|focus|ime$|compos|hover|anchor|expand|collaps|press|clos|mount|visib|present|enter|entr|exit|phase|transition|animat|settl|drag|swip|gestur|pointer|touch|pinch|zoom|scal|pan$|panning$|offset|position|translat|velocity|scroll|overflow|detent|snap|size|width|height|rect|bounds|inset|measur|layout|viewport|keyboard|orientation|depth|stack|topmost|portal|container|element|node$|ref$)/;
const isDomState = (name: string) =>
  name
    .split(/(?=[A-Z])|[_$\d]+/)
    .filter(Boolean)
    .some((word) => domWord.test(word.toLowerCase()));
const uiState = /(?:open|focus|ime|compos|hover|anchor|expanded|pressed)/i;
const allowed: Partial<Record<Role, readonly Role[]>> = {
  domain: ['domain'],
  service: ['domain'],
  model: ['domain', 'service', 'runtime'],
  connector: ['model', 'view', 'frame', 'domain'],
  view: ['view', 'domain'],
  frame: ['frame', 'view', 'domain'],
  fixture: ['domain', 'service'],
  live: ['domain', 'service'],
  runtime: ['domain', 'service'],
};
// Effect modules whose Service (or Reference) takes the Context key itself.
const keyedModules = new Set([
  'Context',
  'LayerMap',
  'LayerRef',
  'AtomRpc',
  'AtomHttpApi',
  'RpcMiddleware',
  'HttpApiMiddleware',
  'GraphQLMiddleware',
]);
const slotHint =
  'Take the other Connector as a slot prop (ReactNode). The composition root, or the render of a Scene, passes it in.';
const frameHint =
  'State that the application needs, such as which sheet is open or which tab is selected, belongs in a Model and reaches the Frame as props with callbacks. A Frame keeps only DOM state, such as the drag offset or the measured height.';
const isFrameHint =
  'A component that owns focus, gestures, measurement, a portal or React context is a Frame: *.frame.tsx.';
const hints: Partial<Record<Role, Partial<Record<Role, string>>>> = {
  model: {
    model:
      "Read the other feature's Service from this Model, or read both Models in the Connector. State that two features share belongs in a Service.",
  },
  connector: { connector: slotHint },
  view: {
    connector: slotHint,
    frame:
      'A View stays a pure function of its props. Let the Connector place this View in a slot of the Frame, or make the outer component a Frame.',
  },
  frame: {
    connector: slotHint,
    model: frameHint,
    service: frameHint,
    runtime: frameHint,
    live: frameHint,
    fixture: frameHint,
  },
  fixture: {
    fixture: 'Keep one Fixture per feature and combine them in the story or test with mergeFixtures.',
  },
};
const componentFile = /\.(?:[jt]sx|vue|svelte)$/;
export function roleOf(file: string, logicalDraft = false): Role {
  const name = file.split(sep).join('/');
  if (!logicalDraft && name.includes('/drafts/')) return 'draft';
  if (/\.(?:test|spec|case)\.[cm]?[jt]sx?$/.test(name) || name.includes('/tests/')) return 'test';
  if (/\.stories\.[cm]?[jt]sx?$/.test(name) || name.includes('/.storybook/preview.')) return 'story';
  if (/\.canvas\.ts$/.test(name)) return 'canvas';
  if (/\/app-runtime\.[cm]?[jt]s$/.test(name)) return 'runtime';
  if (/(?:\/main\.|\.entry\.|\/app-entry\.)[cm]?[jt]sx?$/.test(name)) return 'entry';
  const suffix = /\.(domain|service|model|connector|view|frame|fixtures|live)\.(?:[cm]?[jt]sx?|vue|svelte)$/.exec(
    name,
  )?.[1];
  return suffix === 'fixtures' ? 'fixture' : ((suffix as Role | undefined) ?? 'other');
}
export function authoringFiles(root: string): string[] {
  // Directory order is filesystem-dependent, and the reported edge of an import
  // cycle follows visit order; sort so every machine reports the same one.
  const items = readdirSync(root, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  return items.flatMap((item) => {
    if (['node_modules', 'dist', 'artifacts', '.git', 'drafts', '.vitest'].includes(item.name)) return [];
    const path = resolve(root, item.name);
    return item.isDirectory() ? authoringFiles(path) : codeFile.test(path) && !path.endsWith('.d.ts') ? [path] : [];
  });
}
function componentScript(source: string, path: string) {
  if (!/\.(vue|svelte)$/.test(path)) return source;
  // Preserve source line/column coordinates while parsing only script blocks.
  const chars: string[] = source.split('').map((c) => (c === '\n' || c === '\r' ? c : ' '));
  for (const match of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const content = match[2] ?? '',
      start = (match.index ?? 0) + match[0].indexOf('>') + 1;
    for (let i = 0; i < content.length; i++) chars[start + i] = content[i]!;
    // A script src is still an edge; external script modules are not opaque.
    const src = /\bsrc\s*=\s*["']([^"']+)["']/.exec(match[1] ?? '')?.[1];
    if (src) {
      const statement = `import "${src}";`;
      const at = match.index ?? 0;
      for (let i = 0; i < statement.length; i++) chars[at + i] = statement[i]!;
    }
  }
  return chars.join('');
}
type Binding = { module: string; imported: string; typeOnly: boolean };
type Edge = { module: string; target?: string; typeOnly: boolean; node: ts.Node; bindings: readonly string[] };
type FileNode = { path: string; role: Role; source: ts.SourceFile; edges: Edge[]; bindings: Map<string, Binding> };
function walk(node: ts.Node, visit: (node: ts.Node) => void) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}
function propertyName(node: ts.PropertyName | undefined) {
  return node && (ts.isIdentifier(node) || ts.isStringLiteral(node)) ? node.text : undefined;
}
function property(object: ts.ObjectLiteralExpression, name: string) {
  return object.properties.find(
    (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && propertyName(p.name) === name,
  )?.initializer;
}
function contains(node: ts.Node | undefined, predicate: (node: ts.Node) => boolean) {
  if (!node) return false;
  let result = false;
  walk(node, (n) => {
    if (predicate(n)) result = true;
  });
  return result;
}
function importedName(file: FileNode, expression: ts.Expression) {
  if (ts.isIdentifier(expression)) {
    const binding = file.bindings.get(expression.text);
    return binding ? { module: binding.module, name: binding.imported } : undefined;
  }
  if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)) {
    const binding = file.bindings.get(expression.expression.text);
    if (binding && (binding.imported === '*' || binding.imported === 'default'))
      return { module: binding.module, name: expression.name.text };
  }
  return undefined;
}
function callOf(file: FileNode, node: ts.Node, modules: readonly string[], names: readonly string[]) {
  if (!ts.isCallExpression(node)) return false;
  const name = importedName(file, node.expression);
  return !!name && modules.includes(name.module) && names.includes(name.name);
}

export function checkAuthoring(options: AuthoringOptions): AuthoringDiagnostic[] {
  return inspectAuthoring(options).diagnostics;
}
export function inspectAuthoring(options: AuthoringOptions): AuthoringReport {
  const root = resolve(options.root);
  const within = (file: string, directory: string) => file === directory || file.startsWith(directory + sep);
  const exclusions = (options.exclude ?? []).map((path) => resolve(root, path));
  const isExcluded = (file: string) => exclusions.some((path) => within(file, path));
  const diagnostics: AuthoringDiagnostic[] = [];
  const dedup = new Set<string>();
  const graph = new Map<string, FileNode>();
  // Classify by the path below the root: a checkout under some `tests/` or
  // `drafts/` directory must not change the role of every file in it.
  const pathRole = (file: string) => roleOf(`/${relative(root, file)}`);
  // With `--root src`, Storybook's configuration is beside the root. It is the
  // one local module outside it that stories and tests legitimately import.
  const isStorybookConfig = (file: string) => dirname(file).split(sep).includes('.storybook');
  const roleFor = (file: string) =>
    options.verified?.get(file)?.role ?? (!within(file, root) && isStorybookConfig(file) ? 'story' : pathRole(file));
  const compiler: ts.CompilerOptions = {
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    module: ts.ModuleKind.ESNext,
    jsx: ts.JsxEmit.ReactJSX,
    allowJs: true,
  };
  if (options.tsconfig) {
    const path = resolve(options.tsconfig);
    const json = ts.readConfigFile(path, ts.sys.readFile);
    if (json.error) throw new Error(ts.flattenDiagnosticMessageText(json.error.messageText, '\n'));
    Object.assign(compiler, ts.parseJsonConfigFileContent(json.config, ts.sys, dirname(path)).options);
  }
  function report(file: FileNode, node: ts.Node, message: string, hint?: string) {
    const { line, character } = file.source.getLineAndCharacterOfPosition(node.getStart(file.source));
    const diagnostic = {
      path: relative(root, file.path).split(sep).join('/'),
      line: line + 1,
      column: character + 1,
      message,
      ...(hint ? { hint } : {}),
    };
    const key = JSON.stringify(diagnostic);
    if (!dedup.has(key)) {
      dedup.add(key);
      diagnostics.push(diagnostic);
    }
  }
  function localTarget(specifier: string, from: FileNode, node: ts.Node): string | undefined {
    if (options.verified) {
      const verified = options.verified.get(from.path);
      if (!verified?.imports.has(specifier)) {
        report(from, node, `Unverified effective graph edge: ${specifier}`);
        return;
      }
      return verified.imports.get(specifier) ?? undefined;
    }
    const query = specifier.indexOf('?', 1);
    const module = query === -1 ? specifier : specifier.slice(0, query);
    if (dataFile.test(module)) return;
    const relativeImport = module.startsWith('.');
    const exact = relativeImport ? resolve(dirname(from.path), module) : undefined;
    // TypeScript resolves normal aliases. Its extension handling does not
    // load component script blocks, so explicitly recognize aliased
    // .vue/.svelte files as local source rather than opaque packages.
    const aliasComponents = Object.entries(compiler.paths ?? {}).flatMap(([pattern, paths]) => {
      const star = pattern.indexOf('*');
      const captured =
        star === -1
          ? module === pattern
            ? ''
            : undefined
          : module.startsWith(pattern.slice(0, star)) && module.endsWith(pattern.slice(star + 1))
            ? module.slice(star, module.length - (pattern.length - star - 1))
            : undefined;
      if (captured === undefined) return [];
      return paths
        .map((path) =>
          resolve(
            compiler.baseUrl ?? (options.tsconfig ? dirname(resolve(options.tsconfig)) : root),
            path.replace('*', captured),
          ),
        )
        .filter((path) => /\.(vue|svelte)$/.test(path) && existsSync(path));
    });
    const known = exact && codeFile.test(exact) && existsSync(exact) ? exact : aliasComponents[0];
    const resolved = known ? undefined : ts.resolveModuleName(module, from.path, compiler, ts.sys).resolvedModule;
    const target = known ?? resolved?.resolvedFileName;
    if (target) {
      const path = resolve(target);
      const installed = path.includes(`${sep}node_modules${sep}`);
      // Declarations carry no code, however they are imported.
      if (/\.d\.[cm]?ts$/.test(path) && !installed) return;
      if (within(path, root) && !installed) return isExcluded(path) && pathRole(path) === 'other' ? undefined : path;
      // The spelling must not decide: an alias (tsconfig paths or package
      // imports) reaches the same file as a relative path. A linked workspace
      // package is an external import, as any other package.
      if (!relativeImport && (installed || resolved?.isExternalLibraryImport)) return;
      if (!installed && isStorybookConfig(path)) return path;
      report(from, node, `Local code import leaves checked authoring root: ${module}`);
      return;
    }
    const aliased = Object.keys(compiler.paths ?? {}).some((pattern) =>
      pattern.includes('*') ? module.startsWith(pattern.split('*')[0]!) : module === pattern,
    );
    if (relativeImport || aliased) report(from, node, `Unresolved local import: ${module}`);
    return;
  }
  function read(path: string): FileNode {
    const old = graph.get(path);
    if (old) return old;
    const checked = options.verified?.get(path);
    if (options.verified && !checked) throw new Error(`Unverified effective source: ${path}`);
    const text = componentScript(checked?.text ?? readFileSync(path, 'utf8'), path);
    const source = ts.createSourceFile(
      path,
      text,
      ts.ScriptTarget.Latest,
      true,
      /(tsx|jsx)$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const file: FileNode = { path, role: roleFor(path), source, edges: [], bindings: new Map() };
    graph.set(path, file);
    const parse = (source as ts.SourceFile & { parseDiagnostics?: readonly ts.DiagnosticWithLocation[] })
      .parseDiagnostics;
    if (parse?.length)
      report(
        file,
        source,
        `Cannot parse authoring source: ${ts.flattenDiagnosticMessageText(parse[0]!.messageText, ' ')}`,
      );
    function edge(module: string, typeOnly: boolean, node: ts.Node, bindings: readonly string[] = []) {
      file.edges.push({ module, target: localTarget(module, file, node), typeOnly, node, bindings });
    }
    walk(source, (node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const module = node.moduleSpecifier.text,
          clause = node.importClause;
        const names: string[] = [];
        if (clause?.name) {
          file.bindings.set(clause.name.text, { module, imported: 'default', typeOnly: clause.isTypeOnly });
          names.push('default');
        }
        const named = clause?.namedBindings;
        if (named && ts.isNamespaceImport(named)) {
          file.bindings.set(named.name.text, { module, imported: '*', typeOnly: clause?.isTypeOnly ?? false });
          names.push('*');
        } else if (named && ts.isNamedImports(named)) {
          for (const item of named.elements) {
            const imported = item.propertyName?.text ?? item.name.text;
            file.bindings.set(item.name.text, { module, imported, typeOnly: !!clause?.isTypeOnly || item.isTypeOnly });
            names.push(imported);
          }
        }
        const only =
          !!clause?.isTypeOnly ||
          (!clause?.name &&
            !!named &&
            ts.isNamedImports(named) &&
            named.elements.length > 0 &&
            named.elements.every((i) => i.isTypeOnly));
        edge(module, only, node, names);
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const only =
          node.isTypeOnly ||
          !!(
            node.exportClause &&
            ts.isNamedExports(node.exportClause) &&
            node.exportClause.elements.length &&
            node.exportClause.elements.every((x) => x.isTypeOnly)
          );
        edge(node.moduleSpecifier.text, only, node);
      } else if (
        ts.isImportTypeNode(node) &&
        ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteral(node.argument.literal)
      ) {
        edge(node.argument.literal.text, true, node);
      } else if (
        ts.isImportEqualsDeclaration(node) &&
        ts.isExternalModuleReference(node.moduleReference) &&
        node.moduleReference.expression &&
        ts.isStringLiteral(node.moduleReference.expression)
      ) {
        edge(node.moduleReference.expression.text, node.isTypeOnly, node);
      } else if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
      ) {
        const arg = node.arguments[0];
        if (arg && ts.isStringLiteral(arg)) edge(arg.text, false, node);
        else report(file, node, 'Dynamic import/require cannot be verified by the authoring graph');
      }
    });
    // Follow local aliases of imported APIs as well as import-as names.
    // This keeps namespace/member aliases from bypassing source checks.
    walk(source, (node) => {
      if (!ts.isVariableDeclaration(node) || !node.initializer) return;
      const imported = importedName(file, node.initializer);
      if (!imported) return;
      if (ts.isIdentifier(node.name))
        file.bindings.set(node.name.text, { module: imported.module, imported: imported.name, typeOnly: false });
      else if (ts.isObjectBindingPattern(node.name) && (imported.name === '*' || imported.name === 'default')) {
        for (const element of node.name.elements) {
          if (ts.isIdentifier(element.name)) {
            const name =
              element.propertyName && ts.isIdentifier(element.propertyName)
                ? element.propertyName.text
                : element.name.text;
            file.bindings.set(element.name.text, { module: imported.module, imported: name, typeOnly: false });
          }
        }
      }
    });
    for (const edge of file.edges)
      if (
        edge.target &&
        (options.verified ||
          (within(edge.target, root) && !isExcluded(edge.target) && pathRole(edge.target) !== 'draft'))
      )
        read(edge.target);
    return file;
  }
  const files = (options.entries ?? authoringFiles(root)).map((entry) => resolve(entry));
  const checkedFiles = files.filter((file) => !isExcluded(file));
  for (const file of checkedFiles) read(file);

  function externalRule(role: Role, file: FileNode, edge: Edge) {
    if (['domain', 'service', 'model'].includes(role) && framework.test(edge.module))
      report(file, edge.node, `${role} cannot import UI framework/binding: ${edge.module}`);
    if (role === 'view' && viewLibrary.test(edge.module))
      report(file, edge.node, `View cannot import runtime/data/state library: ${edge.module}`);
    if (role === 'frame' && (viewLibrary.test(edge.module) || stateLibrary.test(edge.module)))
      report(file, edge.node, `Frame cannot import runtime/data/state library: ${edge.module}`, frameHint);
  }
  // The name that a hook result is bound to, for the naming rules.
  function stateName(node: ts.CallExpression) {
    const { name } = ts.isVariableDeclaration(node.parent) ? node.parent : {};
    const first = name && ts.isArrayBindingPattern(name) ? name.elements[0] : undefined;
    if (first && ts.isBindingElement(first) && ts.isIdentifier(first.name)) return first.name.text;
    return name && ts.isIdentifier(name) ? name.text : '';
  }
  function frameSyntax(file: FileNode) {
    const global = (node: ts.Node, name: string) =>
      report(file, node, `Frame network or storage global: ${name}`, frameHint);
    walk(file.source, (node) => {
      if (ts.isIdentifier(node) && frameGlobals.has(node.text)) global(node, node.text);
      if (
        ts.isElementAccessExpression(node) &&
        ts.isStringLiteral(node.argumentExpression) &&
        frameGlobals.has(node.argumentExpression.text)
      )
        global(node, node.argumentExpression.text);
      if (
        ts.isPropertyAccessExpression(node) &&
        ((node.name.text === 'cookie' && /(?:^|\.)document$/.test(node.expression.getText(file.source))) ||
          /^(?:(?:window|globalThis|self)\.)?caches$/.test(node.expression.getText(file.source)))
      )
        global(node, node.getText(file.source));
      if (!ts.isCallExpression(node)) return;
      const hook = importedName(file, node.expression);
      if (hook?.module === 'react-dom' && /^use/.test(hook.name))
        report(file, node, `Frame cannot use application action hook: ${hook.name}`, frameHint);
      if (hook?.module !== 'react' || !/^use(?:[A-Z]|$)/.test(hook.name)) return;
      if (['useState', 'useReducer', 'useSyncExternalStore'].includes(hook.name)) {
        if (!isDomState(stateName(node)))
          report(file, node, `Frame ${hook.name} must be named after the DOM state it holds`, frameHint);
      } else if (hook.name === 'use')
        report(file, node, 'Frame reads context with useContext; use() can also read a data promise');
      else if (['useActionState', 'useOptimistic'].includes(hook.name))
        report(file, node, `Frame cannot use application action hook: ${hook.name}`, frameHint);
    });
  }
  function viewSyntax(file: FileNode) {
    walk(file.source, (node) => {
      // The render-prop form and class form of useContext. Destructuring covers
      // `const { Consumer } = Context`.
      if (
        (ts.isPropertyAccessExpression(node) &&
          node.name.text === 'Consumer' &&
          !ts.isJsxClosingElement(node.parent)) ||
        (ts.isElementAccessExpression(node) &&
          ts.isStringLiteral(node.argumentExpression) &&
          node.argumentExpression.text === 'Consumer') ||
        (ts.isBindingElement(node) &&
          ts.isObjectBindingPattern(node.parent) &&
          (node.propertyName ?? node.name).getText(file.source) === 'Consumer')
      )
        report(file, node, 'View cannot read React context: Context.Consumer', isFrameHint);
      if (
        (ts.isPropertyDeclaration(node) && propertyName(node.name) === 'contextType') ||
        (ts.isPropertyAccessExpression(node) && node.name.text === 'contextType')
      )
        report(file, node, 'View cannot read React context: contextType', isFrameHint);
      if (ts.isIdentifier(node) && forbiddenGlobals.has(node.text))
        report(file, node, `View side-effect global: ${node.text}`);
      if (
        ts.isElementAccessExpression(node) &&
        ts.isStringLiteral(node.argumentExpression) &&
        forbiddenGlobals.has(node.argumentExpression.text)
      )
        report(file, node, `View side-effect global: ${node.argumentExpression.text}`);
      if (!ts.isCallExpression(node)) return;
      const hook = importedName(file, node.expression);
      if (hook?.module !== 'react' || !hook.name.startsWith('use')) return;
      if (hook.name === 'useState') {
        const declaration = node.parent;
        const first =
          ts.isVariableDeclaration(declaration) && ts.isArrayBindingPattern(declaration.name)
            ? declaration.name.elements[0]
            : undefined;
        const state = first && ts.isBindingElement(first) && ts.isIdentifier(first.name) ? first.name.text : '';
        if (!uiState.test(state))
          report(
            file,
            node,
            'View useState must be named ephemeral open/focus/IME/observer UI state, not domain state',
          );
      } else if (['useRef', 'useId', 'useMemo', 'useCallback'].includes(hook.name)) {
        // Presentational local values only; imports and globals are still checked.
      } else if (['useEffect', 'useLayoutEffect'].includes(hook.name)) {
        if (
          !contains(
            node.arguments[0],
            (n) =>
              ts.isIdentifier(n) && ['ResizeObserver', 'IntersectionObserver', 'MutationObserver'].includes(n.text),
          ) ||
          contains(node.arguments[0], (n) => ts.isAwaitExpression(n))
        )
          report(file, node, 'View effects are limited to local DOM observers', isFrameHint);
      } else report(file, node, `View cannot use framework state/effect hook: ${hook.name}`, isFrameHint);
    });
  }
  function rawLayerSyntax(file: FileNode, role: 'fixture' | 'model') {
    for (const edge of file.edges) {
      if (
        !edge.typeOnly &&
        (edge.module === 'effect/Layer' || (edge.module === 'effect' && edge.bindings.includes('Layer')))
      )
        report(file, edge.node, `${role} cannot import raw Layer construction`);
      if (
        !edge.typeOnly &&
        edge.module === 'effect/Effect' &&
        edge.bindings.some((name) => /^(provide|run)/.test(name))
      )
        report(file, edge.node, `${role} cannot import hidden runtime/provision operations`);
    }
    walk(file.source, (node) => {
      if (ts.isPropertyAccessExpression(node)) {
        const member = node.name.text;
        const base = node.expression;
        const imported = ts.isExpression(base) ? importedName(file, base) : undefined;
        if (imported?.module === 'effect' && imported.name === 'Layer')
          report(file, node, `${role} cannot construct hidden Layers`);
        if (imported?.module === 'effect' && imported.name === 'Effect' && /^(provide|run)/.test(member))
          report(file, node, `${role} cannot run/provide a hidden runtime or Layer`);
        if (ts.isIdentifier(base) && file.bindings.get(base.text)?.module === 'effect' && member === 'Layer')
          report(file, node, `${role} cannot access raw Layer namespace`);
        if (
          role === 'model' &&
          member === 'runtime' &&
          imported?.module === 'effect/reactivity' &&
          imported.name === 'Atom'
        )
          report(file, node, 'Model cannot create another AtomRuntime');
      }
      if (role === 'model' && callOf(file, node, runtimeModules, ['defineAppRuntime']))
        report(file, node, 'Model cannot bind its own AppRuntime');
      if (role === 'model' && ts.isCallExpression(node)) {
        const called = importedName(file, node.expression);
        if (called?.module.endsWith('/Atom') && called.name === 'runtime')
          report(file, node, 'Model cannot create another AtomRuntime');
      }
      if (
        role === 'model' &&
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'atom'
      ) {
        const receiver = node.expression.expression;
        if (
          componentRoles(file, receiver).includes('runtime') &&
          !contains(node.arguments[0], (n) => callOf(file, n, runtimeModules, ['tracked', 'trackedStream']))
        )
          report(file, node, 'Effectful Model atoms must use the tracked boundary');
      }
      if (role === 'model' && ts.isCallExpression(node)) {
        const target = ts.isCallExpression(node.expression) ? node.expression.expression : node.expression;
        if (ts.isPropertyAccessExpression(target) && target.name.text === 'fn') {
          const owner = importedName(file, target.expression);
          if (owner?.module === 'effect/reactivity' && owner.name === 'Atom')
            report(file, node, 'Effectful Model atoms must use the shared AppRuntime');
          if (
            componentRoles(file, target.expression).includes('runtime') &&
            node.arguments.length > 0 &&
            !contains(node.arguments[0], (n) => callOf(file, n, runtimeModules, ['tracked', 'trackedStream']))
          )
            report(file, node, 'Effectful Model functions must use the tracked boundary');
        }
      }
      if (
        role === 'model' &&
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'make'
      ) {
        const base = importedName(file, node.expression.expression);
        if (
          base?.module === 'effect/reactivity' &&
          base.name === 'Atom' &&
          contains(node.arguments[0], (n) => {
            if (!ts.isIdentifier(n) && !ts.isPropertyAccessExpression(n)) return false;
            const imported = importedName(file, n);
            return imported?.module === 'effect' && ['Effect', 'Stream'].includes(imported.name);
          })
        )
          report(file, node, 'Effectful Model atoms must use the shared AppRuntime');
      }
    });
  }
  function checkCollapsed(origin: FileNode, file: FileNode, typeOnly: boolean, seen: Set<string>) {
    const key = `${file.path}:${typeOnly}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (origin.role === 'view') viewSyntax(file);
    if (origin.role === 'frame') frameSyntax(file);
    if (origin.role === 'model') rawLayerSyntax(file, 'model');
    for (const edge of file.edges) {
      externalRule(origin.role, file, edge);
      if (!edge.target) continue;
      const target = graph.get(edge.target),
        role = target?.role ?? roleFor(edge.target);
      const only = typeOnly || edge.typeOnly;
      if (role === 'other' && target) {
        checkCollapsed(origin, target, only, seen);
        continue;
      }
      const rules = allowed[origin.role];
      const typesOnly = (origin.role === 'view' || origin.role === 'frame') && role === 'domain';
      if (rules && (!rules.includes(role) || (typesOnly && !only)))
        report(
          file,
          edge.node,
          `${origin.role} cannot import ${role}${typesOnly ? ' values' : ''}: ${edge.module} (from ${relative(root, origin.path)})`,
          hints[origin.role]?.[role],
        );
    }
  }
  function fixtureBoundary(file: FileNode, seen: Set<string>) {
    if (seen.has(file.path)) return;
    seen.add(file.path);
    rawLayerSyntax(file, 'fixture');
    for (const edge of file.edges)
      if (edge.target && graph.has(edge.target)) fixtureBoundary(graph.get(edge.target)!, seen);
  }
  function componentRoles(file: FileNode, expression: ts.Expression): Role[] {
    if (!ts.isIdentifier(expression)) return [];
    const binding = file.bindings.get(expression.text);
    if (!binding) return [];
    const edge = file.edges.find((e) => e.module === binding.module && e.target);
    if (!edge?.target) return [];
    const roles = new Set<Role>(),
      seen = new Set<string>();
    function visit(path: string) {
      if (seen.has(path)) return;
      seen.add(path);
      const target = graph.get(path),
        role = target?.role ?? roleFor(path);
      if (role !== 'other') {
        roles.add(role);
        return;
      }
      for (const e of target?.edges ?? []) if (e.target) visit(e.target);
    }
    visit(edge.target);
    return [...roles];
  }
  function checkScenes(file: FileNode) {
    const stories = new Map<
      string,
      { scene: boolean; helper: boolean; render?: ts.Expression; component?: ts.Expression }
    >();
    let metaComponent: ts.Expression | undefined;
    for (const statement of file.source.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const variable of statement.declarationList.declarations) {
        const value = variable.initializer;
        if (
          !value ||
          !ts.isCallExpression(value) ||
          !ts.isPropertyAccessExpression(value.expression) ||
          !ts.isIdentifier(variable.name)
        )
          continue;
        const arg = value.arguments[0];
        if (!arg || !ts.isObjectLiteralExpression(arg)) continue;
        const method = value.expression.name.text;
        if (method === 'meta') {
          metaComponent = property(arg, 'component');
          continue;
        }
        if (method !== 'story' && method !== 'extend') continue;
        const receiver = value.expression.expression;
        const prior = method === 'extend' && ts.isIdentifier(receiver) ? stories.get(receiver.text) : undefined;
        const helper = arg.properties.some(
          (p) => ts.isSpreadAssignment(p) && callOf(file, p.expression, fixtureModules, ['scene']),
        );
        const tags = property(arg, 'tags');
        if (tags && (!ts.isArrayLiteralExpression(tags) || tags.elements.some((n) => !ts.isStringLiteral(n))))
          report(file, tags, 'Story tags must be literal so Scene requirements can be verified');
        const tagged = contains(tags, (n) => ts.isStringLiteral(n) && n.text === 'scene');
        const current = {
          scene: helper || tagged || !!prior?.scene,
          helper: helper || !!prior?.helper,
          render: property(arg, 'render') ?? prior?.render,
          component: prior?.component ?? metaComponent,
        };
        stories.set(variable.name.text, current);
        if (!current.scene) continue;
        if (!current.helper) report(file, arg, 'Scene tag requires the typed scene() helper');
        if (current.render) {
          let components = 0;
          const visit = (n: ts.Node, inFrame: boolean) => {
            let inside = inFrame;
            if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
              const opening = ts.isJsxElement(n) ? n.openingElement : n;
              const tag = opening.tagName;
              if (!ts.isIdentifier(tag) || !/^[a-z]/.test(tag.text)) {
                components++;
                const roles = componentRoles(file, tag as ts.Expression);
                const mountable = (role: Role) =>
                  role === 'connector' || role === 'frame' || (role === 'view' && inFrame);
                if (!roles.length || !roles.every(mountable))
                  report(
                    file,
                    opening,
                    'Scene render must mount imported Connectors only',
                    'A Scene mounts Connectors or Frames. A View may only fill a slot of a Frame.',
                  );
                inside = roles.length > 0 && roles.every((role) => role === 'frame');
              }
            }
            ts.forEachChild(n, (child) => visit(child, inside));
          };
          visit(current.render, false);
          if (!components) report(file, current.render, 'Scene render must statically mount a Connector');
        } else {
          const roles = current.component ? componentRoles(file, current.component) : [];
          if (!roles.length || roles.some((role) => role !== 'connector' && role !== 'frame'))
            report(file, arg, 'Scene default component must be a Connector');
        }
      }
    }
  }

  // Whether an expression is the function that declares a Service, such as
  // Context.Service, however Effect or its module was imported.
  function isServiceFunction(file: FileNode, node: ts.Expression) {
    const member = importedName(file, node);
    const base = !member && ts.isPropertyAccessExpression(node) ? importedName(file, node.expression) : undefined;
    // `Context.Service` and `Effect.Context.Service` through the package index,
    // or a name of the module `effect/Context`.
    const module = (base ? base.name : member?.module.split('/').at(-1)) ?? '';
    const name = base && ts.isPropertyAccessExpression(node) ? node.name.text : member?.name;
    return (
      /^effect(?:\/|$)/.test((base ?? member)?.module ?? '') &&
      keyedModules.has(module) &&
      (name === 'Service' || (module === 'Context' && name === 'Reference'))
    );
  }
  // Literals, their concatenation, and constants that hold one, also when they
  // are imported directly from a local module.
  function staticString(file: FileNode, node: ts.Expression, depth = 0): string | undefined {
    if (depth > 20) return;
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node))
      return staticString(file, node.expression, depth + 1);
    if (ts.isTemplateExpression(node)) {
      let text = node.head.text;
      for (const span of node.templateSpans) {
        const value = staticString(file, span.expression, depth + 1);
        if (value === undefined) return;
        text += value + span.literal.text;
      }
      return text;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = staticString(file, node.left, depth + 1),
        right = staticString(file, node.right, depth + 1);
      return left === undefined || right === undefined ? undefined : left + right;
    }
    if (!ts.isIdentifier(node)) return;
    // A name that is bound more than once may be shadowed here: do not guess.
    const constant = (source: FileNode, name: string, exported: boolean) => {
      const found: ts.Node[] = [];
      walk(source.source, (n) => {
        if ((ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n)) && ts.isIdentifier(n.name))
          if (n.name.text === name) found.push(n);
      });
      const [only] = found;
      if (found.length !== 1 || !only || !ts.isVariableDeclaration(only) || !only.initializer) return;
      const statement = only.parent.parent;
      if (!(only.parent.flags & ts.NodeFlags.Const) || !ts.isVariableStatement(statement)) return;
      if (exported && !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return;
      return staticString(source, only.initializer, depth + 1);
    };
    const binding = file.bindings.get(node.text);
    if (!binding) return constant(file, node.text, false);
    const target = file.edges.find((e) => e.module === binding.module && e.target)?.target;
    const source = target ? graph.get(target) : undefined;
    return source && constant(source, binding.imported, true);
  }
  // Effect finds a Service by its key alone. Two declarations with one key
  // typecheck, and the Layer that is merged last silently replaces the other.
  function checkServiceKeys() {
    const declared = new Map<string, { file: FileNode; node: ts.Node }[]>();
    const computed: { path: string; line: number }[] = [];
    const name = (file: FileNode) => relative(root, file.path).split(sep).join('/');
    // Tests come last, so that a clash is reported against the application.
    const order = [...graph.values()].sort(
      (a, b) =>
        Number(a.role === 'test') - Number(b.role === 'test') || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    );
    for (const file of order)
      walk(file.source, (node) => {
        if (!ts.isCallExpression(node)) return;
        // Context.Service<Self, Shape>()(key) or Context.Service<Shape>(key).
        const curried = ts.isCallExpression(node.expression) && !node.expression.arguments.length;
        const declares = isServiceFunction(
          file,
          curried ? (node.expression as ts.CallExpression).expression : node.expression,
        );
        if (!declares) return;
        const inner = !node.arguments.length && ts.isCallExpression(node.parent) && node.parent.expression === node;
        if (inner) return;
        const [argument] = node.arguments;
        const key = argument && staticString(file, argument);
        if (key === undefined) {
          const { line } = file.source.getLineAndCharacterOfPosition(node.getStart(file.source));
          computed.push({ path: name(file), line: line + 1 });
          return;
        }
        const earlier = declared.get(key) ?? [];
        // Two test files are never part of one program.
        const clash = earlier.find((e) => e.file === file || e.file.role !== 'test' || file.role !== 'test');
        if (clash)
          report(
            file,
            argument!,
            `Service key ${JSON.stringify(key)} is also declared in ${name(clash.file)}`,
            'Services with one key replace each other at run time without an error. Import the one Service in both places, or give each its own key.',
          );
        declared.set(key, [...earlier, { file, node }]);
      });
    return computed;
  }

  let runtimes = 0,
    models = 0;
  for (const file of graph.values()) {
    if (file.role === 'model') models++;
    for (const edge of file.edges) {
      if (!edge.target) continue;
      const target = roleFor(edge.target);
      if (target === 'draft' && !['draft', 'story', 'canvas', 'test'].includes(file.role))
        report(file, edge.node, 'Production imports from drafts/ are forbidden');
      if (target === 'live' && file.role !== 'entry')
        report(file, edge.node, 'Live Layers may be imported only by app entries');
      if (target === 'fixture' && !['story', 'canvas', 'test'].includes(file.role))
        report(file, edge.node, 'Fixtures may be imported only by stories, canvases and tests');
    }
    if (allowed[file.role]) checkCollapsed(file, file, false, new Set());
    if (['fixture', 'story', 'canvas'].includes(file.role)) fixtureBoundary(file, new Set());
    if (file.role === 'story') checkScenes(file);
    walk(file.source, (node) => {
      if (callOf(file, node, runtimeModules, ['defineAppRuntime'])) {
        if (file.role !== 'runtime') report(file, node, 'Define AppRuntime only in the app-runtime module');
        else runtimes++;
      }
    });
  }
  if (models && runtimes !== 1) {
    const file = [...graph.values()].find((f) => f.role === 'model')!;
    report(file, file.source, `Expected exactly one root AppRuntime, found ${runtimes}`);
  }
  const visiting = new Set<string>(),
    visited = new Set<string>();
  function visit(file: FileNode) {
    if (visited.has(file.path)) return;
    visiting.add(file.path);
    for (const edge of file.edges) {
      const next = edge.target && graph.get(edge.target);
      if (!next) continue;
      if (visiting.has(next.path)) report(file, edge.node, `Import graph cycle: ${relative(root, next.path)}`);
      else visit(next);
    }
    visiting.delete(file.path);
    visited.add(file.path);
  }
  for (const file of graph.values()) visit(file);
  // A Variant's replacement keeps the key of the Service that it replaces, and
  // both can be in its effective graph.
  const computedServiceKeys = options.verified ? [] : checkServiceKeys();
  const shown = (file: string) => relative(root, file).split(sep).join('/');
  return {
    diagnostics: diagnostics.sort(
      (a, b) =>
        a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column || a.message.localeCompare(b.message),
    ),
    unlayered: checkedFiles
      .filter((file) => componentFile.test(file) && roleFor(file) === 'other' && !isStorybookConfig(file))
      .map(shown),
    excluded: exclusions.map((path) => ({
      path: shown(path),
      files: files.filter((file) => within(file, path)).length,
    })),
    computedServiceKeys,
  };
}
