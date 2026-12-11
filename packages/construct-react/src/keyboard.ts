// One document-owned native/virtual viewport adapter. Touch hosts retain
// their real focus, input and VisualViewport; no synthesized app keys.
import { BridgeError, type FrameEnvironment } from '@construct/core';
import type { BootEnvironment } from '@construct/core/identity';
import { type KeyboardLayout, type KeyboardPlan, keyboardPlan } from '@construct/device-catalogue';

function editable(element: Element | null): boolean {
  let active = element;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  if (active instanceof HTMLInputElement)
    return (
      !active.disabled &&
      !active.readOnly &&
      !['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'].includes(
        active.type,
      )
    );
  if (active instanceof HTMLTextAreaElement) return !active.disabled && !active.readOnly;
  return active instanceof HTMLElement && active.isContentEditable;
}

export class RendererKeyboard {
  private readonly touch = matchMedia('(pointer: coarse)').matches;
  private readonly vv = window.visualViewport;
  private readonly interactive: boolean;
  private readonly nativeHeight: (() => number) | undefined;
  private readonly originalHeight: PropertyDescriptor | undefined;
  private shimmed = false;
  private overlap = 0;
  private plan: KeyboardPlan;
  private applying = false;
  private disposed = false;
  private readonly originalOverlap = document.documentElement.style.getPropertyValue('--construct-keyboard-overlap');
  constructor(
    readonly boot: BootEnvironment,
    readonly env: FrameEnvironment,
  ) {
    this.interactive = boot.mode === 'canvas';
    this.plan = keyboardPlan(boot.device, boot.orientation, boot.shell, 'none', null);
    if (this.vv && this.interactive && !this.touch && boot.shell !== 'native') {
      const viewport = this.vv;
      const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(viewport), 'height');
      if (desc?.get) {
        this.nativeHeight = () => Number(desc.get!.call(viewport));
        this.originalHeight = Object.getOwnPropertyDescriptor(viewport, 'height');
        try {
          Object.defineProperty(viewport, 'height', {
            configurable: true,
            enumerable: true,
            get: () => Math.max(0, this.nativeHeight!() - this.overlap),
          });
          this.shimmed = true;
        } catch {
          /* A non-configurable engine fails a nonzero simulated command. */
        }
      }
    }
  }

  focus() {
    return { editable: document.hasFocus() && editable(document.activeElement) };
  }
  state() {
    const actualViewport = { width: innerWidth, height: innerHeight };
    const measured = this.touch
      ? Math.max(0, Math.min(innerHeight, Math.round(innerHeight - (this.vv?.height ?? innerHeight))))
      : this.shimmed && this.nativeHeight && this.vv
        ? Math.max(0, Math.min(innerHeight, Math.round(this.nativeHeight() - this.vv.height)))
        : 0;
    return { layout: this.plan.layout, height: this.plan.height, overlap: measured, viewport: actualViewport };
  }
  private setOverlap(value: number) {
    this.overlap = value;
    document.documentElement.style.setProperty('--construct-keyboard-overlap', `${value}px`);
    // A viewport resize observation, not key/touch synthesis.
    if (this.shimmed) this.vv?.dispatchEvent(new Event('resize'));
  }
  private async viewport(expected: { width: number; height: number }, signal: AbortSignal) {
    signal.throwIfAborted();
    if (innerWidth === expected.width && innerHeight === expected.height) return;
    let clean = () => {};
    const done = new Promise<void>((resolve, reject) => {
      const resize = () => {
        if (innerWidth === expected.width && innerHeight === expected.height) resolve();
      };
      const abort = () => reject(signal.reason);
      window.addEventListener('resize', resize);
      signal.addEventListener('abort', abort, { once: true });
      clean = () => {
        window.removeEventListener('resize', resize);
        signal.removeEventListener('abort', abort);
      };
      resize();
    });
    try {
      await this.env.drive(done, 'keyboard viewport');
    } finally {
      clean();
    }
  }
  async apply(layout: KeyboardLayout, heightOverride: number | null, signal: AbortSignal) {
    if (this.disposed || !this.interactive)
      throw new BridgeError('UnsupportedFeature', 'Interactive keyboard unavailable');
    if (this.touch) {
      if (layout !== 'none' || (heightOverride !== null && heightOverride !== 0))
        throw new BridgeError('RealInput', 'Use the real touch keyboard');
      return this.state();
    }
    let plan: KeyboardPlan;
    try {
      plan = keyboardPlan(this.boot.device, this.boot.orientation, this.boot.shell, layout, heightOverride);
    } catch (error) {
      throw new BridgeError('InvalidTarget', String(error));
    }
    if (plan.overlap > 0 && !this.shimmed)
      throw new BridgeError('UnsupportedFeature', 'VisualViewport overlap unavailable');
    const previous = this.plan,
      priorOverlap = this.overlap;
    this.applying = true;
    try {
      await this.viewport(plan.viewport, signal);
      signal.throwIfAborted();
      if (!this.touch) this.setOverlap(plan.overlap);
      this.plan = plan;
      const measured = this.state();
      if (this.boot.shell === 'native' && measured.overlap !== 0 && !this.touch)
        throw new BridgeError('InvalidAppliedState', 'Native viewport has an additional overlap');
      return measured;
    } catch (error) {
      this.plan = previous;
      if (!this.touch) this.setOverlap(priorOverlap);
      throw error;
    } finally {
      this.applying = false;
    }
  }
  async reset(signal: AbortSignal) {
    if (!this.interactive) return;
    await this.apply('none', null, signal);
  }
  observe(report: { focus: (value: boolean) => void; outside: () => void; viewport: () => void }) {
    let last = this.focus().editable,
      queued = false,
      closed = false;
    const focus = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (closed) return;
        const value = this.focus().editable;
        if (value !== last) {
          last = value;
          report.focus(value);
        }
      });
    };
    const press = (event: PointerEvent) => {
      if (event.isTrusted) report.outside();
    };
    const resize = () => {
      if (!this.applying && this.touch) report.viewport();
    };
    document.addEventListener('focusin', focus, true);
    document.addEventListener('focusout', focus, true);
    window.addEventListener('focus', focus);
    window.addEventListener('blur', focus);
    document.addEventListener('pointerdown', press, true);
    window.addEventListener('resize', resize);
    this.vv?.addEventListener('resize', resize);
    return () => {
      closed = true;
      document.removeEventListener('focusin', focus, true);
      document.removeEventListener('focusout', focus, true);
      window.removeEventListener('focus', focus);
      window.removeEventListener('blur', focus);
      document.removeEventListener('pointerdown', press, true);
      window.removeEventListener('resize', resize);
      this.vv?.removeEventListener('resize', resize);
    };
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.shimmed && this.vv) {
      if (this.originalHeight) Object.defineProperty(this.vv, 'height', this.originalHeight);
      else Reflect.deleteProperty(this.vv, 'height');
    }
    if (this.originalOverlap)
      document.documentElement.style.setProperty('--construct-keyboard-overlap', this.originalOverlap);
    else document.documentElement.style.removeProperty('--construct-keyboard-overlap');
    this.shimmed = false;
    this.overlap = 0;
  }
}
