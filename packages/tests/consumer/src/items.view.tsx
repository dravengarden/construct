import type { Item } from './items.domain.ts';

export function ItemsView({ items, revision }: { items: readonly Item[]; revision?: number }) {
  return (
    <ul data-revision={revision}>
      {items.map((item) => (
        <li key={item.id}>{item.note ?? item.id}</li>
      ))}
    </ul>
  );
}
