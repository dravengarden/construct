import { sitePage } from '../../shared/site';
import type { KeyboardMode, ManifestDevice, Orientation, Shell } from '../../shared/types';

export type ViewMode = 'canvas' | 'focus' | 'page';

export interface ViewState {
  /** `canvas`: every variant on a pan/zoom canvas. `focus`: one frame with full controls. */
  mode: ViewMode;
  review: string | null;
  board: string | null;
  story: string | null;
  device: string;
  orientation: Orientation;
  shell: Shell;
  kb: KeyboardMode;
}

export const DEFAULT_VIEW: ViewState = {
  mode: 'canvas',
  review: null,
  board: null,
  story: null,
  device: 'desktop-1512',
  orientation: 'portrait',
  shell: 'browser',
  kb: 'auto',
};

const SHELLS: Shell[] = ['browser', 'pwa', 'native'];
const KB: KeyboardMode[] = ['auto', 'pinned', 'off'];

export function parseView(search: string): ViewState {
  const q = new URLSearchParams(search);
  const str = (k: string, re: RegExp) => {
    const v = q.get(k);
    return v && re.test(v) ? v : null;
  };
  const shell = q.get('shell') as Shell | null;
  const kb = q.get('kb') as KeyboardMode | null;
  return {
    mode: q.get('mode') === 'focus' ? 'focus' : q.get('mode') === 'page' ? 'page' : 'canvas',
    review: str('review', /^[a-z0-9][a-z0-9-]{0,62}$/),
    board: str('board', /^[^\0]{1,1024}$/),
    story: str('story', /^[a-z0-9-]{1,512}$/),
    device: str('device', /^[A-Za-z0-9:._-]{1,64}$/) ?? DEFAULT_VIEW.device,
    orientation: q.get('o') === 'l' ? 'landscape' : 'portrait',
    shell: shell && SHELLS.includes(shell) ? shell : DEFAULT_VIEW.shell,
    kb: kb && KB.includes(kb) ? kb : DEFAULT_VIEW.kb,
  };
}

export function serializeView(v: ViewState): string {
  const q = new URLSearchParams();
  if (v.mode !== 'canvas') q.set('mode', v.mode);
  if (v.review) q.set('review', v.review);
  if (v.board) q.set('board', v.board);
  if (v.story) q.set('story', v.story);
  q.set('device', v.device);
  q.set('o', v.orientation === 'landscape' ? 'l' : 'p');
  q.set('shell', v.shell);
  q.set('kb', v.kb);
  return `?${q}`;
}

/** Review view spec; the scheme (5th field) makes the app follow the Host's appearance. */
export function viewSpec(v: Pick<ViewState, 'device' | 'orientation' | 'shell'>, scheme?: 'light' | 'dark'): string {
  const parts = ['1', v.device, v.orientation === 'landscape' ? 'l' : 'p', v.shell];
  if (scheme) parts.push(scheme === 'dark' ? 'd' : 'l');
  return parts.join('~');
}

export function storyFrameUrl(
  storybookUrl: string,
  storyId: string,
  v: ViewState,
  review: boolean,
  scheme?: 'light' | 'dark',
  kind?: ManifestDevice['kind'],
): string {
  const u = sitePage(storybookUrl, storyId, { theme: scheme, kind });
  u.searchParams.set('viewMode', 'story');
  if (review) u.searchParams.set('sbr', viewSpec(v, scheme));
  return u.toString();
}

export function standaloneUrl(storybookUrl: string, storyId: string): string {
  const u = sitePage(storybookUrl, storyId);
  u.searchParams.set('viewMode', 'story');
  return u.toString();
}
