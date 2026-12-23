// The devices and settings that Canvas documents declare for the stories of a Storybook.
// Loaded only for --canvas: it needs the TypeScript parser and the catalogue.
import { readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { type DeviceId, frameGeometry } from '@construct/device-catalogue';
import { authoringFiles } from './authoring';
import type { FrameOptions } from './canvas';
import { indexCanvas, SourceSyntaxError } from './indexer';
import { readStories, StoryCheckInputError, type StorySettings, type StoryWindow, windowName } from './story-check';

// What a Frame shows: the web view of its device in its shell, with the
// settings that it declares. A declared default is the same as an omitted one.
export function frameWindow(frame: Omit<FrameOptions, 'fixture'>): StoryWindow {
  const { orientation = 'portrait', shell = 'browser', theme, textScale = 1, reducedMotion } = frame;
  const { device, viewport, geometry, touch } = frameGeometry(frame.device, orientation, shell);
  const insets = Object.values(geometry.safe).some((inset) => inset > 0);
  // The web view of a tablet browser has a safe area. It was not applied
  // before a Frame could name its shell, so only a Frame that does gets it.
  const implicit = frame.orientation === undefined && frame.shell === undefined;
  const safeArea = insets && !implicit ? geometry.safe : undefined;
  const settings: StorySettings = {
    ...(orientation === 'landscape' ? { orientation } : {}),
    ...(shell !== 'browser' || (safeArea && orientation === 'portrait') ? { shell } : {}),
    ...(theme === 'dark' ? { theme } : {}),
    ...(textScale === 1 ? {} : { textScale }),
    ...(reducedMotion ? { reducedMotion } : {}),
  };
  return {
    device: frame.device,
    width: viewport.width,
    height: viewport.height,
    screen: geometry.screen,
    pixelRatio: device.pixelRatio,
    touch,
    ...(safeArea ? { safeArea } : {}),
    ...(Object.keys(settings).length ? { settings } : {}),
  };
}
// The device in a browser, held upright.
export const deviceWindow = (device: DeviceId): StoryWindow => frameWindow({ device });

// `paths` are Canvas documents or directories that contain some. Storybook
// records story files relative to the directory in which it was built.
export async function declaredWindows(
  storybook: string,
  paths: readonly string[],
  projectRoot = process.cwd(),
): Promise<ReadonlyMap<string, readonly StoryWindow[]>> {
  const documents = new Set<string>();
  for (const path of paths) {
    const absolute = resolve(projectRoot, path);
    const found = statSync(absolute, { throwIfNoEntry: false });
    const files = found?.isDirectory() ? authoringFiles(absolute) : found?.isFile() ? [absolute] : [];
    const canvases = files.filter((file) => file.endsWith('.canvas.ts'));
    if (!canvases.length) throw new StoryCheckInputError(`No Canvas document (*.canvas.ts): ${path}`);
    for (const file of canvases) documents.add(file);
  }
  const key = (file: string, name: string) => `${file.replace(/\.[cm]?[jt]sx?$/, '')}\n${name}`;
  const ids = new Map<string, string>();
  for (const story of await readStories(storybook))
    if (story.importPath && story.exportName)
      ids.set(key(resolve(projectRoot, story.importPath), story.exportName), story.id);

  // By name, so that equal Frames are rendered once.
  const windows = new Map<string, Map<string, StoryWindow>>();
  for (const file of [...documents].sort()) {
    const shown = relative(projectRoot, file);
    let index: ReturnType<typeof indexCanvas>;
    try {
      index = indexCanvas(shown, readFileSync(file, 'utf8'));
    } catch (error) {
      throw error instanceof SourceSyntaxError ? new StoryCheckInputError(error.message) : error;
    }
    for (const entry of index.sections.flatMap((section) => section.entries)) {
      if (entry.kind !== 'frame') continue;
      const { module, exported } = entry.story;
      const id = ids.get(key(resolve(dirname(file), module), exported));
      // Rendering it in the default window instead would hide the mistake.
      if (!id)
        throw new StoryCheckInputError(
          `${shown}:${entry.at.line}: Frame "${entry.title}" shows ${exported} from ${module}, which is not in the ` +
            'Storybook. Build it again, and run this command in the directory where it was built',
        );
      const window = frameWindow(entry);
      const declared = windows.get(id) ?? new Map<string, StoryWindow>();
      const name = windowName(window);
      if (!declared.has(name)) declared.set(name, window);
      windows.set(id, declared);
    }
  }
  return new Map([...windows].map(([id, declared]) => [id, [...declared.values()]]));
}
