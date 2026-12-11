// Renderer-owned surfaces are actual DOM elements, not remote selectors.
// The registry belongs to one Frame binding and is destroyed on unmount.
import { BridgeError, type FrameEnvironment } from '@construct/core';
import { type CanvasApplied, scrollPositionSchema } from '@construct/core/canvas-bridge';
import { wireName } from '@construct/core/wire';
import { createContext, useCallback, useContext } from 'react';

export type ScrollPosition = NonNullable<CanvasApplied['scroll']>;
const rootKey = 'root';
const fraction = (value: number, max: number) => (max > 0 ? Math.min(1, Math.max(0, value / max)) : 0);
const close = (a: ScrollPosition, b: ScrollPosition) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
const maximum = (el: Element) => ({
  x: Math.max(0, el.scrollWidth - el.clientWidth),
  y: Math.max(0, el.scrollHeight - el.clientHeight),
});
function position(surface: string, el: Element): ScrollPosition {
  const max = maximum(el),
    rtl = getComputedStyle(el).direction === 'rtl';
  return { surface, x: fraction(rtl ? -el.scrollLeft : el.scrollLeft, max.x), y: fraction(el.scrollTop, max.y) };
}
export class ScrollRegistry {
  private named = new Map<string, { element: HTMLElement; remove: () => void }>();
  private applying = new Set<string>();
  private suppressed = new Map<string, ScrollPosition>();
  private intents = new Map<string, number>();
  private report?: (position: ScrollPosition) => void;
  private unwatch?: () => void;
  private disposed = false;

  private element(surface: string) {
    return surface === rootKey ? document.scrollingElement : this.named.get(surface)?.element;
  }
  private onScroll(surface: string) {
    if (!this.report || this.applying.has(surface) || this.disposed) return;
    const element = this.element(surface);
    if (!element) return;
    const actual = position(surface, element),
      prior = this.suppressed.get(surface);
    if (prior && close(actual, prior)) return;
    const now = performance.now(),
      intent = this.intents.get(surface) ?? 0;
    if (intent < now) return;
    // Continue the same real scroll through native inertial events.
    this.intents.set(surface, Math.max(intent, now + 500));
    this.report(actual);
  }
  register(surface: string, element: HTMLElement) {
    if (
      this.disposed ||
      surface === rootKey ||
      !wireName.safeParse(surface).success ||
      this.named.has(surface) ||
      element.ownerDocument !== document ||
      [...this.named.values()].some((entry) => entry.element === element) ||
      this.named.size >= 63
    )
      throw new BridgeError('InvalidTarget', 'Invalid or duplicate named scroll surface');
    const onScroll = () => this.onScroll(surface);
    element.addEventListener('scroll', onScroll, { passive: true });
    const remove = () => {
      element.removeEventListener('scroll', onScroll);
      if (this.named.get(surface)?.element === element) this.named.delete(surface);
      this.suppressed.delete(surface);
      this.intents.delete(surface);
    };
    this.named.set(surface, { element, remove });
    return remove;
  }
  watch(report: (position: ScrollPosition) => void) {
    this.unwatch?.();
    this.report = report;
    const mark = (event: Event) => {
      if (!event.isTrusted) return;
      if (
        event instanceof PointerEvent &&
        event.type === 'pointermove' &&
        !event.buttons &&
        event.pointerType !== 'touch'
      )
        return;
      if (
        event instanceof KeyboardEvent &&
        !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(
          event.key,
        )
      )
        return;
      let surface = rootKey;
      for (
        let target = event.target instanceof Element ? event.target : undefined;
        target;
        target = target.parentElement ?? undefined
      ) {
        const named = [...this.named].find(([, entry]) => entry.element === target);
        if (named) {
          surface = named[0];
          break;
        }
      }
      // User intent expires; programmatic sibling scroll never creates it.
      this.intents.set(surface, performance.now() + 1200);
      this.suppressed.delete(surface);
      if (event.type === 'wheel' || event.type === 'touchmove') {
        this.intents.set(rootKey, performance.now() + 1200);
        this.suppressed.delete(rootKey);
      }
    };
    const rootScroll = (event: Event) => {
      if (event.target === document || event.target === document.scrollingElement) this.onScroll(rootKey);
    };
    document.addEventListener('scroll', rootScroll, true);
    for (const type of ['wheel', 'touchmove', 'pointerdown', 'pointermove', 'keydown'])
      document.addEventListener(type, mark, { capture: true, passive: true });
    const stop = () => {
      document.removeEventListener('scroll', rootScroll, true);
      for (const type of ['wheel', 'touchmove', 'pointerdown', 'pointermove', 'keydown'])
        document.removeEventListener(type, mark, true);
      if (this.unwatch === stop) {
        this.report = undefined;
        this.unwatch = undefined;
      }
    };
    this.unwatch = stop;
    return stop;
  }
  async apply(requested: ScrollPosition, env: FrameEnvironment, signal: AbortSignal, idle: () => Promise<unknown>) {
    if (!scrollPositionSchema.safeParse(requested).success)
      throw new BridgeError('InvalidTarget', 'Invalid normalized scroll position');
    const element = this.element(requested.surface);
    if (this.disposed || !element || !element.isConnected)
      throw new BridgeError('InvalidTarget', `Unknown scroll surface: ${requested.surface}`);
    signal.throwIfAborted();
    this.applying.add(requested.surface);
    this.intents.delete(requested.surface);
    const style = element instanceof HTMLElement ? element.style : undefined;
    const previous = style?.scrollBehavior;
    try {
      if (style) style.scrollBehavior = 'auto';
      const max = maximum(element),
        rtl = getComputedStyle(element).direction === 'rtl';
      element.scrollLeft = (rtl ? -1 : 1) * max.x * requested.x;
      element.scrollTop = max.y * requested.y;
      await env.drive(new Promise<void>((resolve) => requestAnimationFrame(() => resolve())), 'scroll application');
      await idle();
      signal.throwIfAborted();
      if (this.element(requested.surface) !== element || !element.isConnected)
        throw new BridgeError('InvalidTarget', 'Scroll surface was removed');
      const applied = position(requested.surface, element);
      // Native scroll events may arrive after the command/idle ACK. Hold
      // suppression until real input, not just until the promise resolves.
      this.suppressed.set(requested.surface, applied);
      return applied;
    } finally {
      if (style) style.scrollBehavior = previous ?? '';
      this.applying.delete(requested.surface);
    }
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.unwatch?.();
    for (const entry of [...this.named.values()]) entry.remove();
    this.applying.clear();
    this.suppressed.clear();
    this.intents.clear();
  }
}
export const ScrollContext = createContext<ScrollRegistry | null>(null);
export function useScrollSurface(name: string) {
  const registry = useContext(ScrollContext);
  return useCallback(
    (element: HTMLElement | null) => {
      if (!registry || !element) return;
      return registry.register(name, element);
    },
    [registry, name],
  );
}
