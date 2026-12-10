// This checks the port's import DAG, not the future framework-agnostic P1 linter.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

it('the Matrix copies have no framework/data-fetching dependency in Domain, Service or Model and no effects in Views', () => {
  const errors: string[] = [];
  for (const path of files('src/matrix').filter((p) =>
    /\.(domain|service|fixtures|model|connector|view)\.tsx?$/.test(p),
  )) {
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const view = path.endsWith('.view.tsx');
    const low = /\.(domain|service|fixtures|model)\.ts$/.test(path);
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const imp = statement.moduleSpecifier.text;
      if (low && /(^react|^@mui|^@effect\/atom-react|\.(view|connector)$)/.test(imp)) errors.push(`${path} -> ${imp}`);
      if (
        view &&
        (/\.(service|fixtures|model|connector|live)$/.test(imp) ||
          imp === 'effect' ||
          imp.startsWith('@effect/') ||
          (imp.endsWith('.domain') && !statement.importClause?.isTypeOnly))
      )
        errors.push(`${path} -> ${imp}`);
      if (path.endsWith('.model.ts') && /\.(fixtures|live)$/.test(imp)) errors.push(`${path} -> ${imp}`);
    }
    if (view) {
      const visit = (node: ts.Node) => {
        if (
          ts.isIdentifier(node) &&
          ['fetch', 'WebSocket', 'EventSource', 'localStorage', 'sessionStorage'].includes(node.text)
        )
          errors.push(`${path}: forbidden global ${node.text}`);
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  expect(errors).toEqual([]);
});
