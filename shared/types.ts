/** API shapes shared by the service, CLI, and Host. */

export interface SafeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface DeviceGeometry {
  viewport: { width: number; height: number };
  offset: { top: number; left: number };
  chrome: { top: number; bottom: number };
  safe: SafeInsets;
  screen: { width: number; height: number };
  keyboardHeight: number;
}

export type DeviceKind = 'phone' | 'tablet' | 'desktop';
export type Orientation = 'portrait' | 'landscape';
export type Shell = 'browser' | 'pwa' | 'native';

export interface ManifestDevice {
  id: string;
  name: string;
  kind: DeviceKind;
  platform: 'ios' | 'ipados' | 'android' | 'desktop';
  width: number;
  height: number;
  cornerRadius: number;
  topCutout: string;
  hasHomeIndicator: boolean;
  /** Keyed by `<orientation>:<shell>`. */
  geometry: Record<string, DeviceGeometry>;
}

export type { ConfigError, ResolvedBoard as Board } from './reviewConfig';

import type { CanvasNavigateTarget } from './canvasNavigation';
import type { ConfigError, ResolvedBoard } from './reviewConfig';

/**
 * Review state:
 * - `ok`: file valid, Storybook reachable, boards resolved.
 * - `invalid`: the file (or its boards/stories) has errors; the last good
 *   version keeps rendering.
 * - `missing`: the registered file no longer exists (e.g. the worktree was
 *   cleaned up).
 * - `unreachable`: the Storybook does not answer (e.g. the preview expired).
 * - `loading`: not read yet.
 */
export type ReviewState = 'ok' | 'invalid' | 'missing' | 'unreachable' | 'loading';

export interface ReviewSummary {
  id: string;
  title: string;
  path: string;
  state: ReviewState;
  /** Human/AI readable reason for a non-ok state. */
  message: string | null;
  errors: ConfigError[];
  storybook: string | null;
  buildId: string | null;
  /**
   * Identity of the published content that snapshots belong to: the build id,
   * or a digest of the preview document and index for a plain Storybook.
   * Null when content changes cannot be detected (a dev server).
   */
  captureKey: string | null;
  /** True for a site of `construct-build`, which has a manifest and no bridge. */
  site: boolean;
  /** True when the Storybook serves the review bridge (`/sbr-build.json`). */
  bridge: boolean;
  bridgeProtocol: number | null;
  addonVersion: string | null;
  boardCount: number;
  registeredAt: string;
  lastReadAt: string | null;
  missingSince: string | null;
  hidden: boolean;
}

export interface ReviewDetail extends ReviewSummary {
  description: string | null;
  devices: ManifestDevice[];
  boards: ResolvedBoard[];
}

export type KeyboardMode = 'auto' | 'pinned' | 'off';
export type KeyboardLayout = 'ios-en' | 'ios-zh' | 'ipad-docked' | 'ipad-floating' | 'hardware' | 'none';

export interface NavigateTarget {
  review: string;
  board?: string;
  story?: string;
  device?: string;
  o?: 'p' | 'l';
  shell?: Shell;
}

export type ServerEvent =
  | { type: 'review-changed' | 'review_updated'; ids: string[] }
  | { type: 'navigate'; target: NavigateTarget; seq: number; at: number }
  | { type: 'canvas-navigate'; target: CanvasNavigateTarget; seq: number; at: number }
  | { type: 'canvas-removed'; id: string }
  | { type: 'canvas-renders'; id: string; keys: string[] }
  | { type: 'canvas-changed'; ids: string[]; sessionId: string; incarnation: string; indexRevision: number }
  | {
      type: 'snapshot-ready' | 'snapshot-failed';
      review: string;
      captureKey: string;
      storyId: string;
      device: string;
      scheme: 'light' | 'dark';
    };

/** Which snapshots of one scheme the Host can show now; the rest are queued. */
export interface SnapshotState {
  captureKey: string | null;
  ready: string[];
  failed: string[];
}

export const HOST_PARAMS = {
  review: 'review',
  board: 'board',
  story: 'story',
  device: 'device',
  orientation: 'o',
  shell: 'shell',
  keyboard: 'kb',
} as const;

/** Build a Host URL from view parameters (unknown keys are never emitted). */
export function hostUrl(
  origin: string,
  p: Partial<{
    review: string;
    board: string;
    story: string;
    device: string;
    o: 'p' | 'l';
    shell: Shell;
    kb: KeyboardMode;
  }>,
): string {
  const url = new URL('/', origin);
  for (const [k, v] of Object.entries(p)) {
    if (typeof v === 'string' && v) url.searchParams.set(k, v);
  }
  return url.toString();
}
