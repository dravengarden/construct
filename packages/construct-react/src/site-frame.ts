// The page of a built site: renders the one Story that its address names.
import { describeFailure } from '@construct/core';
import { runStory, type StoryRun } from '@construct/core/story';
import { STORY_STATUS, type StoryStatus } from '@construct/core/story-probe';
import { installedLifecycle } from './lifecycle';
import { composeReactStory, mountStory, type StoryFactory } from './story';

export interface SiteFrameConfig {
  readonly preview: () => Promise<{ readonly default: unknown }>;
  readonly stories: Readonly<Record<string, readonly [exported: string, load: () => Promise<object>]>>;
}
export async function startSiteFrame({ preview, stories }: SiteFrameConfig) {
  let run: StoryRun | undefined;
  let step = 'loading the preview';
  const status: StoryStatus = {
    get phase() {
      return run?.phase() ?? step;
    },
    finished: false,
    problems: [],
  };
  Reflect.set(globalThis, STORY_STATUS, status);
  const root = document.getElementById('root')!;
  const fail = (kind: string, error: unknown) => {
    const { tag, message, service } = describeFailure(error);
    const named = tag === 'RenderError' ? message : `${tag}: ${message}`;
    status.problems.push({ kind, message: service && !named.includes(service) ? `${named} (${service})` : named });
  };
  try {
    const id = new URLSearchParams(location.search).get('id') ?? '';
    const entry = Object.hasOwn(stories, id) ? stories[id] : undefined;
    if (!entry) throw new Error(`Unknown Story: ${id || '(no id in the address)'}`);
    // The preview installs the clock and the locale, so it is evaluated before
    // anything that only the Story imports.
    const { input } = (await preview()).default as { readonly input: { readonly beforeAll?: () => unknown } };
    const { env, lifecycle } = installedLifecycle() ?? {};
    step = 'loading the story';
    const [exported, load] = entry;
    const story = Reflect.get(await load(), exported) as StoryFactory;
    const composed = composeReactStory(story, exported);
    document.title = `${composed.title} / ${composed.name}`;
    const prepared = Promise.resolve(input.beforeAll?.());
    await (env ? env.drive(prepared, 'document beforeAll') : prepared);
    env?.resetCanvasEpoch();
    const { signal } = new AbortController();
    const end = lifecycle?.begin({
      mode: 'auto',
      signal,
      onFrame: () => {},
      onError: (error) => fail('render error', error),
    });
    try {
      run = runStory(composed, {
        canvasElement: root,
        args: { ...composed.args },
        globals: composed.globals,
        abortSignal: signal,
        mount: mountStory,
        tools: async (element) => (await import('./testing')).storyTools(element),
      });
      // Without a limit here: an idle wait inside the Story has its own and names
      // what is busy, and an observer that waits for the page has a total one.
      const unlimited = { realMs: Number.POSITIVE_INFINITY, virtualMs: Number.POSITIVE_INFINITY };
      await (env ? env.drive(run.finished, `Story ${id}`, unlimited) : run.finished);
    } finally {
      end?.();
    }
  } catch (error) {
    fail(status.phase === 'playing' ? 'play function' : 'render error', error);
    // What was rendered stays: it often shows why a play function failed.
    if (!root.childNodes.length) root.textContent = status.problems.at(-1)!.message;
  }
  status.finished = true;
}
