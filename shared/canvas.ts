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

export function canvasCells(boards: Board[], devices: ManifestDevice[]): CanvasCell[] {
  const kinds = new Map(devices.map((d) => [d.id, d.kind]));
  const out: CanvasCell[] = [];
  for (const b of boards) {
    const ids = boardDevices(b, devices);
    for (const s of b.stories) {
      for (const device of ids) {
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

/** Snapshot file name for a cell (story ids and device ids are already restricted). */
export function snapshotName(storyId: string, device: string): string | null {
  if (!SAFE.test(storyId) || !SAFE.test(device)) return null;
  return `${storyId}@${device.replaceAll(':', '_')}.png`;
}
