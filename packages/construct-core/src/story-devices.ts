// The devices that Canvas documents declare for the stories of a Storybook.
// Loaded only for --canvas: it needs the TypeScript parser and the catalogue.
import { readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { type DeviceId, deviceFor, frameGeometry } from '@construct/device-catalogue';
import { authoringFiles } from './authoring';
import { indexCanvas, SourceSyntaxError } from './indexer';
import { readStories, StoryCheckInputError, type StoryWindow } from './story-check';

// The web view of the device in a browser, held upright: what a Canvas Frame
// shows before the reviewer turns it or changes its shell.
export function deviceWindow(id: DeviceId): StoryWindow {
  const { device, viewport, geometry, touch } = frameGeometry(id, 'portrait', 'browser');
  return {
    device: id,
    width: viewport.width,
    height: viewport.height,
    screen: geometry.screen,
    pixelRatio: device.pixelRatio,
    touch,
  };
}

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

  const devices = new Map<string, Set<DeviceId>>();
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
      devices.set(id, (devices.get(id) ?? new Set()).add(deviceFor(entry.device).id));
    }
  }
  return new Map([...devices].map(([id, declared]) => [id, [...declared].map(deviceWindow)]));
}
