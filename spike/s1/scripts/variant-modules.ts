import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import ts from 'typescript';
import { normalizePath, type Plugin } from 'vite';

const queryKey = 's1variant';
const split = (id: string) => {
  const [path = '', query] = id.split('?', 2);
  return { path, scope: new URLSearchParams(query).get(queryKey) };
};

function readOverride(root: string, scope: string) {
  if (!/^[a-z][a-z0-9-]*$/.test(scope)) throw new Error('Unknown variant id');
  const descriptor = resolve(root, 'drafts/commit', `${scope}.variant.tsx`);
  if (!existsSync(descriptor)) throw new Error(`Variant not found: ${scope}`);
  const file = ts.createSourceFile(
    descriptor,
    readFileSync(descriptor, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (
        !ts.isIdentifier(decl.name) ||
        decl.name.text !== 'moduleOverride' ||
        !decl.initializer ||
        !ts.isObjectLiteralExpression(decl.initializer)
      )
        continue;
      const paths: Record<string, string> = {};
      for (const prop of decl.initializer.properties) {
        if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name) || !ts.isStringLiteral(prop.initializer)) {
          throw new Error('Variant override must be literal');
        }
        paths[prop.name.text] = normalizePath(resolve(dirname(descriptor), prop.initializer.text));
      }
      const from = paths.from;
      const to = paths.to;
      if (
        !from?.startsWith(`${root}/src/`) ||
        !to?.startsWith(`${root}/drafts/commit/`) ||
        !existsSync(from) ||
        !existsSync(to)
      ) {
        throw new Error(`Variant override unavailable: ${scope}`);
      }
      return { from, to };
    }
  }
  throw new Error(`No moduleOverride in ${scope}`);
}

// An experiment in Vite graph identity: tag every local module reachable
// from a scoped entry. Do not mutate resolve.alias. Dependencies remain
// canonical within the iframe realm (one React, one Effect package).
export function variantModules(): Plugin {
  let root: string;
  return {
    name: 'construct-s1-scoped-variant',
    enforce: 'pre',
    apply: 'serve',
    configResolved(config) {
      root = normalizePath(config.root);
    },
    async resolveId(source, importer, options) {
      const requested = split(source);
      const parent = importer ? split(importer) : undefined;
      const scope = requested.scope ?? parent?.scope;
      if (!scope || (!requested.scope && !source.startsWith('.') && !source.startsWith('/'))) return;
      const override = readOverride(root, scope);
      const resolved = await this.resolve(requested.scope ? requested.path : source, parent?.path, {
        ...options,
        skipSelf: true,
      });
      if (!resolved || resolved.external) return resolved;
      const id = split(resolved.id).path;
      if (!isAbsolute(id) || !id.startsWith(`${root}/`) || id.includes('/node_modules/') || !/\.[cm]?[jt]sx?$/.test(id))
        return resolved;
      // Keep source identities in the query, not in the process-wide resolver.
      return { ...resolved, id: `${id === override.from ? override.to : id}?${queryKey}=${scope}` };
    },
  };
}
