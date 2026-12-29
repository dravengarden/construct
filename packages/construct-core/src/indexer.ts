import { isDeviceId, type Orientation, type Shell } from '@construct/device-catalogue';
import ts from 'typescript';
import { type Bar, validateConstructBar } from './bar';
import { frameSettingProblem } from './canvas';
import type { Theme } from './environment';
import { storyId, storyName } from './story-id';
import { variantOptionsSchema } from './variant';
import { boundedJson } from './wire';

type Location = { line: number; column: number };
export class SourceSyntaxError extends Error {
  constructor(
    readonly path: string,
    readonly at: Location,
    message: string,
  ) {
    super(`${path}:${at.line}:${at.column}: ${message}`);
    this.name = 'SourceSyntaxError';
  }
}
class Reader {
  readonly file: ts.SourceFile;
  constructor(
    readonly path: string,
    source: string,
  ) {
    this.file = ts.createSourceFile(
      path,
      source,
      ts.ScriptTarget.Latest,
      true,
      path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    // Do not accept TypeScript's error-recovered AST as a valid document.
    const parse = (this.file as ts.SourceFile & { parseDiagnostics?: readonly ts.DiagnosticWithLocation[] })
      .parseDiagnostics?.[0];
    if (parse) {
      const { line, character } = this.file.getLineAndCharacterOfPosition(parse.start);
      throw new SourceSyntaxError(
        path,
        { line: line + 1, column: character + 1 },
        ts.flattenDiagnosticMessageText(parse.messageText, '\n'),
      );
    }
  }
  at(node: ts.Node): Location {
    const { line, character } = this.file.getLineAndCharacterOfPosition(node.getStart(this.file));
    return { line: line + 1, column: character + 1 };
  }
  fail(node: ts.Node, message: string): never {
    throw new SourceSyntaxError(this.path, this.at(node), message);
  }
  string(node: ts.Node): string {
    return ts.isStringLiteral(node) ? node.text : this.fail(node, 'Expected string literal');
  }
  array(node: ts.Node) {
    return ts.isArrayLiteralExpression(node) ? node.elements : this.fail(node, 'Expected literal array');
  }
  object(node: ts.Node) {
    return ts.isObjectLiteralExpression(node) ? node : this.fail(node, 'Expected literal object');
  }
  propertyName(node: ts.PropertyName) {
    return ts.isIdentifier(node) || ts.isStringLiteral(node)
      ? node.text
      : this.fail(node, 'Computed/nonliteral property is not supported');
  }
  properties(node: ts.Node, allowed?: readonly string[]) {
    const result = new Map<string, ts.Expression>();
    for (const p of this.object(node).properties) {
      if (!ts.isPropertyAssignment(p)) this.fail(p, 'Expected literal property assignment');
      const name = this.propertyName(p.name);
      if (result.has(name) || (allowed && !allowed.includes(name)))
        this.fail(p, `Unknown or duplicate property: ${name}`);
      result.set(name, p.initializer);
    }
    return result;
  }
  need(properties: Map<string, ts.Expression>, name: string, node: ts.Node) {
    return properties.get(name) ?? this.fail(node, `Missing property: ${name}`);
  }
}

type ImportRef = { module: string; exported: string; local: string };
const storyModule = /^\.\.?\/.*\.stories(?:\.[cm]?[jt]sx?)?$/;
const frameSettings = ['orientation', 'shell', 'textScale', 'reducedMotion'] as const;
const helpers = new Set(['canvas', 'frame', 'section', 'variants']);

// A closed syntax walker: no Program/type checker, resolution, transpile,
// import, dynamic glob or execution. It never even opens the story modules.
export function indexCanvas(path: string, source: string) {
  const r = new Reader(path, source);
  const imports = new Map<string, ImportRef>();
  let root: ts.Expression | undefined;
  for (const statement of r.file.statements) {
    if (ts.isImportDeclaration(statement)) {
      if (root) r.fail(statement, 'Imports must precede the default canvas');
      const clause = statement.importClause;
      if (
        !clause ||
        clause.isTypeOnly ||
        clause.name ||
        !clause.namedBindings ||
        !ts.isNamedImports(clause.namedBindings) ||
        statement.attributes
      )
        return r.fail(statement, 'Only named value imports are supported');
      const module = r.string(statement.moduleSpecifier);
      if (module !== '@construct/core/canvas' && !storyModule.test(module))
        r.fail(statement, 'Expected core Canvas or relative .stories import');
      for (const item of clause.namedBindings.elements) {
        if (item.isTypeOnly || imports.has(item.name.text)) r.fail(item, 'Invalid or duplicate import');
        const exported = item.propertyName?.text ?? item.name.text;
        if (module === '@construct/core/canvas' && !helpers.has(exported)) r.fail(item, 'Unknown Canvas helper');
        imports.set(item.name.text, { module, exported, local: item.name.text });
      }
    } else if (ts.isExportAssignment(statement) && !statement.isExportEquals && !root) root = statement.expression;
    else r.fail(statement, 'Only imports and one default-exported canvas() are supported');
  }
  if (!root) return r.fail(r.file, 'Missing default-exported canvas()');
  const helper = (node: ts.Node) => {
    if (!ts.isIdentifier(node)) return;
    const ref = imports.get(node.text);
    return ref?.module === '@construct/core/canvas' ? ref.exported : undefined;
  };
  const call = (node: ts.Node, name: string, count: number | readonly number[]) => {
    const counts = typeof count === 'number' ? [count] : count;
    if (
      !ts.isCallExpression(node) ||
      helper(node.expression) !== name ||
      !counts.includes(node.arguments.length) ||
      node.typeArguments?.length ||
      node.questionDotToken
    )
      return r.fail(node, `Expected ${name}() with ${counts.join(' or ')} literal argument(s)`);
    return node.arguments;
  };
  const story = (node: ts.Node) => {
    if (!ts.isIdentifier(node)) return r.fail(node, 'Story must be a named import');
    const ref = imports.get(node.text);
    if (!ref || !storyModule.test(ref.module)) return r.fail(node, 'Story must reference a named .stories import');
    return ref;
  };
  const [argument] = call(root, 'canvas', 1);
  const document = r.properties(argument!, ['title', 'sections']);
  const sectionNames = new Set<string>();
  return {
    title: r.string(r.need(document, 'title', root)),
    sections: r.array(r.need(document, 'sections', root)).map((node) => {
      const [titleNode, children, optionsNode] = call(node, 'section', [2, 3]);
      const title = r.string(titleNode!);
      if (sectionNames.has(title)) r.fail(titleNode!, 'Duplicate section title');
      sectionNames.add(title);
      const frameNames = new Set<string>();
      const variantKeys = new Set<string>();
      const entries = r.array(children!).map((entry) => {
        if (!ts.isCallExpression(entry)) return r.fail(entry, 'Expected frame() or variants()');
        if (helper(entry.expression) === 'variants') {
          const [storyNode, globNode] = call(entry, 'variants', 2);
          const ref = story(storyNode!),
            glob = r.string(globNode!);
          if (!/^\.\/drafts\/[A-Za-z0-9_-]+\/\*\.variant\.tsx$/.test(glob))
            r.fail(globNode!, 'Expected ./drafts/<brief>/*.variant.tsx');
          const key = JSON.stringify([ref.module, ref.exported, glob]);
          if (variantKeys.has(key)) r.fail(entry, 'Duplicate Variant glob');
          variantKeys.add(key);
          return { kind: 'variants' as const, story: ref, glob, at: r.at(entry) };
        }
        const [nameNode, storyNode, optionsNode] = call(entry, 'frame', 3);
        const name = r.string(nameNode!);
        if (frameNames.has(name)) r.fail(nameNode!, 'Duplicate frame title');
        frameNames.add(name);
        const options = r.properties(optionsNode!, ['device', 'fixture', 'theme', ...frameSettings]);
        const device = r.string(r.need(options, 'device', optionsNode!));
        if (!isDeviceId(device)) return r.fail(optionsNode!, 'Unknown catalogue device');
        const fixture = options.get('fixture'),
          themeNode = options.get('theme');
        const theme = themeNode ? r.string(themeNode) : undefined;
        if (theme !== undefined && theme !== 'light' && theme !== 'dark') return r.fail(themeNode!, 'Unknown theme');
        const settings: { orientation?: Orientation; shell?: Shell; textScale?: number; reducedMotion?: boolean } = {};
        for (const key of frameSettings) {
          const node = options.get(key);
          if (!node) continue;
          const setting = { [key]: literalJson(r, node) };
          const problem = frameSettingProblem(device, setting);
          if (problem) r.fail(node, problem);
          Object.assign(settings, setting);
        }
        return {
          kind: 'frame' as const,
          title: name,
          story: story(storyNode!),
          device,
          ...(fixture ? { fixture: r.string(fixture) } : {}),
          ...(theme === undefined ? {} : { theme: theme satisfies Theme as Theme }),
          ...settings,
          at: r.at(entry),
        };
      });
      let flow: string[] | undefined;
      if (optionsNode) {
        const options = r.properties(optionsNode, ['flow']);
        const members = r.array(r.need(options, 'flow', optionsNode));
        if (members.length < 2) r.fail(optionsNode, 'Flow requires at least two Frames');
        const seen = new Set<string>();
        flow = members.map((member) => {
          const name = r.string(member);
          if (!frameNames.has(name) || seen.has(name)) r.fail(member, 'Unknown or duplicate Flow Frame');
          seen.add(name);
          return name;
        });
      }
      return { title, entries, ...(flow ? { flow } : {}), at: r.at(node) };
    }),
  };
}

// Static Story metadata is a projection. Only
// supplied literal factory annotations contribute name/Bar; unrelated
// loaders, components, args and play remain opaque syntax.
export interface EffectiveAnnotation {
  fixtureName?: string;
  bar?: Bar | false;
}
function literalJson(r: Reader, node: ts.Expression, depth = 0): unknown {
  if (depth > 16) r.fail(node, 'Static JSON nesting exceeds limit');
  if (ts.isStringLiteral(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand)
  )
    return -Number(node.operand.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isArrayLiteralExpression(node)) return node.elements.map((value) => literalJson(r, value, depth + 1));
  if (ts.isObjectLiteralExpression(node))
    return Object.fromEntries([...r.properties(node)].map(([name, value]) => [name, literalJson(r, value, depth + 1)]));
  return r.fail(node, 'Expected literal JSON (no expressions, templates, spreads or references)');
}

// Parse descriptor metadata only; even the named Story import stays opaque.
export function indexVariant(path: string, source: string) {
  const r = new Reader(path, source);
  const imports = new Map<string, ImportRef>();
  let root: ts.Expression | undefined;
  for (const statement of r.file.statements) {
    if (ts.isImportDeclaration(statement) && !root) {
      const clause = statement.importClause;
      if (
        !clause ||
        clause.isTypeOnly ||
        clause.name ||
        !clause.namedBindings ||
        !ts.isNamedImports(clause.namedBindings) ||
        statement.attributes
      )
        return r.fail(statement, 'Only named value imports are supported');
      const module = r.string(statement.moduleSpecifier);
      if (module !== '@construct/core/variant' && !storyModule.test(module))
        r.fail(statement, 'Expected core Variant or relative .stories import');
      for (const item of clause.namedBindings.elements) {
        const exported = item.propertyName?.text ?? item.name.text;
        if (
          item.isTypeOnly ||
          imports.has(item.name.text) ||
          (module === '@construct/core/variant' && exported !== 'defineVariant')
        )
          r.fail(item, 'Invalid or duplicate Variant import');
        imports.set(item.name.text, { module, exported, local: item.name.text });
      }
    } else if (ts.isExportAssignment(statement) && !statement.isExportEquals && !root) root = statement.expression;
    else r.fail(statement, 'Only named imports and one default defineVariant() are supported');
  }
  if (
    !root ||
    !ts.isCallExpression(root) ||
    !ts.isIdentifier(root.expression) ||
    root.arguments.length !== 2 ||
    root.typeArguments?.length ||
    root.questionDotToken
  )
    return r.fail(root ?? r.file, 'Expected literal defineVariant(StoryRef, options)');
  const helper = imports.get(root.expression.text);
  if (helper?.module !== '@construct/core/variant' || helper.exported !== 'defineVariant')
    r.fail(root, 'Expected imported defineVariant');
  const [ref, options] = root.arguments;
  if (!ref || !ts.isIdentifier(ref)) return r.fail(root, 'Expected named Story reference');
  const story = imports.get(ref.text);
  if (!story || !storyModule.test(story.module)) return r.fail(ref, 'Expected relative .stories import');
  const value = literalJson(r, options!);
  if (!boundedJson(value)) r.fail(options!, 'Variant options exceed JSON bounds');
  const parsed = variantOptionsSchema.safeParse(value);
  if (!parsed.success) return r.fail(options!, parsed.error.issues.map((issue) => issue.message).join('; '));
  return { story, options: parsed.data, at: r.at(root) };
}
function namedImports(r: Reader) {
  const result = new Map<string, ImportRef>();
  for (const statement of r.file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    const module = statement.moduleSpecifier.text;
    if (clause.name) result.set(clause.name.text, { module, exported: 'default', local: clause.name.text });
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const item of clause.namedBindings.elements)
        if (!item.isTypeOnly)
          result.set(item.name.text, {
            module,
            exported: item.propertyName?.text ?? item.name.text,
            local: item.name.text,
          });
    }
  }
  return result;
}
function parameters(r: Reader, node: ts.Expression): EffectiveAnnotation {
  const props = r.properties(node);
  const construct = props.get('construct');
  if (!construct) return {};
  const fields = r.properties(construct, ['bar', 'fixtureName']);
  const reserved = fields.get('fixtureName');
  if (reserved) r.fail(reserved, 'Fixture name key is reserved to the helper');
  const declaration = fields.get('bar');
  if (!declaration) return {};
  const value = literalJson(r, declaration);
  const parsed = validateConstructBar(value, r.path);
  if (parsed.state === 'invalid') return r.fail(declaration, parsed.warnings.join('; '));
  if (parsed.state === 'false') return { bar: false };
  if (parsed.state === 'ok') return { bar: parsed.bar };
  return r.fail(declaration, 'Expected literal Bar or false');
}
const fixtureFields = new Set([
  'fixtureName',
  'fixtures',
  'atoms',
  'alternatives',
  'latency',
  'failures',
  'parameters',
  'loaders',
  'controls',
]);
function annotation(r: Reader, node: ts.Expression, imports: Map<string, ImportRef>): EffectiveAnnotation {
  let direct: EffectiveAnnotation | undefined, helper: EffectiveAnnotation | undefined;
  const used = new Set<string>();
  for (const p of r.object(node).properties) {
    if (ts.isSpreadAssignment(p)) {
      const expression = p.expression;
      if (
        !ts.isCallExpression(expression) ||
        !ts.isIdentifier(expression.expression) ||
        expression.arguments.length !== 1
      )
        return r.fail(p, 'Ambiguous annotation spread');
      const ref = imports.get(expression.expression.text);
      if (ref?.module !== '@construct/core' || !['scene', 'fixtureAnnotation'].includes(ref.exported))
        return r.fail(p, 'Only recognized Fixture/Scene helper spreads are supported');
      if (helper || direct) r.fail(p, 'Overwriting or duplicate parameters at this annotation level');
      const fields = new Map<string, ts.Expression>();
      for (const field of r.object(expression.arguments[0]!).properties) {
        if (!ts.isPropertyAssignment(field) && !ts.isShorthandPropertyAssignment(field))
          r.fail(field, 'Expected literal helper argument');
        const name = r.propertyName(field.name);
        if (!fixtureFields.has(name) || fields.has(name)) r.fail(field, `Unknown or duplicate helper field: ${name}`);
        fields.set(name, ts.isPropertyAssignment(field) ? field.initializer : field.name);
      }
      const name = r.string(r.need(fields, 'fixtureName', p));
      r.need(fields, 'fixtures', p);
      helper = { ...(fields.has('parameters') ? parameters(r, fields.get('parameters')!) : {}), fixtureName: name };
      continue;
    }
    if (!p.name) r.fail(p, 'Unsupported annotation property');
    const name = r.propertyName(p.name);
    if (used.has(name)) r.fail(p, `Duplicate annotation property: ${name}`);
    used.add(name);
    if (name === 'parameters') {
      if (helper || direct || !ts.isPropertyAssignment(p)) r.fail(p, 'Overwriting or dynamic parameters');
      direct = parameters(r, p.initializer);
    }
  }
  return helper ?? direct ?? {};
}
export function indexPreviewAnnotations(path: string, source: string): EffectiveAnnotation {
  const r = new Reader(path, source),
    imports = namedImports(r);
  const assignments = r.file.statements.filter(ts.isExportAssignment);
  if (assignments.length !== 1 || assignments[0]!.isExportEquals) r.fail(r.file, 'Expected one default preview export');
  let expr = assignments[0]!.expression;
  if (
    ts.isCallExpression(expr) &&
    ts.isPropertyAccessExpression(expr.expression) &&
    expr.expression.name.text === 'type' &&
    expr.arguments.length === 0
  )
    expr = expr.expression.expression;
  if (!ts.isCallExpression(expr) || !ts.isIdentifier(expr.expression) || expr.arguments.length !== 1)
    return r.fail(expr, 'Expected literal definePreview()');
  const ref = imports.get(expr.expression.text);
  if (ref?.exported !== 'definePreview' || ref.module !== '@construct/react/story')
    r.fail(expr, 'Expected definePreview from @construct/react/story');
  return annotation(r, expr.arguments[0]!, imports);
}

