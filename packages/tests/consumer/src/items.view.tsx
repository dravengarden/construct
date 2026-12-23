import type { Ref } from 'react';
import type { Item } from './items.domain.ts';

export interface ItemsProps {
  items: readonly Item[];
  revision?: number;
  list?: Ref<HTMLUListElement>;
}
export function ItemsView({ items, revision, list }: ItemsProps) {
  return (
    <ul ref={list} data-revision={revision}>
      {items.map((item) => (
        <li key={item.id}>{item.note ?? item.id}</li>
      ))}
    </ul>
  );
}
