// The parts of the story check that run inside the story document. They are
// sent as source text, so a function here must not reference anything outside
// its own body.
export type StoryContent = 'content' | 'paint' | 'nothing';
export interface StoryState {
  readonly finished: boolean;
  readonly phase: string;
  readonly problems: readonly { readonly kind: string; readonly message: string }[];
  readonly missing: readonly { readonly service: string; readonly reader: string }[];
  readonly busy: readonly string[];
  // Names of running CSS animations that never end. Idle does not wait for them.
  readonly endless: readonly string[];
  // Changes whenever the document changes.
  readonly revision: number;
  readonly content: StoryContent;
}
export const STORY_STATE = '__constructStoryState';

export function observeStory(stateKey: string, probeKey: string): void {
  type Channel = { on(event: string, listener: (...args: never[]) => void): void };
  type Failure = { name?: string; message?: string; title?: string; description?: string };
  const problems: { kind: string; message: string }[] = [];
  let finished = false;
  let phase = 'loading the preview';
  let revision = 0;
  const add = (kind: string, message: string) => problems.push({ kind, message: message.slice(0, 2000) });
  const text = (error: Failure | undefined) =>
    error?.title ?? (error?.message ? `${error.name ? `${error.name}: ` : ''}${error.message}` : 'unknown error');

  const attached = new WeakSet<object>();
  function attach(channel: Channel) {
    if (attached.has(channel)) return;
    attached.add(channel);
    channel.on('storyRenderPhaseChanged', (event: { newPhase: string }) => {
      phase = event.newPhase;
    });
    channel.on('storyErrored', (error: Failure) => add('render error', text(error)));
    channel.on('storyThrewException', (error: Failure) => add('render error', text(error)));
    channel.on('playFunctionThrewException', (error: Failure) => add('play function', text(error)));
    channel.on('unhandledErrorsWhilePlaying', (errors: Failure[]) => {
      for (const error of errors) add('uncaught error', text(error));
    });
    channel.on('storyMissing', () => {
      add('render error', 'Storybook cannot load this story');
      finished = true;
    });
    channel.on('configError', (error: Failure) => {
      add('render error', `preview configuration: ${text(error)}`);
      finished = true;
    });
    channel.on('storyFinished', (event: { status: string; reporters?: { type: string; status: string }[] }) => {
      for (const report of event.reporters ?? [])
        if (report.status === 'failed') add('story report', `${report.type} failed`);
      if (event.status === 'error' && !problems.length) add('render error', 'Storybook reports a failed story');
      finished = true;
    });
  }
  // Storybook publishes its channel here before it renders anything.
  let channel: Channel | undefined;
  Object.defineProperty(globalThis, '__STORYBOOK_ADDONS_CHANNEL__', {
    configurable: true,
    enumerable: true,
    get: () => channel,
    set: (value: Channel) => {
      channel = value;
      if (value) attach(value);
    },
  });
  new MutationObserver(() => {
    revision++;
  }).observe(document, { childList: true, attributes: true, characterData: true, subtree: true });

  const controls = /^(?:img|svg|canvas|video|audio|iframe|object|embed|input|select|textarea|button|meter|progress)$/;
  const inert = /^(?:script|style|link|template|noscript|meta|title)$/;
  function sized(rects: DOMRectList) {
    return [...rects].some((rect) => rect.width > 0 && rect.height > 0);
  }
  function painted(element: Element) {
    const box = element.getBoundingClientRect();
    if (!(box.width > 0 && box.height > 0)) return false;
    // A page background says nothing about the story in front of it.
    if (box.width >= innerWidth && box.height >= innerHeight) return false;
    const style = getComputedStyle(element);
    const opaque = (color: string) => color !== 'transparent' && !/,\s*0\)$|\/\s*0\)$/.test(color);
    return (
      opaque(style.backgroundColor) ||
      style.backgroundImage !== 'none' ||
      style.boxShadow !== 'none' ||
      (['Top', 'Right', 'Bottom', 'Left'] as const).some(
        (side) => Number.parseFloat(style[`border${side}Width`]) > 0,
      ) ||
      ['::before', '::after'].some((pseudo) => /["']./.test(getComputedStyle(element, pseudo).content))
    );
  }
  function content(): 'content' | 'paint' | 'nothing' {
    let paint = false;
    function visit(node: Node): boolean {
      if (node instanceof Text) {
        if (!node.data.trim()) return false;
        const range = document.createRange();
        range.selectNodeContents(node);
        return sized(range.getClientRects());
      }
      if (node instanceof Element) {
        if (inert.test(node.localName)) return false;
        if (!node.checkVisibility({ visibilityProperty: true })) {
          // A hidden parent may have visible children, except under display:none.
          if (getComputedStyle(node).display === 'none') return false;
        } else {
          if (controls.test(node.localName) && sized(node.getClientRects())) return true;
          paint ||= painted(node);
        }
        if (node.shadowRoot && [...node.shadowRoot.childNodes].some(visit)) return true;
      }
      return [...node.childNodes].some(visit);
    }
    // Portals are siblings of the story root; Storybook's own panels are not
    // part of the story.
    for (const element of document.body?.children ?? []) {
      if (/(?:^|\s)sb-/.test(element.getAttribute('class') ?? '')) continue;
      if (element.id !== 'storybook-root' && element.id.startsWith('storybook-')) continue;
      if (visit(element)) return 'content';
    }
    return paint ? 'paint' : 'nothing';
  }

  Object.defineProperty(globalThis, stateKey, {
    value: () => {
      const probe = Reflect.get(globalThis, probeKey) as
        | { busy(): string[]; missing(): { service: string; reader: string }[] }
        | undefined;
      const busy = [...(probe?.busy() ?? [])];
      if (document.fonts.status === 'loading') busy.push('fonts');
      if ([...document.images].some((image) => image.src && !image.complete && image.loading !== 'lazy'))
        busy.push('images');
      // The same rule as the Frame's idle: finite animations are pending work,
      // an endless CSS animation is a steady state and is only reported.
      const endless = new Set<string>();
      for (const animation of document.getAnimations()) {
        if (animation.playState !== 'running') continue;
        const css = animation instanceof CSSAnimation;
        const name = css
          ? animation.animationName
          : animation instanceof CSSTransition
            ? `${animation.transitionProperty} transition`
            : 'script';
        const end = animation.effect?.getComputedTiming().endTime;
        if (end !== Number.POSITIVE_INFINITY) busy.push(`animation: ${name}`);
        else if (css) endless.add(name);
        else busy.push(`animation without an end: ${name}`);
      }
      // The Frame's error boundary keeps a render error from Storybook.
      const caught = document.querySelector('[data-construct-render-error]')?.textContent;
      if (caught && !problems.some((problem) => problem.message === caught)) add('render error', caught);
      return {
        finished,
        phase,
        problems,
        missing: probe?.missing() ?? [],
        busy,
        endless: [...endless],
        revision,
        content: content(),
      };
    },
  });
}

