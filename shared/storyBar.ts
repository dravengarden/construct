import type { Spec } from '@json-render/core';
import { z } from 'zod';

export const BAR_BYTES = 16 * 1024;
export const BUILD_BAR_BYTES = 512 * 1024;
const key = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const bind = z.string().regex(/^(args|settings)\.[A-Za-z0-9_-]{1,64}$/);
const label = z.string().min(1).max(64);
const scalar = z.union([z.string().max(64), z.number(), z.boolean(), z.null()]);
const visibility = z.union([z.strictObject({ bind, eq: scalar }), z.strictObject({ bind, neq: scalar })]);
const placement = {
  priority: z.number().int().min(1).max(5).optional(),
  pin: z.enum(['bar', 'menu']).optional(),
  visibleWhen: visibility.optional(),
};
const control = { id: key, label, bind, ...placement };
export const barSchema = z
  .array(
    z.discriminatedUnion('type', [
      z.strictObject({ id: key, type: z.literal('Bar'), children: z.array(key).max(64) }),
      z.strictObject({ ...control, type: z.literal('Select') }),
      z.strictObject({ ...control, type: z.literal('Segmented') }),
      z.strictObject({ ...control, type: z.literal('Toggle') }),
      z.strictObject({
        ...control,
        type: z.literal('Stepper'),
        min: z.number(),
        max: z.number(),
        step: z.number().positive(),
      }),
      z.strictObject({
        id: key,
        type: z.literal('Action'),
        label,
        action: key,
        ...placement,
        icon: z.enum(['play', 'pause', 'step', 'refresh', 'send', 'stop', 'bolt', 'plug', 'unplug']).optional(),
        tone: z.enum(['default', 'danger']).optional(),
        confirm: z.string().min(1).max(160).optional(),
      }),
      z.strictObject({ id: key, type: z.literal('ActionMenu'), label, children: z.array(key).max(64), ...placement }),
      z.strictObject({ id: key, type: z.literal('Divider') }),
    ]),
  )
  .min(1)
  .max(64)
  .superRefine((elements, ctx) => {
    const issue = (index: number, message: string, field?: string) =>
      ctx.addIssue({ code: 'custom', path: field ? [index, field] : [index], message });
    const ids = new Map<string, number>();
    elements.forEach((item, i) => {
      if (ids.has(item.id)) issue(i, 'duplicate id', 'id');
      ids.set(item.id, i);
      if ((item.type === 'Bar') !== (i === 0)) issue(i, 'expected exactly one Bar, at index 0', 'type');
      if (item.type === 'Stepper' && item.min > item.max) issue(i, 'min exceeds max', 'min');
    });
    const visited = new Set<number>();
    const visit = (i: number, depth: number) => {
      if (visited.has(i) || depth > 3) {
        issue(i, 'cycle, duplicate mount, or depth exceeds 3');
        return;
      }
      visited.add(i);
      const item = elements[i]!;
      if (!('children' in item)) return;
      for (const id of item.children) {
        const child = ids.get(id);
        if (child === undefined) issue(i, `unknown child ${id}`, 'children');
        else if (item.type === 'ActionMenu' && elements[child]!.type !== 'Action')
          issue(i, 'ActionMenu children must be Actions', 'children');
        else visit(child, depth + 1);
      }
    };
    visit(0, 1);
    elements.forEach((_, i) => {
      if (!visited.has(i)) issue(i, 'unmounted element');
    });
  });

export type Bar = z.infer<typeof barSchema>;
export type BarItem = Bar[number];
export type BarResult =
  | { state: 'ok'; bar: Bar }
  | { state: 'absent' | 'false' }
  | { state: 'invalid'; warnings: string[] };
export type BarSummary = { state: BarResult['state'] | 'pending'; warnings?: string[] };

export function validateBar(value: unknown, storyId: string): BarResult {
  if (value === undefined) return { state: 'absent' };
  if (value === false) return { state: 'false' };
  const invalid = (warnings: string[]): BarResult => ({ state: 'invalid', warnings });
  try {
    if (new TextEncoder().encode(JSON.stringify(value)).length > BAR_BYTES)
      return invalid([`${storyId} parameters.review.bar: too large`]);
  } catch {
    return invalid([`${storyId} parameters.review.bar: expected static JSON`]);
  }
  const parsed = barSchema.safeParse(value);
  return parsed.success
    ? { state: 'ok', bar: parsed.data }
    : invalid(
        parsed.error.issues.map(
          (issue) =>
            `${storyId} parameters.review.bar${issue.path.map((part) => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`)).join('')}: ${issue.message}`,
        ),
      );
}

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