// Resolve only the syntactic preview import used by the literal meta factory.
// Consumers resolve/read this explicit reference; this parser opens no file.
export function indexStoryPreviewModule(path: string, source: string): string {
  const r = new Reader(path, source);
  const imports = namedImports(r);
  let module: string | undefined;
  for (const statement of r.file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const call = declaration.initializer;
      if (
        !call ||
        !ts.isCallExpression(call) ||
        !ts.isPropertyAccessExpression(call.expression) ||
        call.expression.name.text !== 'meta'
      )
        continue;
      const receiver = call.expression.expression;
      const ref = ts.isIdentifier(receiver) ? imports.get(receiver.text) : undefined;
      if (
        ref?.exported !== 'default' ||
        !/^\.\.?\/(?:.*\/)?preview(?:\.[cm]?[jt]sx?)?$/.test(ref.module) ||
        module !== undefined
      )
        r.fail(call, 'Expected one imported literal preview.meta');
      module = ref!.module;
    }
  }
  return module ?? r.fail(r.file, 'Missing literal preview.meta');
}

export function indexStoryAnnotations(path: string, source: string, preview: EffectiveAnnotation) {
  const r = new Reader(path, source),
    imports = namedImports(r);
  let meta: { name: string; annotation: EffectiveAnnotation } | undefined;
  const stories = new Map<string, EffectiveAnnotation>();
  for (const statement of r.file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const exported = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
    for (const declaration of statement.declarationList.declarations) {
      const expression = declaration.initializer;
      if (!expression || !ts.isCallExpression(expression) || !ts.isPropertyAccessExpression(expression.expression)) {
        if (exported) r.fail(declaration, 'Expected exported literal Story factory');
        continue;
      }
      const method = expression.expression.name.text,
        receiver = expression.expression.expression;
      if (!ts.isIdentifier(receiver) || !ts.isIdentifier(declaration.name)) {
        if (exported || method === 'meta') r.fail(declaration, 'Expected named factory receiver');
        continue;
      }
      if (method === 'meta') {
        const ref = imports.get(receiver.text);
        if (ref?.exported !== 'default' || !/^\.\.?\/(?:.*\/)?preview(?:\.[cm]?[jt]sx?)?$/.test(ref.module))
          r.fail(expression, 'Expected imported preview.meta');
        if (meta || expression.arguments.length !== 1) r.fail(expression, 'Expected one literal meta');
        meta = {
          name: declaration.name.text,
          annotation: { ...preview, ...annotation(r, expression.arguments[0]!, imports) },
        };
      } else if (exported) {
        if (expression.arguments.length !== 1) r.fail(expression, 'Expected literal Story annotation');
        let prior: EffectiveAnnotation | undefined;
        if (method === 'story' && meta && receiver.text === meta.name) prior = meta.annotation;
        else if (method === 'extend') prior = stories.get(receiver.text);
        if (!prior) r.fail(expression, 'Expected meta.story or prior Story.extend');
        stories.set(declaration.name.text, { ...prior, ...annotation(r, expression.arguments[0]!, imports) });
      }
    }
  }
  if (!meta) return r.fail(r.file, 'Missing literal preview.meta');
  const defaults = r.file.statements.filter(ts.isExportAssignment);
  if (defaults.length !== 1 || !ts.isIdentifier(defaults[0]!.expression) || defaults[0]!.expression.text !== meta.name)
    r.fail(r.file, 'Expected default export of the literal meta');
  return Object.fromEntries(stories);
}

