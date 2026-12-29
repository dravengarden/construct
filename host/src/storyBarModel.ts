import type { StateStore } from '@json-render/core';
import type { Bar, BarItem } from '../../shared/storyBar';

type Scalar = string | number | boolean;

/** What the inline and overflow renderers of the bar need from its store. */
export interface StoryBarViewModel {
  readonly store: StateStore;
  configure(bar: Bar): void;
  readonly enabled: boolean;
  readonly settingPending: boolean;
  read(bind: string): unknown;
  options(bind: string): { value: Scalar | null; label: string }[];
  writePath(path: string, value: unknown, item?: Extract<BarItem, { bind: string }>): void;
  available(item: BarItem): boolean;
  press(item: BarItem): void;
}

export function visible(item: BarItem, read: (bind: string) => unknown): boolean {
  if (!('visibleWhen' in item) || !item.visibleWhen) return true;
  const condition = item.visibleWhen;
  const value = read(condition.bind);
  return 'eq' in condition ? value === condition.eq : value !== condition.neq;
}

const danger = (item: BarItem) => item.type === 'Action' && item.tone === 'danger';

export function barLayout(items: BarItem[], width: number, widths: ReadonlyMap<string, number>, overflow: number) {
  if (width < 160) return { collapsed: true, ids: [] as string[] };
  const candidates = items.filter(
    (item) => !('pin' in item && item.pin === 'menu') && !danger(item) && widths.has(item.id),
  );
  const weight = (item: BarItem) =>
    ('pin' in item && item.pin === 'bar' ? 0 : 10) + ('priority' in item ? (item.priority ?? 3) : 3);
  candidates.sort((a, b) => weight(a) - weight(b));
  let available = width - overflow;
  const selected = new Set<string>();
  for (const item of candidates) {
    const size = widths.get(item.id)!;
    if (size <= available) {
      available -= size;
      selected.add(item.id);
    }
  }
  return { collapsed: false, ids: items.filter((item) => selected.has(item.id)).map((item) => item.id) };
}
