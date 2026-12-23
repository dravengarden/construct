// The committed record of components without a layer suffix. Every entry says
// why its file has no layer; the checker cannot infer that from the source.
export interface UnlayeredComponent {
  readonly path: string;
  readonly reason: string;
}
export interface UnlayeredRecord {
  readonly version: 1;
  readonly components: readonly UnlayeredComponent[];
}
class InvalidUnlayeredRecord extends Error {}

function fail(message: string): never {
  throw new InvalidUnlayeredRecord(`Unlayered components: ${message}`);
}
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail('unexpected shape');
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`unknown field "${key}"`);
  return value as Record<string, unknown>;
}

export function parseUnlayered(text: string): UnlayeredRecord {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return fail('the file is not valid JSON');
  }
  const root = record(value, ['version', 'components']);
  if (root.version !== 1 || !Array.isArray(root.components)) return fail('expected version 1 and a components array');
  const seen = new Set<string>();
  const components = root.components.map((item): UnlayeredComponent => {
    const { path, reason } = record(item, ['path', 'reason']);
    if (typeof path !== 'string' || !path) return fail('an entry has no path');
    if (typeof reason !== 'string' || !reason.trim()) return fail(`${path} has no reason`);
    if (seen.has(path)) return fail(`duplicate entry ${path}`);
    seen.add(path);
    return { path, reason };
  });
  return { version: 1, components };
}
export function formatUnlayered(value: UnlayeredRecord): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
export function compareUnlayered(value: UnlayeredRecord, found: readonly string[]) {
  const recorded = new Set(value.components.map((entry) => entry.path));
  const present = new Set(found);
  return {
    unrecorded: found.filter((path) => !recorded.has(path)),
    stale: value.components.filter((entry) => !present.has(entry.path)),
    kept: value.components.filter((entry) => present.has(entry.path)),
  };
}
