// Actual user-owned Vite document entry, not a second Story format.
import { provisionDocumentEnvironment } from '@construct/core/environment';
import { type BootEnvironment, normalizeBoot, type StoryReference } from '@construct/core/identity';
import type { FrameIdentity } from '@construct/core/registry-contract';
import { frameGeometry } from '@construct/device-catalogue';
import { attachCanvasBridge } from './canvas-endpoint';
import { RendererKeyboard } from './keyboard';
import { documentLifecycle } from './lifecycle';
import type { StoryFactory } from './session';

export interface DevFrameConfig {
  boot: BootEnvironment;
  identity: FrameIdentity;
  memberId: string;
  storyId: string;
  story: StoryReference;
  assignmentId: string;
  hostOrigin: string;
  variantKeys?: string[];
  flowRole?: 'nonterminal' | 'terminal';
}
export async function startDevFrame(
  config: DevFrameConfig,
  loadPreview: () => Promise<{ default: unknown }>,
  loadStory: () => Promise<Record<string, unknown>>,
  loadGlobs?: () => Promise<{ keys: string[] }>,
) {
  if (window.parent === window) throw new Error('Construct renderer requires its admitted Host parent');
  let pending: MessageEvent | undefined;
  const early = (event: MessageEvent) => {
    if (!pending && event.source === window.parent && event.origin === config.hostOrigin && event.ports.length === 1)
      pending = event;
  };
  window.addEventListener('message', early);
  const boot = normalizeBoot(config.boot);
  // Native-preview prelude compatibility: the exact validated boot values
  // are available before importing the actual CSF graph. The prelude
  // obtains the provisioned clock rather than installing a second one.
  const url = new URL(location.href);
  for (const [key, value] of Object.entries({
    device: boot.device,
    orientation: boot.orientation,
    shell: boot.shell,
    mode: boot.mode,
    locale: boot.locale,
    tz: boot.timeZone,
    theme: boot.theme,
  }))
    url.searchParams.set(key, value);
  history.replaceState(null, '', url);
  const env = provisionDocumentEnvironment({
    mode: boot.mode,
    epoch: boot.epoch,
    locale: boot.locale,
    timeZone: boot.timeZone,
    theme: boot.theme,
    viewport: boot.viewport,
    animations: boot.animations,
  });
  const geometry = frameGeometry(boot.device, boot.orientation, boot.shell, boot.viewport.dpr);
  const keyboard = new RendererKeyboard(boot, env);
  for (const [side, value] of Object.entries(geometry.geometry.safe))
    document.documentElement.style.setProperty(`--construct-safe-area-${side}`, `${value}px`);
  if (loadGlobs) {
    const actual = (await loadGlobs()).keys;
    if (JSON.stringify(actual) !== JSON.stringify(config.variantKeys ?? []))
      throw new Error('Generated literal glob disagrees with safe Variant index');
  }
  const [preview, storyModule] = await Promise.all([loadPreview(), loadStory()]);
  const story = storyModule[config.story.exported] as StoryFactory | undefined;
  if (!story?.input || !story.meta?.input) throw new Error('Indexed named export is not a CSF Story');
  const root = document.getElementById('root');
  if (!root) throw new Error('Renderer root missing');
  const factory = preview.default as { composed: { beforeAll?: () => unknown } };
  if (!factory?.composed) throw new Error('Indexed preview is not a CSF factory');
  window.removeEventListener('message', early);
  attachCanvasBridge(
    {
      root,
      env,
      lifecycle: documentLifecycle(env),
      preview: factory,
      stories: { [config.storyId]: story },
      identity: config.identity,
      memberId: config.memberId,
      storyId: config.storyId,
      assignmentId: config.assignmentId,
      hostOrigin: config.hostOrigin,
      keyboard,
      flowRole: config.flowRole,
    },
    undefined,
    pending,
  );
}
