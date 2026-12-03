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

export interface Board {
  key: string;
  importPath: string;
  title: string;
  draft: boolean;
  stories: Array<{ id: string; name: string }>;
}

export interface Publication {
  /** Site host label, e.g. `storybook-cowboy-12-ab12cd34ef`. Opaque. */
  label: string;
  host: string;
  url: string;
  project: string;
  worktreeKey: string;
  branch: string;
  head: string;
  dirty: boolean;
  builtAt: string;
  expiresAt: string;
  buildId: string | null;
  /** True when the publication carries the review bridge (build manifest). */
  bridge: boolean;
  bridgeProtocol: number | null;
  addonVersion: string | null;
  boardCount: number;
  draftBoardCount: number;
  /** Open comments for this worktree, including expired publications. */
  openComments: number;
}

export interface PublicationDetail extends Publication {
  devices: ManifestDevice[];
  boards: Board[];
}

export type KeyboardMode = 'auto' | 'pinned' | 'off';
export type KeyboardLayout = 'ios-en' | 'ios-zh' | 'ipad-docked' | 'ipad-floating' | 'hardware' | 'none';

export interface CommentContext {
  publication: string;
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
  project: string;
  worktreeKey: string;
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
  project: string;
  worktreeKey: string;
  comments: FeedbackComment[];
  verdicts: Verdict[];
}

export interface NewCommentRequest {
  publication: string;
  storyId: string;
  buildId: string | null;
  body: string;
  context: CommentContext;
  target: CommentTarget | null;
}

export interface VerdictRequest {
  publication: string;
  storyId: string;
  value: VerdictValue | null;
}

export type ServerEvent =
  | { type: 'publication-changed'; labels: string[] }
  | { type: 'feedback-changed'; project: string; worktreeKey: string };

export const HOST_PARAMS = {
  publication: 'pub',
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
    pub: string;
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
