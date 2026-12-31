// One stable DOM pool per CSP-bound Host document. Iframe elements never
// move between parents (reparenting can reload the browsing context).
// Their CSS positions follow Host-owned target rectangles instead.
import { admissionFor } from '../../../packages/construct-core/src/admission';
import type { CanvasMountAssignment } from '../../../packages/construct-core/src/assignment';
import { AVALONIA_VERIFIER_DEADLINE_MS } from '../../../packages/construct-core/src/avalonia';
import type { CanvasApplied, CanvasEvent, CanvasFeature } from '../../../packages/construct-core/src/canvas-bridge';
import {
  type CanvasCommand,
  CanvasConnection,
  CanvasConnectionError,
  type FrameAdmission,
} from '../../../packages/construct-core/src/canvas-client';
import { type BootEnvironment, canonicalJson } from '../../../packages/construct-core/src/identity';
import {
  type IndexedMember,
  isAvaloniaMember,
  memberOverviewMode,
  type PublicCanvas,
} from '../../../packages/construct-core/src/registry-contract';
import { frameGeometry } from '../../../packages/device-catalogue/src';
import type { CanvasDocumentPolicy } from '../../../shared/canvasNavigation';
import { type FrameErrorToastState, FrameRecoveryController, type FrameTelemetryEvent } from '../frameResilience';
import { beginLoad } from '../perf';

export interface DesiredCanvasFrame {
  canvas: Pick<PublicCanvas, 'id' | 'status' | 'origin' | 'sessionId'>;
  member: IndexedMember;
  boot: BootEnvironment;
  assignment: CanvasMountAssignment;
}
type Desired = DesiredCanvasFrame & { key: string; sourceKey: string };
type SlotPhase = 'reserved' | 'mounting' | 'ready' | 'retiring' | 'parked' | 'failed';
export interface PoolSlotSnapshot {
  slotId: string;
  memberId: string;
  phase: SlotPhase;
  documentId: string | null;
  sessionId: string | null;
  sourceRevision: string;
  graphId: string;
  graphRevision: number;
  assignment: CanvasMountAssignment;
  generation: number;
  busy: boolean;
  admitted: boolean;
  state?: CanvasApplied;
  features: CanvasFeature[];
  error?: string;
}
export type PoolEvent =
  | { type: 'navigation' | 'frame-reuse'; slotId: string; memberId: string; documentId: string; generation: number }
  | {
      type: 'frame-disposed' | 'document-disposed' | 'discarded';
      slotId: string;
      memberId: string;
      documentId: string;
      generation: number;
      error?: string;
    }
  | { type: 'bridge'; slotId: string; memberId: string; documentId: string; event: CanvasEvent };
