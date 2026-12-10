import type { Spec } from '@json-render/core';
import { z } from 'zod';
import { type Bar, barSchema } from '../packages/construct-core/src/bar';

export {
  BAR_BYTES,
  type Bar,
  type BarItem,
  type BarResult,
  type BarSummary,
  BUILD_BAR_BYTES,
  barSchema,
  validateBar,
} from '../packages/construct-core/src/bar';

export function barSpec(bar: Bar): Spec {
  return {
    root: bar[0]!.id,
    elements: Object.fromEntries(
      bar.map(({ id, type, ...item }) => {
        const { children, ...props } = item as typeof item & { children?: string[] };
        return [
          id,
          {
            type,
            props: {
              ...props,
              id,
              ...('bind' in props ? { value: { $bindState: `/pending/${props.bind.replace('.', '/')}` } } : {}),
            },
            children: children ?? [],
            ...(type === 'Action' ? { on: { press: { action: 'press', params: { id } } } } : {}),
          },
        ];
      }),
    ),
  };
}

export function barCatalog(): string {
  return [
    'parameters.review.bar: static JSON array (replaces the meta array), or false to disable.',
    'First element: Bar. IDs are unique. Every element is mounted exactly once. ActionMenu children are Actions.',
    'Limits: 64 elements, 3 levels, 16 KiB. Segment controls fall back to Select outside 2–4 options.',
    'Pin dangerous actions to the menu. Smaller priority numbers appear first.',
    JSON.stringify(z.toJSONSchema(barSchema), null, 2),
  ].join('\n');
}