// Identity of every Story in a file, without evaluating it: a built site and
// its links must not depend on what a module does when it loads.
export function indexSiteStories(path: string, source: string) {
  const r = new Reader(path, source);
  type Known = { title: string; tags: string[]; ownName?: string };
  const metas = new Map<string, Known>();
  const stories = new Map<string, Known>();
  const field = (node: ts.Expression | undefined, name: string) => {
    if (!node || !ts.isObjectLiteralExpression(node)) return undefined;
    for (const p of node.properties)
      if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === name)
        return p.initializer;
    return undefined;
  };
  const tags = (node: ts.Expression | undefined) => {
    const value = field(node, 'tags');
    if (!value) return [];
    if (!ts.isArrayLiteralExpression(value)) return r.fail(value, 'Expected literal tags');
    return value.elements.map((tag) => r.string(tag));
  };
  const effective = (all: readonly string[]) => {
    const kept = new Set<string>();
    for (const tag of all) tag.startsWith('!') ? kept.delete(tag.slice(1)) : kept.add(tag);
    return [...kept];
  };
  const exports = new Set<string>();
  for (const statement of r.file.statements)
    if (ts.isExportDeclaration(statement)) r.fail(statement, 'Declare a Story with export const');
  for (const statement of r.file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const exported = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
    for (const declaration of statement.declarationList.declarations) {
      const call = declaration.initializer;
      const factory =
        call && ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) ? call : undefined;
      const method = factory && (factory.expression as ts.PropertyAccessExpression).name.text;
      if (!factory || !ts.isIdentifier(declaration.name) || !['meta', 'story', 'extend'].includes(method!)) {
        if (exported) r.fail(declaration, 'An exported constant of a stories file must be meta.story() or .extend()');
        continue;
      }
      const receiver = (factory.expression as ts.PropertyAccessExpression).expression;
      const local = declaration.name.text;
      const [argument] = factory.arguments;
      if (method === 'meta') {
        const title = field(argument, 'title');
        if (!title) return r.fail(factory, 'A meta needs a literal title');
        metas.set(local, { title: r.string(title), tags: tags(argument) });
        continue;
      }
      const base = ts.isIdentifier(receiver) ? (method === 'story' ? metas : stories).get(receiver.text) : undefined;
      if (!base) {
        if (exported) r.fail(factory, 'Expected meta.story() or .extend() of a Story in this file');
        continue;
      }
      const name = field(argument, 'name');
      const ownName = name ? r.string(name) : base.ownName;
      stories.set(local, {
        title: base.title,
        tags: [...base.tags, ...tags(argument)],
        ...(ownName ? { ownName } : {}),
      });
      if (exported) exports.add(local);
    }
  }
  return [...exports].map((exported) => {
    const { title, ownName, tags } = stories.get(exported)!;
    return {
      id: storyId(title, exported),
      title,
      name: ownName ?? storyName(exported),
      exported,
      tags: effective(tags),
    };
  });
}