interface PoolOptions {
  onChange: (slots: PoolSlotSnapshot[]) => void;
  onAdmissionError?: (desired: DesiredCanvasFrame, error: unknown, documentClosed: boolean) => void;
  onEvent?: (event: PoolEvent) => void;
  onToast?: (toasts: readonly FrameErrorToastState[]) => void;
  onTelemetry?: (event: FrameTelemetryEvent) => void;
  onAssignment?: (
    memberId: string,
    assignment: CanvasMountAssignment,
    member: IndexedMember,
    boot: BootEnvironment,
  ) => void;
  deadlineMs?: number;
  settleMs?: number;
}
type Slot = {
  id: string;
  iframe: HTMLIFrameElement;
  desired: Desired;
  phase: SlotPhase;
  connection?: CanvasConnection;
  unsubscribe?: () => void;
  unsubscribeFailure?: () => void;
  retirement?: Promise<boolean>;
  error?: string;
  notifyAssignment?: boolean;
};
const failureText = (error: unknown) => (error instanceof Error ? error.message : String(error));
function desiredFrame(value: DesiredCanvasFrame): Desired {
  const sourceKey = canonicalJson([
    value.canvas.sessionId,
    value.canvas.origin,
    value.member.sourceRevision,
    value.member.graphId,
    value.member.graphRevision,
    value.member.graphDigest,
  ]);
  return {
    ...value,
    sourceKey,
    key: canonicalJson([sourceKey, value.canvas.id, value.member.id, value.boot, value.assignment]),
  };
}
export class CanvasPool {
  private slots: Slot[] = [];
  private desired = new Map<string, Desired>();
  private capacity = 0;
  private gesture = false;
  private warm = false;
  private blocked = false;
  private touchOverview = false;
  private inert = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pumping: Promise<void> | undefined;
  private closing: Promise<void> | undefined;
  private failures = new Map<string, { key: string; message: string; untilAssignmentChange?: true }>();
  private sourceKeys = new Map<string, string>();
  private readonly recovery: FrameRecoveryController;
  private disposed = false;
  private readonly onResize = () => requestAnimationFrame(() => this.reposition());
  constructor(
    readonly root: HTMLElement,
    readonly policy: CanvasDocumentPolicy,
    readonly options: PoolOptions,
  ) {
    if (policy.origin === location.origin) throw new Error('Renderer origin must differ from Host');
    this.recovery = new FrameRecoveryController({
      onReload: (id) => {
        this.failures.delete(id);
        this.schedule();
        this.publish();
      },
      onToastChange: options.onToast,
      onTelemetry: options.onTelemetry,
    });
    window.addEventListener('resize', this.onResize);
  }
  get snapshot(): PoolSlotSnapshot[] {
    return this.slots.map((slot) => {
      const connection = slot.connection;
      const admitted =
        slot.phase === 'ready' &&
        connection?.phase === 'ready' &&
        this.current(slot) &&
        this.eligible(slot.desired) &&
        !this.blocked;
      return {
        slotId: slot.id,
        memberId: slot.desired.member.id,
        phase: slot.phase,
        documentId: connection?.documentId ?? null,
        sessionId: slot.desired.canvas.sessionId,
        sourceRevision: slot.desired.member.sourceRevision,
        graphId: slot.desired.member.graphId,
        graphRevision: slot.desired.member.graphRevision,
        assignment: slot.desired.assignment,
        generation: connection?.generation ?? 0,
        busy: connection?.busy ?? false,
        admitted,
        features: [...(connection?.features ?? [])],
        ...(admitted && connection?.state ? { state: connection.state } : {}),
        ...(slot.error ? { error: slot.error } : {}),
      };
    });
  }
  private present(slot: Slot) {
    return this.slots.includes(slot);
  }
  private current(slot: Slot) {
    return this.desired.get(slot.desired.member.id)?.key === slot.desired.key;
  }
  private eligible(value: Desired) {
    return this.failures.get(value.member.id)?.key !== value.key;
  }
  private policyAllows(value: DesiredCanvasFrame) {
    return (
      !!this.policy.origin &&
      value.canvas.status === 'live' &&
      value.canvas.id === this.policy.canvasId &&
      value.canvas.origin === this.policy.origin &&
      value.canvas.sessionId === this.policy.sessionId &&
      value.member.status === 'static-only' &&
      value.boot.mode === 'canvas'
    );
  }
  private publish() {
    for (const slot of this.slots) {
      const el = slot.iframe,
        connection = slot.connection;
      el.dataset.poolSlot = slot.id;
      el.dataset.poolMember = slot.desired.member.id;
      el.dataset.poolPhase = slot.phase;
      el.dataset.documentId = connection?.documentId ?? '';
      el.dataset.generation = String(connection?.generation ?? 0);
      el.dataset.graphRevision = String(slot.desired.member.graphRevision);
    }
    this.root.dataset.slotCount = String(this.slots.length);
    this.root.dataset.capacity = String(this.capacity);
    this.root.dataset.gesture = String(this.gesture);
    this.reposition();
    this.options.onChange(this.snapshot);
  }
  private notify(slot: Slot, type: Exclude<PoolEvent['type'], 'bridge'>, error?: string) {
    const connection = slot.connection;
    if (!connection) return;
    this.options.onEvent?.({
      type,
      slotId: slot.id,
      memberId: slot.desired.member.id,
      documentId: connection.documentId,
      generation: connection.generation,
      ...(error ? { error } : {}),
    } as PoolEvent);
  }
  reposition() {
    if (this.gesture || !this.slots.length) return;

    // Only Host-owned nodes are used for layout; no adopter selectors/DOM.
    const targets = new Map(
      [...document.querySelectorAll<HTMLElement>('[data-live-target], [data-world-x]')].map((el) => [
        el.dataset.canvasMember ?? el.dataset.liveTarget,
        el,
      ]),
    );
    for (const slot of this.slots) {
      const el = slot.iframe,
        target = targets.get(slot.desired.member.id),
        connection = slot.connection;
      const ready =
        slot.phase === 'ready' &&
        connection?.phase === 'ready' &&
        this.current(slot) &&
        this.eligible(slot.desired) &&
        !this.blocked &&
        !this.disposed;
      const world = target?.dataset.worldX !== undefined;
      const r = world ? undefined : target?.getBoundingClientRect();
      const onScreen = !!(
        r &&
        r.width > 0 &&
        r.height > 0 &&
        r.right > 0 &&
        r.bottom > 0 &&
        r.left < innerWidth &&
        r.top < innerHeight
      );
      const show = ready && !this.warm && (world || onScreen);
      el.setAttribute('aria-hidden', String(!show));
      // Cross-origin `visibility: hidden` iframes have requestAnimationFrame
      // suspended by Blink's render throttling, which stalls Avalonia.Browser's
      // BrowserRenderTimer and LayoutManager during mount. Keep an on-screen
      // mounting Avalonia iframe compositor-active at near-zero opacity until ready.
      const mountingAvaloniaOnScreen =
        !show &&
        onScreen &&
        slot.phase === 'mounting' &&
        isAvaloniaMember(slot.desired.member) &&
        !this.blocked &&
        !this.disposed;
      el.style.visibility = show || mountingAvaloniaOnScreen ? 'visible' : 'hidden';
      el.style.opacity = mountingAvaloniaOnScreen ? '0.001' : '1';
      el.style.pointerEvents = show && !this.gesture && !this.inert && !this.touchOverview ? 'auto' : 'none';
      el.inert = !show || this.inert || this.gesture || this.touchOverview;
      if (world) {
        el.style.left = `${target!.dataset.worldX}px`;
        el.style.top = `${target!.dataset.worldY}px`;
        el.style.transform = '';
        el.style.clipPath = '';
        const b = slot.desired.boot;
        el.style.width = `${b.viewport.width}px`;
        el.style.height = `${b.viewport.height}px`;
        const g = frameGeometry(b.device, b.orientation, b.shell);
        el.style.borderRadius = g.geometry.offset.top === 0 ? `${g.device.cornerRadius}px` : '0';
      } else if (r) {
        const bounds = this.root.getBoundingClientRect();
        const base = slot.desired.boot.viewport;
        const { width, height } = connection?.viewport ?? base;
        el.style.left = `${r.left - bounds.left}px`;
        el.style.top = `${r.top - bounds.top}px`;
        el.style.width = `${width}px`;
        el.style.height = `${height}px`;
        el.style.transform = `scale(${r.width / width})`;
        const overlap = connection?.state?.keyboard.overlap ?? 0;
        el.style.clipPath =
          !matchMedia('(pointer: coarse)').matches && slot.desired.boot.shell !== 'native' && overlap > 0
            ? `inset(0 0 ${overlap}px 0)`
            : '';
        const g = frameGeometry(slot.desired.boot.device, slot.desired.boot.orientation, slot.desired.boot.shell);
        el.style.borderRadius = g.geometry.offset.top === 0 ? `${g.device.cornerRadius}px` : '0';
      }
    }
  }
  update(
    frames: DesiredCanvasFrame[],
    capacity: number,
    interaction: { warm?: boolean; touchOverview: boolean; inert: boolean },
  ) {
    if (this.disposed) return;
    const oldSignature = canonicalJson([
      this.capacity,
      this.touchOverview,
      this.inert,
      [...this.desired.values()].map((d) => d.key),
    ]);
    this.capacity = Math.max(0, Math.min(6, Math.floor(capacity)));
    this.warm = !!interaction.warm;
    this.touchOverview = interaction.touchOverview;
    this.inert = interaction.inert;
    const next = new Map<string, Desired>();
    if (!this.blocked)
      for (const frame of frames) {
        if (next.size >= this.capacity) break;
        if (this.policyAllows(frame) && !next.has(frame.member.id)) next.set(frame.member.id, desiredFrame(frame));
      }
    this.desired = next;
    // A terminal no-play probe is an expected negative admission, not a
    // sticky render failure. Suppress re-probing only while that exact
    // request remains desired; a later explicit Flow reset may try again.
    for (const [id, failure] of this.failures)
      if (failure.untilAssignmentChange && next.get(id)?.key !== failure.key) this.failures.delete(id);
    for (const d of next.values()) {
      const prior = this.sourceKeys.get(d.member.id);
      if (prior && prior !== d.sourceKey && this.slots.some((s) => s.desired.member.id === d.member.id)) {
        if (!this.recovery.reportSourceUpdate(d.member.id))
          this.failures.set(d.member.id, { key: d.key, message: 'Automatic source reload limit reached' });
      }
      this.sourceKeys.set(d.member.id, d.sourceKey);
    }
    // Cancel an obsolete loading generation promptly, and retire obsolete
    // thumbnail-overview slots (e.g. Avalonia WASM leaving Focus) immediately
    // without waiting for gesture/settle delay so browser memory is released.
    if (!this.blocked)
      for (const slot of this.slots)
        if (
          !this.current(slot) &&
          (memberOverviewMode(slot.desired.member) === 'thumbnail' || (!this.gesture && slot.phase === 'mounting'))
        )
          void this.retire(slot, false).finally(() => this.schedule());
    const changed =
      oldSignature !==
      canonicalJson([this.capacity, this.touchOverview, this.inert, [...next.values()].map((d) => d.key)]);
    if (changed) this.publish();
    else this.reposition();
    // Selection has already waited for the 150 ms quiet interval.
    if (changed && this.warm && this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.schedule(this.warm ? 0 : undefined);
  }
  setGesture(active: boolean) {
    if (this.gesture === active) return;
    this.gesture = active;
    if (active && this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (active) {
      this.root.dataset.gesture = 'true';
      for (const { iframe } of this.slots) {
        iframe.inert = true;
        iframe.style.pointerEvents = 'none';
      }
      return;
    }
    this.publish();
    this.schedule(this.options.settleMs ?? 120);
  }
  block() {
    // React can recalculate desired assignments from the latest slot
    // report even during a policy switch. Re-blocking must not publish
    // another identical report and trigger an update loop.
    if (this.blocked && !this.desired.size && !this.timer) return;
    this.blocked = true;
    this.desired.clear();
    for (const [id, failure] of this.failures) if (failure.untilAssignmentChange) this.failures.delete(id);
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.publish();
  }
  unblock() {
    if (this.disposed || this.closing) return;
    this.blocked = false;
    this.schedule();
  }
  private schedule(delay = this.options.settleMs ?? 120) {
    if (this.disposed || this.blocked || this.gesture || this.pumping || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.blocked || this.gesture || this.disposed || this.pumping) return;
      const work = this.pump();
      this.pumping = work;
      void work
        .catch(() => undefined)
        .finally(() => {
          if (this.pumping === work) this.pumping = undefined;
          if (this.needsWork()) this.schedule();
        });
    }, delay);
  }
  private available(excluding?: Slot) {
    return [...this.desired.values()].find(
      (d) => this.eligible(d) && !this.slots.some((s) => s !== excluding && s.desired.member.id === d.member.id),
    );
  }
  private needsWork() {
    if (this.blocked || this.gesture || this.disposed) return false;
    return (
      this.slots.some(
        (s) => s.phase === 'reserved' || s.phase === 'parked' || !this.current(s) || !this.eligible(s.desired),
      ) ||
      (this.slots.length < this.capacity && !!this.available())
    );
  }
  private reserve(d: Desired) {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    iframe.referrerPolicy = 'no-referrer';
    iframe.title = d.member.title;
    iframe.style.cssText =
      'position:absolute;border:0;transform-origin:0 0;visibility:hidden;pointer-events:none;background:transparent';
    const slot: Slot = { id: crypto.randomUUID(), iframe, desired: d, phase: 'reserved' };
    this.slots.push(slot);
    this.publish();
    return slot;
  }
  private remove(slot: Slot) {
    if (!this.present(slot)) return;
    slot.unsubscribe?.();
    slot.unsubscribeFailure?.();
    slot.connection?.discard();
    slot.iframe.remove();
    this.slots.splice(this.slots.indexOf(slot), 1);
    this.publish();
  }
  private failed(slot: Slot, error: unknown) {
    const text = failureText(error).slice(0, 4096);
    slot.error = text;
    slot.phase = 'failed';
    this.publish();
    if (this.current(slot) && !this.blocked) {
      this.failures.set(slot.desired.member.id, { key: slot.desired.key, message: text });
      this.recovery.reportError({
        frameId: slot.desired.member.id,
        storyTitle: slot.desired.member.title,
        kind: error instanceof CanvasConnectionError && error.kind === 'invalid' ? 'invalid' : 'render',
        message: text,
      });
    }
  }
  private restoreSurfaceFocus(slot: Slot) {
    // CSF play may focus a mounting comparison or a hidden warm Frame.
    if (document.activeElement === slot.iframe)
      document.querySelector<HTMLElement>('[data-canvas-surface]')?.focus({ preventScroll: true });
  }
  private listen(slot: Slot, connection: CanvasConnection) {
    slot.unsubscribe = connection.subscribe((event) => {
      if (!this.present(slot) || slot.connection !== connection) return;
      if (
        (event.type === 'runtimeState' ||
          event.type === 'focus' ||
          event.type === 'outsidePress' ||
          event.type === 'scroll') &&
        (slot.phase !== 'ready' || !this.current(slot) || this.blocked)
      )
        return;
      if (event.type === 'focus' && this.warm) this.restoreSurfaceFocus(slot);
      this.options.onEvent?.({
        type: 'bridge',
        slotId: slot.id,
        memberId: slot.desired.member.id,
        documentId: connection.documentId,
        event,
      });
      if (
        event.type === 'runtimeState' ||
        event.type === 'focus' ||
        event.type === 'scroll' ||
        event.type === 'applied' ||
        event.type === 'mounting' ||
        event.type === 'ready'
      )
        this.publish();
    });
    slot.unsubscribeFailure = connection.subscribeFailure((error) => {
      if (!this.present(slot) || slot.connection !== connection || slot.phase !== 'ready') return;
      this.failed(slot, error);
      this.options.onAdmissionError?.(slot.desired, error, false);
      void this.retire(slot, false).finally(() => this.schedule());
    });
  }
  private async admission(d: Desired) {
    return admissionFor(d.canvas, d.member, d.boot, d.assignment);
  }
  private async mountDocument(slot: Slot) {
    const d = slot.desired;
    try {
      const admission = await this.admission(d);
      if (!this.present(slot) || this.blocked || this.gesture || !this.current(slot) || !this.eligible(d)) {
        if (this.present(slot) && !this.gesture) this.remove(slot);
        return;
      }
      const deadlineMs =
        this.options.deadlineMs ?? (isAvaloniaMember(d.member) ? AVALONIA_VERIFIER_DEADLINE_MS : 15000);
      const loaded = beginLoad(isAvaloniaMember(d.member) ? 'avalonia' : 'web', 'canvas');
      const connection = new CanvasConnection(slot.iframe, admission, deadlineMs);
      slot.connection = connection;
      slot.phase = 'mounting';
      slot.error = undefined;
      this.listen(slot, connection);
      slot.iframe.title = d.member.title;
      slot.iframe.style.width = `${d.boot.viewport.width}px`;
      slot.iframe.style.height = `${d.boot.viewport.height}px`;
      slot.iframe.src = admission.url;
      if (!slot.iframe.isConnected) this.root.append(slot.iframe);
      this.notify(slot, 'navigation');
      this.publish();
      await connection.ready;
      if (slot.retirement) {
        await slot.retirement;
        return;
      }
      if (!this.present(slot)) return;
      if (this.blocked || !this.current(slot)) {
        await this.retire(slot, false);
        return;
      }
      this.restoreSurfaceFocus(slot);
      slot.phase = 'ready';
      loaded();
      this.recovery.reportSuccess(d.member.id);
      if (slot.notifyAssignment) {
        slot.notifyAssignment = false;
        this.options.onAssignment?.(d.member.id, connection.expected.assignment, d.member, d.boot);
      }
      this.publish();
    } catch (error) {
      if (slot.retirement) {
        await slot.retirement;
        return;
      }
      if (!this.present(slot)) return;
      if (this.current(slot) && !this.blocked) {
        if (
          error instanceof CanvasConnectionError &&
          error.tag === 'FlowTerminalNoPlay' &&
          this.options.onAdmissionError
        ) {
          const connection = slot.connection;
          this.failures.set(d.member.id, { key: d.key, message: error.message, untilAssignmentChange: true });
          await this.retire(slot, false);
          if (!this.blocked && this.desired.get(d.member.id)?.key === d.key)
            this.options.onAdmissionError(d, error, connection?.phase === 'disposed');
          return;
        }
        this.failed(slot, error);
        this.options.onAdmissionError?.(d, error, false);
      }
      await this.retire(slot, false);
    }
  }
  private retire(slot: Slot, keep: boolean) {
    if (slot.retirement) return slot.retirement;
    const work = (async () => {
      if (!this.present(slot)) return false;
      const connection = slot.connection;
      slot.phase = 'retiring';
      this.publish();
      let clean = true;
      try {
        if (connection) {
          await connection.disposeDocument();
          this.notify(slot, 'document-disposed');
        }
      } catch (error) {
        clean = false;
        slot.phase = 'failed';
        slot.error = failureText(error).slice(0, 4096);
        this.publish();
        this.notify(slot, 'discarded', slot.error);
      } finally {
        slot.unsubscribe?.();
        slot.unsubscribeFailure?.();
        connection?.discard();
        slot.unsubscribe = undefined;
        slot.unsubscribeFailure = undefined;
        slot.connection = undefined;
      }
      if (!clean || !keep || this.blocked || this.disposed) {
        this.remove(slot);
        return false;
      }
      slot.phase = 'reserved';
      slot.error = undefined;
      this.publish();
      return true;
    })();
    slot.retirement = work;
    void work
      .finally(() => {
        if (slot.retirement === work) slot.retirement = undefined;
      })
      .catch(() => undefined);
    return work;
  }
  private async reuseFrame(slot: Slot, next: Desired, admission: FrameAdmission) {
    const connection = slot.connection!;
    try {
      if (slot.phase !== 'parked') {
        slot.phase = 'retiring';
        this.publish();
        await connection.disposeFrame(connection.generation);
        this.notify(slot, 'frame-disposed');
        slot.phase = 'parked';
        this.publish();
      }
      if (!this.present(slot) || slot.retirement || this.blocked) return;
      if (this.gesture || this.desired.get(next.member.id)?.key !== next.key) return;
      slot.desired = next;
      slot.phase = 'mounting';
      slot.error = undefined;
      this.notify(slot, 'frame-reuse');
      this.publish();
      const loaded = beginLoad(isAvaloniaMember(next.member) ? 'avalonia' : 'web', 'canvas_reuse');
      await connection.mountFrame(admission);
      if (slot.retirement) {
        await slot.retirement;
        return;
      }
      if (!this.present(slot)) return;
      if (this.blocked || !this.current(slot)) {
        await this.retire(slot, false);
        return;
      }
      this.restoreSurfaceFocus(slot);
      slot.phase = 'ready';
      loaded();
      this.recovery.reportSuccess(next.member.id);
      this.publish();
    } catch (error) {
      if (slot.retirement) {
        await slot.retirement;
        return;
      }
      if (!this.present(slot)) return;
      if (!this.blocked && this.desired.get(next.member.id)?.key === next.key) {
        slot.desired = next;
        this.failed(slot, error);
      }
      await this.retire(slot, false);
    }
  }
  private async pump() {
    while (!this.disposed && !this.blocked && !this.gesture) {
      const obsolete = this.slots.find(
        (s) => s.phase === 'parked' || s.phase === 'reserved' || !this.current(s) || !this.eligible(s.desired),
      );
      if (obsolete) {
        if (obsolete.retirement) {
          await obsolete.retirement;
          continue;
        }
        const next = this.available(obsolete);
        if (next && obsolete.connection && (obsolete.phase === 'ready' || obsolete.phase === 'parked')) {
          let admission: FrameAdmission | undefined;
          try {
            admission = await this.admission(next);
          } catch (error) {
            obsolete.desired = next;
            this.failed(obsolete, error);
          }
          if (!this.present(obsolete) || this.blocked || this.gesture) continue;
          if (admission && obsolete.connection.canReuse(admission)) {
            await this.reuseFrame(obsolete, next, admission);
            continue;
          }
        }
        const kept = obsolete.connection ? await this.retire(obsolete, !!next) : this.present(obsolete);
        if (!kept) continue;
        const fresh = this.available(obsolete);
        if (!fresh || this.blocked || this.disposed) {
          this.remove(obsolete);
          continue;
        }
        obsolete.desired = fresh;
        obsolete.phase = 'reserved';
        if (this.gesture) break;
        await this.mountDocument(obsolete);
        continue;
      }
      const next = this.available();
      if (!next || this.slots.length >= this.capacity) break;
      const slot = this.reserve(next);
      await this.mountDocument(slot);
    }
  }
  async command(memberId: string, body: CanvasCommand, address?: { documentId: string; generation: number }) {
    const slot = this.slots.find(
      (s) => s.desired.member.id === memberId && s.phase === 'ready' && this.current(s) && this.eligible(s.desired),
    );
    if (!slot?.connection || this.blocked || this.gesture || slot.connection.busy)
      throw new CanvasConnectionError('NotReady', 'No current ready Frame or command busy');
    const connection = slot.connection,
      previous = slot.desired;
    if (address && (address.documentId !== connection.documentId || address.generation !== connection.generation))
      throw new CanvasConnectionError('StaleGeneration', 'Command belongs to a retired Frame', 'invalid');
    const transition = ['updateArgs', 'setFixture', 'setLatency', 'injectFailure', 'resetScript'].includes(body.type);
    if (transition) {
      slot.phase = 'mounting';
      this.publish();
    }
    try {
      const operation = connection.command(body);
      this.publish();
      const result = await operation;
      if (!this.present(slot) || slot.connection !== connection || slot.retirement || this.blocked)
        throw new CanvasConnectionError('Cancelled', 'Retired command');
      if (result.type === 'applied') {
        if (transition) {
          const applied = connection.expected.assignment;
          // Keep the requested group overlay representation after a
          // correlated args/reset transition. The renderer's effective
          // complete selection is already verified; do not remount again.
          const assignment =
            previous.assignment.selectionOverrides && (body.type === 'updateArgs' || body.type === 'resetScript')
              ? { ...previous.assignment, args: applied.args, globals: applied.globals }
              : applied;
          const next = desiredFrame({ ...previous, assignment });
          if (this.desired.get(memberId)?.key !== previous.key)
            throw new CanvasConnectionError('Cancelled', 'Desired assignment changed');
          slot.desired = next;
          this.desired.set(memberId, next);
          this.options.onAssignment?.(memberId, next.assignment, next.member, next.boot);
        }
        slot.phase = 'ready';
        this.publish();
      } else if (result.type === 'remount-required') {
        const next = desiredFrame({ ...previous, assignment: result.assignment });
        this.desired.set(memberId, next);
        slot.notifyAssignment = true;
        slot.phase = 'ready';
        this.schedule();
        this.publish();
      }
      return result;
    } catch (error) {
      if (this.present(slot) && !slot.retirement && !this.blocked) {
        if (connection.phase === 'ready') {
          slot.phase = 'ready';
          this.publish();
        } else {
          this.failed(slot, error);
          void this.retire(slot, false).finally(() => this.schedule());
        }
      }
      throw error;
    }
  }
  retry(memberId: string) {
    this.recovery.reportManualReload(memberId);
    this.failures.delete(memberId);
    this.schedule();
    this.publish();
  }
  dismiss(memberId: string) {
    this.recovery.dismissToast(memberId);
  }
  retainMembers(ids: ReadonlySet<string>) {
    for (const id of this.sourceKeys.keys())
      if (!ids.has(id)) {
        this.sourceKeys.delete(id);
        this.failures.delete(id);
        this.recovery.leaveFrame(id);
      }
  }
  retireAll() {
    if (this.closing) return this.closing;
    this.block();
    const work = (async () => {
      await Promise.allSettled([...this.slots].map((slot) => this.retire(slot, false)));
      await this.pumping?.catch(() => undefined);
      for (const slot of [...this.slots]) await this.retire(slot, false);
    })();
    this.closing = work;
    void work
      .finally(() => {
        if (this.closing === work) {
          this.closing = undefined;
          if (!this.disposed) this.publish();
        }
      })
      .catch(() => undefined);
    return work;
  }
  async closeForFlow() {
    const connections = this.slots.flatMap((slot) => (slot.connection ? [slot.connection] : []));
    await this.retireAll();
    return connections.every((connection) => connection.phase === 'disposed');
  }
  async dispose() {
    this.disposed = true;
    window.removeEventListener('resize', this.onResize);
    this.recovery.dispose();
    await this.retireAll();
  }
}
