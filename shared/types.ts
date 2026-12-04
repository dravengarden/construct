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

import type { ConfigError, ResolvedBoard } from './reviewConfig';

/**
 * Review state:
 * - `ok`: file valid, Storybook reachable, boards resolved.
 * - `invalid`: the file (or its boards/stories) has errors; the last good
 *   version keeps rendering.
 * - `missing`: the registered file no longer exists (e.g. the worktree was
 *   cleaned up); feedback is kept.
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
  /** True when the Storybook serves the review bridge (`/sbr-build.json`). */
  bridge: boolean;
  bridgeProtocol: number | null;
  addonVersion: string | null;
  boardCount: number;
  openComments: number;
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

export interface CommentContext {
  review: string;
  buildId: string | null;
  boardKey: string;
  storyId: string;
  variantName: string | null;
  device: string;
  orientation: Orientation;
  shell: Shell;
  keyboard: { mode: KeyboardMode; layout: KeyboardLayout; height: number; open: boolean };
  args: Record<string, unknown>;
  settings: Record<string, unknown>;
}

export interface CommentTarget {
  selector: string;
  component: string | null;
  text: string;
  rect: { top: number; left: number; width: number; height: number };
}

export type CommentStatus = 'open' | 'resolved';

export interface FeedbackComment {
  id: string;
  review: string;
  boardKey: string;
  storyId: string;
  buildId: string | null;
  body: string;
  context: CommentContext | null;
  target: CommentTarget | null;
  createdAt: string;
  author: string;
  status: CommentStatus;
  statusNote: string | null;
  statusActor: string | null;
  statusAt: string | null;
}

export type VerdictValue = 'up' | 'down';

export interface Verdict {
  boardKey: string;
  storyId: string;
  value: VerdictValue;
  actor: string;
  updatedAt: string;
}

export interface FeedbackView {
  review: string;
  comments: FeedbackComment[];
  verdicts: Verdict[];
}

export interface NewCommentRequest {
  review: string;
  storyId: string;
  buildId: string | null;
  body: string;
  context: CommentContext;
  target: CommentTarget | null;
}

export interface VerdictRequest {
  review: string;
  storyId: string;
  value: VerdictValue | null;
}

export interface NavigateTarget {
  review: string;
  board?: string;
  story?: string;
  device?: string;
  o?: 'p' | 'l';
  shell?: Shell;
}

export type ServerEvent =
  | { type: 'review-changed'; ids: string[] }
  | { type: 'feedback-changed'; review: string }
  | { type: 'navigate'; target: NavigateTarget; seq: number; at: number }
  | { type: 'snapshot-ready'; review: string; buildId: string; storyId: string; device: string };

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
