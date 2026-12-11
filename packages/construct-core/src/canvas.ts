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
export function frame(title: string, story: StoryRef, options: FrameOptions) {
  if (!isDeviceId(options.device)) throw new Error('Unknown catalogue device');
  return { kind: 'frame' as const, title, story, options };
}
export function variants(story: StoryRef, glob: `./drafts/${string}/*.variant.tsx`) {
  if (!/^\.\/drafts\/[A-Za-z0-9_-]+\/\*\.variant\.tsx$/.test(glob)) throw new Error('Invalid literal Variant glob');
  return { kind: 'variants' as const, story, glob };
}
export function section(title: string, children: readonly (ReturnType<typeof frame> | ReturnType<typeof variants>)[]) {
  return { title, children };
}
export function canvas(document: { readonly title: string; readonly sections: readonly ReturnType<typeof section>[] }) {
  return document;
}
