import { type DeviceId, isDeviceId } from '@construct/device-catalogue';
import type { Theme } from './environment';

// Structural CSF 4 factory shape, not a React component or a parallel Story.
export interface StoryRef {
  readonly input: object;
  readonly meta: { readonly input: object };
}
export interface FrameOptions {
  readonly device: DeviceId;
  readonly fixture?: string;
  readonly theme?: Theme;
}
export function frame<const Title extends string>(title: Title, story: StoryRef, options: FrameOptions) {
  if (!isDeviceId(options.device)) throw new Error('Unknown catalogue device');
  return { kind: 'frame' as const, title, story, options };
}
export function variants(story: StoryRef, glob: `./drafts/${string}/*.variant.tsx`) {
  if (!/^\.\/drafts\/[A-Za-z0-9_-]+\/\*\.variant\.tsx$/.test(glob)) throw new Error('Invalid literal Variant glob');
  return { kind: 'variants' as const, story, glob };
}
type Entry = ReturnType<typeof frame> | ReturnType<typeof variants>;
type FrameNames<C extends readonly Entry[]> = Extract<C[number], { kind: 'frame' }>['title'];
export function section<const C extends readonly Entry[]>(
  title: string,
  children: C,
  options?: { readonly flow: readonly [FrameNames<C>, FrameNames<C>, ...FrameNames<C>[]] },
) {
  if (options) {
    const names = new Set(children.flatMap((entry) => (entry.kind === 'frame' ? [entry.title] : [])));
    if (
      options.flow.length < 2 ||
      new Set(options.flow).size !== options.flow.length ||
      options.flow.some((name) => !names.has(name))
    )
      throw new Error('Flow requires distinct named Frames in its Section');
  }
  return { title, children, ...(options ? { flow: options.flow } : {}) };
}
export function canvas(document: { readonly title: string; readonly sections: readonly ReturnType<typeof section>[] }) {
  return document;
}
