/**
 * Canvas layout shared by the Host (rendering) and the service (snapshots):
 * one row per board, one group per variant, one frame per device.
 */
import type { Board, ManifestDevice, Orientation, Shell } from './types';

/** Devices shown per variant when a board does not list its own. */
export const DEFAULT_CANVAS_DEVICES = ['desktop-1512', 'iphone18Pro'];

export interface CanvasCell {
  boardKey: string;
  storyId: string;
  device: string;
  orientation: Orientation;
  shell: Shell;
}

/** Canvas shell per device kind: desktop browser; phones/tablets as installed web apps. */
export function canvasShell(kind: ManifestDevice['kind'] | undefined): Shell {
  return kind === 'desktop' || kind === undefined ? 'browser' : 'pwa';
}

export function boardDevices(board: Board, devices: ManifestDevice[]): string[] {
  const known = new Set(devices.map((d) => d.id));
  const wanted = (board.devices?.length ? board.devices : DEFAULT_CANVAS_DEVICES).filter(
    (id) => known.has(id) || id.startsWith('custom:'),
  );
  if (wanted.length) return wanted.slice(0, 4);
  // Plain-mode Storybooks (no device table): one desktop frame.
  return devices.length ? [devices[0]!.id] : ['desktop-1512'];
}

/**
 * Map a story's declared device to the manifest's id: exact ids pass,
 * kebab-case Apple ids (`iphone-18-pro`) become camelCase (`iphone18Pro`),
 * and `desktop` means the board's desktop devices (or the default desktop).
 */
function normalizeDevice(id: string, devices: ManifestDevice[], boardIds: string[]): string[] {
  const known = new Set(devices.map((d) => d.id));
  if (known.has(id) || id.startsWith('custom:')) return [id];
  if (id === 'desktop') {
    const kind = new Map(devices.map((d) => [d.id, d.kind]));
    const desktops = boardIds.filter((x) => kind.get(x) === 'desktop');
    if (desktops.length) return desktops;
    const fallback = devices.find((d) => d.kind === 'desktop');
    return fallback ? [fallback.id] : [];
  }
  const camel = id.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
  return known.has(camel) ? [camel] : [];
}

/**
 * Devices one variant is shown on: the variant's own devices (from the
 * review file, else declared by the story) when they resolve, otherwise the
 * board's devices.
 */
export function storyDevices(board: Board, story: Board['stories'][number], devices: ManifestDevice[]): string[] {
  const boardIds = boardDevices(board, devices);
  if (story.devices?.length) {
    const ids = [...new Set(story.devices.flatMap((d) => normalizeDevice(d, devices, boardIds)))];
    if (ids.length) return ids.slice(0, 4);
  }
  return boardIds;
}

export function canvasCells(boards: Board[], devices: ManifestDevice[]): CanvasCell[] {
  const kinds = new Map(devices.map((d) => [d.id, d.kind]));
  const out: CanvasCell[] = [];
  for (const b of boards) {
    for (const s of b.stories) {
      for (const device of storyDevices(b, s, devices)) {
        out.push({
          boardKey: b.key,
          storyId: s.id,
          device,
          orientation: 'portrait',
          shell: canvasShell(kinds.get(device)),
        });
      }
    }
  }
  return out;
}

const SAFE = /^[A-Za-z0-9:._-]{1,512}$/;

export type Scheme = 'light' | 'dark';
export const SCHEMES: readonly Scheme[] = ['dark', 'light'];

/**
 * Snapshot file name for a cell in one colour scheme (story ids and device
 * ids are already restricted). Snapshots are captured per scheme so they match
 * live frames, which receive the Host's scheme in their view spec.
 */
export function snapshotName(storyId: string, device: string, scheme: Scheme): string | null {
  if (!SAFE.test(storyId) || !SAFE.test(device)) return null;
  return `${storyId}@${device.replaceAll(':', '_')}@${scheme}.png`;
}

/** Image sizes kept per snapshot: `l` is the full capture (`.png`), the others are reduced WebP copies. */
export type SnapshotTier = 's' | 'm' | 'l';
/** Longest edge of the reduced copies, in device pixels. */
export const SNAPSHOT_EDGE = { s: 512, m: 1280 } as const;

export function snapshotFile(name: string, tier: SnapshotTier): string {
  return tier === 'l' ? name : name.replace(/\.png$/, `.${tier}.webp`);
}
