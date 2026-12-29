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
 * - `ok`: file valid, site reachable, boards resolved.
 * - `invalid`: the file (or its boards/stories) has errors; the last good
 *   version keeps rendering.
 * - `missing`: the registered file no longer exists (e.g. the worktree was
 *   cleaned up).
 * - `unreachable`: the site does not answer (e.g. the preview expired).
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
  /** Origin of the site under review. */
  site: string | null;
  /** The published build; snapshots belong to it. */
  buildId: string | null;
  boardCount: number;
  registeredAt: string;
  lastReadAt: string | null;
  missingSince: string | null;
  hidden: boolean;
}

export interface ReviewDetail extends ReviewSummary {
  description: string | null;
  boards: ResolvedBoard[];
}

export interface NavigateTarget {
  review: string;
  board?: string;
  story?: string;
  device?: string;
  o?: 'p' | 'l';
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
      buildId: string;
      storyId: string;
      device: string;
      scheme: 'light' | 'dark';
    };

/** Which snapshots of one scheme the Host can show now; the rest are queued. */
export interface SnapshotState {
  buildId: string | null;
  ready: string[];
  failed: string[];
}

/** Build a Host URL from view parameters (unknown keys are never emitted). */
export function hostUrl(
  origin: string,
  p: Partial<{
    review: string;
    board: string;
    story: string;
    device: string;
    o: 'p' | 'l';
  }>,
): string {
  const url = new URL('/', origin);
  for (const [k, v] of Object.entries(p)) {
    if (typeof v === 'string' && v) url.searchParams.set(k, v);
  }
  return url.toString();
}
