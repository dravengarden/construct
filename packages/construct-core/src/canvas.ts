import {
  type DeviceId,
  deviceFor,
  isDeviceId,
  ORIENTATIONS,
  type Orientation,
  SHELLS,
  type Shell,
} from '@construct/device-catalogue';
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
  // construct-stories applies these. In the interactive Canvas the reviewer
  // chooses the orientation and the shell.
  readonly orientation?: Orientation;
  // A browser tab, a web app on the home screen, or a native app's web view.
  readonly shell?: Shell;
  // Factor on the browser's default font size.
  readonly textScale?: number;
  readonly reducedMotion?: boolean;
}
export const TEXT_SCALES = { min: 0.5, max: 4 } as const;
// One rule for the value DSL and for the index of its source.
export function frameSettingProblem(
  device: DeviceId,
  settings: Readonly<Partial<Record<'orientation' | 'shell' | 'textScale' | 'reducedMotion', unknown>>>,
): string | undefined {
  const { orientation, shell, textScale, reducedMotion } = settings;
  if (orientation !== undefined && !ORIENTATIONS.includes(orientation as Orientation)) return 'Unknown orientation';
  if (orientation === 'landscape' && deviceFor(device).kind === 'desktop') return 'A desktop device has no orientation';
  if (shell !== undefined && !SHELLS.includes(shell as Shell)) return 'Unknown shell';
  if (
    textScale !== undefined &&
    !(typeof textScale === 'number' && textScale >= TEXT_SCALES.min && textScale <= TEXT_SCALES.max)
  )
    return `Text scale must be a number from ${TEXT_SCALES.min} to ${TEXT_SCALES.max}`;
  if (reducedMotion !== undefined && typeof reducedMotion !== 'boolean') return 'Reduced motion must be true or false';
  return undefined;
}
export function frame<const Title extends string>(title: Title, story: StoryRef, options: FrameOptions) {
  if (!isDeviceId(options.device)) throw new Error('Unknown catalogue device');
  const problem = frameSettingProblem(options.device, options);
  if (problem) throw new Error(problem);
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