// Gives the document the variables that a Frame of the interactive Canvas has.
export function declareSafeArea(insets: Readonly<Record<string, number>>): void {
  if (window !== window.top) return;
  const set = () => {
    if (!document.documentElement) return false;
    for (const [side, value] of Object.entries(insets))
      document.documentElement.style.setProperty(`--construct-safe-area-${side}`, `${value}px`);
    return true;
  };
  if (set()) return;
  const observer = new MutationObserver(() => {
    if (set()) observer.disconnect();
  });
  observer.observe(document, { childList: true });
}

// Before a picture: stops what looks different at every moment, in the story
// and in the same-origin pages that it contains. Returns whether they are
// loaded. It is called again until they are, because a page in a frame may
// have its own clock and cannot wait by itself.
export function holdStill(): boolean {
  let ready = true;
  const visit = (page: Document) => {
    const view = page.defaultView as (Window & typeof globalThis) | null;
    if (!view) return;
    if (page.readyState !== 'complete' || page.fonts.status === 'loading') ready = false;
    if ([...page.images].some((image) => image.src && !image.complete && image.loading !== 'lazy')) ready = false;
    const held = '--construct-held';
    if (page.documentElement && !page.documentElement.style.getPropertyValue(held)) {
      page.documentElement.style.setProperty(held, '1');
      const sheet = new view.CSSStyleSheet();
      sheet.replaceSync('*, ::before, ::after { caret-color: transparent !important; }');
      page.adoptedStyleSheets.push(sheet);
    }
    for (const animation of page.getAnimations()) {
      // One that follows a scroll position does not move by itself.
      if (animation.playState !== 'running' || animation.timeline !== page.timeline) continue;
      if (animation.effect?.getComputedTiming().endTime === Number.POSITIVE_INFINITY) {
        animation.pause();
        animation.currentTime = 0;
      } else animation.finish();
    }
    for (const frame of page.querySelectorAll('iframe')) if (frame.contentDocument) visit(frame.contentDocument);
  };
  visit(document);
  return ready;
}
