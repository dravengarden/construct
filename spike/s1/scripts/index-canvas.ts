import ts from 'typescript';

type ImportRef = { module: string; exported: string };
type Location = { line: number; column: number };
type Entry =
  | { kind: 'frame'; title: string; story: ImportRef; device: string; fixture?: string; at: Location }
  | { kind: 'variants'; story: ImportRef; glob: string; at: Location };

export class CanvasSyntaxError extends Error {
  constructor(
    readonly path: string,
    readonly at: Location,
    message: string,
  ) {
    super(`${path}:${at.line}:${at.column}: ${message}`);
    this.name = 'CanvasSyntaxError';
  }
}

// Deliberately closed subset. No program, type checker, resolver, transpiler,
// dynamic imports or evaluator: not even the imported story files are opened.
export function indexCanvas(path: string, source: string) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const location = (node: ts.Node): Location => {
    const { line, character } = file.getLineAndCharacterOfPosition(node.getStart(file));
    return { line: line + 1, column: character + 1 };
  };
  const fail = (node: ts.Node, message: string): never => {
    throw new CanvasSyntaxError(path, location(node), message);
  };
  // TypeScript recovers malformed syntax into an AST. Reject parse errors
  // before accepting any recovered nodes (no Program or module resolution).
  const parseDiagnostics =
    (file as ts.SourceFile & { parseDiagnostics?: readonly ts.DiagnosticWithLocation[] }).parseDiagnostics ?? [];
  const parseError = parseDiagnostics[0];
  if (parseError) {
    const { line, character } = file.getLineAndCharacterOfPosition(parseError.start);
    throw new CanvasSyntaxError(
      path,
      { line: line + 1, column: character + 1 },
      ts.flattenDiagnosticMessageText(parseError.messageText, '\n'),
    );
  }
  const imports = new Map<string, ImportRef>();
  const string = (node: ts.Node): string =>
    ts.isStringLiteral(node) ? node.text : fail(node, 'Expected a string literal');
  const elements = (node: ts.Node) =>
    ts.isArrayLiteralExpression(node) ? node.elements : fail(node, 'Expected a literal array');
  const properties = (node: ts.Node, allowed: readonly string[]) => {
    if (!ts.isObjectLiteralExpression(node)) return fail(node, 'Expected a literal object');
    const values = new Map<string, ts.Expression>();
    for (const p of node.properties) {
      if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
        return fail(p, 'Expected a literal property assignment');
      }
      const key = p.name.text;
      if (!allowed.includes(key) || values.has(key)) return fail(p, `Unknown or duplicate property: ${key}`);
      values.set(key, p.initializer);
    }
    return values;
  };
  const need = (values: Map<string, ts.Expression>, key: string, node: ts.Node) =>
    values.get(key) ?? fail(node, `Missing property: ${key}`);
  const dsl = (node: ts.Node): string | undefined => {
    if (!ts.isIdentifier(node)) return;
    const ref = imports.get(node.text);
    return ref && ['./construct/canvas', './src/construct/canvas'].includes(ref.module) ? ref.exported : undefined;
  };
  const call = (node: ts.Node, name: string, count: number) => {
    if (
      !ts.isCallExpression(node) ||
      dsl(node.expression) !== name ||
      node.arguments.length !== count ||
      node.typeArguments?.length
    ) {
      return fail(node, `Expected ${name}() with ${count} literal argument(s)`);
    }
    return node.arguments;
  };
  const story = (node: ts.Node): ImportRef => {
    if (!ts.isIdentifier(node)) return fail(node, 'Story must be a named import');
    const ref = imports.get(node.text);
    if (!ref || !/^\.\.?\//.test(ref.module) || !/\.stories(?:\.[cm]?[jt]sx?)?$/.test(ref.module)) {
      return fail(node, 'Story must be a named import from a relative .stories module');
    }
    return ref;
  };
  let root: ts.Expression | undefined;
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (
        !clause ||
        clause.isTypeOnly ||
        clause.name ||
        !clause.namedBindings ||
        !ts.isNamedImports(clause.namedBindings)
      ) {
        return fail(statement, 'Only named value imports are supported');
      }
      const module = string(statement.moduleSpecifier);
      for (const item of clause.namedBindings.elements) {
        if (item.isTypeOnly || imports.has(item.name.text)) return fail(item, 'Invalid or duplicate named import');
        imports.set(item.name.text, { module, exported: item.propertyName?.text ?? item.name.text });
      }
    } else if (ts.isExportAssignment(statement) && !statement.isExportEquals && !root) {
      root = statement.expression;
    } else {
      return fail(statement, 'Only imports and one default-exported canvas() are supported');
    }
  }
  if (!root) return fail(file, 'Missing default-exported canvas()');

  const entry = (node: ts.Node): Entry => {
    if (!ts.isCallExpression(node)) return fail(node, 'Expected frame() or variants()');
    if (dsl(node.expression) === 'variants') {
      const [storyNode, globNode] = call(node, 'variants', 2);
      const glob = string(globNode!);
      if (!/^\.\/drafts\/[\w-]+\/\*\.variant\.tsx$/.test(glob))
        return fail(globNode!, 'Expected ./drafts/<brief>/*.variant.tsx');
      return { kind: 'variants', story: story(storyNode!), glob, at: location(node) };
    }
    const [title, storyNode, optionsNode] = call(node, 'frame', 3);
    const opts = properties(optionsNode!, ['device', 'fixture']);
    const device = string(need(opts, 'device', optionsNode!));
    if (!['phone', 'tablet', 'desktop'].includes(device)) return fail(optionsNode!, 'Unknown device');
    const fixture = opts.get('fixture');
    return {
      kind: 'frame',
      title: string(title!),
      story: story(storyNode!),
      device,
      ...(fixture ? { fixture: string(fixture) } : {}),
      at: location(node),
    };
  };
  const [argument] = call(root, 'canvas', 1);
  const document = properties(argument!, ['title', 'sections']);
  return {
    title: string(need(document, 'title', root)),
    sections: elements(need(document, 'sections', root)).map((node) => {
      const [title, children] = call(node, 'section', 2);
      return { title: string(title!), entries: elements(children!).map(entry), at: location(node) };
    }),
  };
}
