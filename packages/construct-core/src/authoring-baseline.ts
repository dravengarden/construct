import type { AuthoringDiagnostic } from './authoring';

// A diagnostic is identified by its file and message, never by its position:
// the ratchet counts occurrences, so edits elsewhere in the file cannot turn a
// known diagnostic into a new one.
export interface BaselineEntry {
  readonly path: string;
  readonly message: string;
  readonly count: number;
}
export interface AuthoringBaseline {
  readonly version: 1;
  readonly diagnostics: readonly BaselineEntry[];
}
export interface BaselineComparison {
  // Occurrences beyond the recorded count. All locations of that identity are
  // listed, because which one is new is not knowable from counts.
  readonly added: readonly (BaselineEntry & { readonly locations: readonly AuthoringDiagnostic[] })[];
  readonly removed: readonly BaselineEntry[];
}
class InvalidBaseline extends Error {}

const identity = (entry: { path: string; message: string }) => JSON.stringify([entry.path, entry.message]);
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function baselineOf(diagnostics: readonly AuthoringDiagnostic[]): AuthoringBaseline {
  const counts = new Map<string, BaselineEntry>();
  for (const { path, message } of diagnostics) {
    const key = identity({ path, message });
    counts.set(key, { path, message, count: (counts.get(key)?.count ?? 0) + 1 });
  }
  return {
    version: 1,
    diagnostics: [...counts.values()].sort((a, b) => order(a.path, b.path) || order(a.message, b.message)),
  };
}

export function parseBaseline(text: string): AuthoringBaseline {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new InvalidBaseline('Baseline is not valid JSON');
  }
  const record = (candidate: unknown, keys: readonly string[]): Record<string, unknown> => {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate))
      throw new InvalidBaseline('Baseline has an unexpected shape');
    if (Object.keys(candidate).some((key) => !keys.includes(key)))
      throw new InvalidBaseline('Baseline has an unknown field');
    return candidate as Record<string, unknown>;
  };
  const root = record(value, ['version', 'diagnostics']);
  if (root.version !== 1 || !Array.isArray(root.diagnostics))
    throw new InvalidBaseline('Expected a version 1 baseline with a diagnostics array');
  const seen = new Set<string>();
  const diagnostics = root.diagnostics.map((item): BaselineEntry => {
    const { path, message, count } = record(item, ['path', 'message', 'count']);
    if (typeof path !== 'string' || typeof message !== 'string' || !Number.isSafeInteger(count) || Number(count) < 1)
      throw new InvalidBaseline('Baseline entry requires a path, a message and a positive count');
    const key = identity({ path, message });
    if (seen.has(key)) throw new InvalidBaseline(`Duplicate baseline entry: ${path}: ${message}`);
    seen.add(key);
    return { path, message, count: Number(count) };
  });
  return { version: 1, diagnostics };
}

export function formatBaseline(baseline: AuthoringBaseline): string {
  return `${JSON.stringify(baseline, null, 2)}\n`;
}

export function compareBaseline(
  baseline: AuthoringBaseline,
  diagnostics: readonly AuthoringDiagnostic[],
): BaselineComparison {
  const known = new Map(baseline.diagnostics.map((entry) => [identity(entry), entry]));
  const current = baselineOf(diagnostics);
  const remaining = new Map(current.diagnostics.map((entry) => [identity(entry), entry.count]));
  return {
    added: current.diagnostics.flatMap((entry) => {
      const count = entry.count - (known.get(identity(entry))?.count ?? 0);
      const locations = diagnostics.filter((d) => identity(d) === identity(entry));
      return count > 0 ? [{ ...entry, count, locations }] : [];
    }),
    removed: baseline.diagnostics.flatMap((entry) => {
      const count = entry.count - (remaining.get(identity(entry)) ?? 0);
      return count > 0 ? [{ ...entry, count }] : [];
    }),
  };
}
