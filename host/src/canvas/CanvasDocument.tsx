// Dedicated, response-CSP-scoped new-format Canvas document. The legacy
// review document never admits a v2 renderer. T7 adds live slots to the
// thumbnail surface and the same guarded document-leave path.
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import GridViewIcon from '@mui/icons-material/GridViewOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { Box, Typography } from '@mui/material';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CanvasMountAssignment } from '../../../packages/construct-core/src/assignment';
import { type BootEnvironment, canonicalJson } from '../../../packages/construct-core/src/identity';
import {
  type LayoutRead,
  layoutEditSchema,
  layoutReadSchema,
} from '../../../packages/construct-core/src/layout-contract';
import {
  type IndexedMember,
  isAvaloniaMember,
  memberOverviewMode,
  type PublicCanvas,
} from '../../../packages/construct-core/src/registry-contract';
import { frameGeometry } from '../../../packages/device-catalogue/src';
import {
  type CanvasDocumentPolicy,
  canvasDocumentPolicy,
  canvasNavigateSchema,
  canvasUrl,
} from '../../../shared/canvasNavigation';
import { hostUrl, type ReviewSummary } from '../../../shared/types';
import { ApiError, api, subscribeEvents } from '../api';
import { Backdrop } from '../Backdrop';
import { Glass, Pill, ThemePill, ZoomPill } from '../Chrome';
import { useProfile } from '../capability';
import { DeviceStage } from '../DeviceStage';
import { Dock, DockButton, DockDivider } from '../Dock';
import { FrameErrorToast } from '../FrameErrorToast';
import type { FrameErrorToastState } from '../frameResilience';
import { canvasPickerItem, ListPicker } from '../ListPicker';
import { record as telemetryRecord } from '../telemetry';
import { useThemeControls } from '../theme';
import { tokens } from '../tokens';
import { comparisonKey, declaredSelection, useComparison } from './comparison';
import { useStageControls } from './controls-ui';
import { useStageDevice } from './device-controls';
import { usePlayback } from './playback';
import { CanvasPool, type DesiredCanvasFrame, type PoolEvent, type PoolSlotSnapshot } from './pool';
import { hasImage, type PreviewInput, Thumbnail, useCanvasPreviews } from './previews';
import { CanvasSurface, type LayoutDrag, type SurfaceHandle, type VisibleMember } from './Surface';
import { useCanvasSources } from './useCanvasSources';
import {
  type CanvasView,
  catalogueManifest,
  type DeviceChoice,
  defaultDeviceChoice,
  memberBoot,
  readCanvasView,
  readDeviceChoices,
  sanitizeCanvasViewForMember,
  sanitizeDeviceChoiceForMember,
  viewUrl,
  writeDeviceChoices,
} from './view';

type LayoutReceipt = { sessionId: string | null; semanticRevision: string; indexRevision: number; layout: LayoutRead };
export function CanvasDocument({ policy }: { policy: CanvasDocumentPolicy }) {
  const { scheme } = useThemeControls();
  const profile = useProfile();
  const [canvas, setCanvas] = useState<PublicCanvas | null>(null),
    canvasRef = useRef<PublicCanvas | null>(null);
  const [view, setView] = useState<CanvasView>(readCanvasView);
  const [deviceChoices, setDeviceChoices] = useState(() => readDeviceChoices(policy.canvasId));
  useEffect(() => writeDeviceChoices(policy.canvasId, deviceChoices), [policy.canvasId, deviceChoices]);
  const [sources, refreshCanvases] = useCanvasSources(),
    [reviews, setReviews] = useState<ReviewSummary[]>([]);
  const [picker, setPicker] = useState<HTMLElement | null>(null);
  const [notice, setNotice] = useState(''),
    [blocked, setBlocked] = useState(false),
    blockedRef = useRef(false);
  const [leaving, setLeaving] = useState(false),
    leavingRef = useRef(false);
  const [saving, setSaving] = useState(false),
    mutation = useRef<AbortController | null>(null);
  const renderEvents = useRef<(keys?: string[]) => void>(() => {});
  const gesture = useRef(false);
  const gestureEpoch = useRef(0);
  const [settled, setSettled] = useState(0);
  const [compare, setCompare] = useState<string | null>(null);
  const [warm, setWarm] = useState<string | null>(null);
  const [zoom, setZoom] = useState(0.45);
  const [visible, setVisible] = useState<VisibleMember[]>([]);
  const poolRoot = useRef<HTMLDivElement>(null),
    pool = useRef<CanvasPool | null>(null);
  const [slots, setSlots] = useState<PoolSlotSnapshot[]>([]);
  const [frameToasts, setFrameToasts] = useState<readonly FrameErrorToastState[]>([]);
  const [overrides, setOverrides] = useState<
    Record<
      string,
      {
        sourceRevision: string;
        graphId: string;
        graphRevision: number;
        assignment: CanvasMountAssignment;
        theme: BootEnvironment['theme'];
      }
    >
  >({});
  const layoutReceipt = useRef<LayoutReceipt | null>(null);
  const surface = useRef<SurfaceHandle>(null),
    unusedIframe = useRef<HTMLIFrameElement>(null);
  const beforeLeave = useRef<() => Promise<void>>(async () => undefined);
  const pickerOpen = useRef(false);
  const cancelPlayback = useRef<() => void>(() => {});
  const closePlaybackOthers = useRef<() => void>(() => {});
  const admissionFailure = useRef<(desired: DesiredCanvasFrame, error: unknown, closed: boolean) => void>(() => {});

  const comparisonEvent = useRef<(event: PoolEvent) => void>(() => {});
  const outsidePress = useRef<(member: string, documentId: string, generation: number) => void>(() => {});
  const refreshSequence = useRef(0);
  const stopAdmission = useCallback(() => {
    cancelPlayback.current();
    pool.current?.block();
    blockedRef.current = true;
    setBlocked(true);
    mutation.current?.abort();
  }, []);
  useLayoutEffect(() => {
    if (!poolRoot.current) return;
    const instance = new CanvasPool(poolRoot.current, policy, {
      onChange: setSlots,
      onAdmissionError: (desired, error, closed) => admissionFailure.current(desired, error, closed),
      onToast: setFrameToasts,
      onTelemetry: (event) => telemetryRecord(event.level, event.event, event.attrs, event.msg),
      onEvent: (event) => {
        comparisonEvent.current(event);
        if (event.type === 'bridge' && event.event.type === 'outsidePress')
          outsidePress.current(event.memberId, event.documentId, event.event.generation);
        if (
          event.type === 'document-disposed' ||
          event.type === 'discarded' ||
          event.type === 'frame-disposed' ||
          event.type === 'navigation' ||
          event.type === 'frame-reuse'
        )
          telemetryRecord(
            event.type === 'discarded' ? 'warning' : 'info',
            `host.canvas_${event.type.replaceAll('-', '_')}`,
            { member: event.memberId, document: event.documentId, generation: event.generation },
          );
      },
      onAssignment: (id, assignment, admitted, assignedBoot) => {
        const member = canvasRef.current?.members.find((m) => m.id === id);
        if (
          member &&
          member.sourceRevision === admitted.sourceRevision &&
          member.graphId === admitted.graphId &&
          member.graphRevision === admitted.graphRevision
        )
          setOverrides((prior) => ({
            ...prior,
            [id]: {
              sourceRevision: member.sourceRevision,
              graphId: member.graphId,
              graphRevision: member.graphRevision,
              assignment,
              theme: assignedBoot.theme,
            },
          }));
      },
    });
    pool.current = instance;
    beforeLeave.current = () => instance.retireAll();
    const hide = () => {
      stopAdmission();
      void instance.retireAll();
    };
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('pagehide', hide);
      pool.current = null;
      void instance.dispose();
    };
  }, [policy, stopAdmission]);
  const leave = useCallback(
    async (url: string, policySwitch = false) => {
      if (leavingRef.current) return;
      leavingRef.current = true;
      setLeaving(true);
      stopAdmission();
      await beforeLeave.current().catch(() => undefined);
      if (policySwitch) location.reload();
      else location.assign(url);
    },
    [stopAdmission],
  );
  const refreshSources = useCallback(() => {
    refreshCanvases();
    void api.reviews().then(setReviews, () => undefined);
  }, [refreshCanvases]);
  const initialAdmission = useRef<Promise<PublicCanvas> | null>(null);
  const verifiedSource = useRef(!policy.origin);
  const refresh = useCallback(async () => {
    const seq = ++refreshSequence.current;
    try {
      // Render the saved index while the owner connection is being checked.
      // Only the verified response may unblock the pool and layout writer.
      if (!verifiedSource.current && !initialAdmission.current) {
        blockedRef.current = true;
        setBlocked(true);
        void api.canvas(policy.canvasId).then(
          (snapshot) => {
            if (
              !initialAdmission.current ||
              leavingRef.current ||
              canvasRef.current ||
              canonicalJson(canvasDocumentPolicy(snapshot, location.origin)) !== canonicalJson(policy)
            )
              return;
            setCanvas(snapshot);
          },
          () => undefined,
        );
        initialAdmission.current = api.canvas(policy.canvasId, true);
      }
      let detail = await (initialAdmission.current ?? api.canvas(policy.canvasId));
      if (seq !== refreshSequence.current || leavingRef.current) return;
      verifiedSource.current = true;
      initialAdmission.current = null;
      const next = canvasDocumentPolicy(detail, location.origin);
      if (canonicalJson(next) !== canonicalJson(policy)) {
        // A response CSP is immutable, including same-origin incarnation
        // changes. Never update the admitted origin in this document.
        setNotice('Source policy changed — reopening Canvas');
        await leave(location.href, true);
        return;
      }
      const pending = layoutReceipt.current;
      if (pending && pending.sessionId === detail.sessionId && pending.semanticRevision === detail.semanticRevision) {
        if (detail.layout.revision === pending.layout.revision) layoutReceipt.current = null;
        else if (detail.indexRevision <= pending.indexRevision)
          detail = {
            ...detail,
            layout: pending.layout,
            lastGoodLayout: pending.layout.state === 'invalid' ? detail.lastGoodLayout : pending.layout.document,
          };
        else layoutReceipt.current = null;
      } else layoutReceipt.current = null;
      if (detail.status === 'offline' && canvasRef.current?.status !== 'offline')
        setNotice('Dev server is not running. Run construct dev in the owning worktree to restart it.');
      canvasRef.current = detail;
      setCanvas(detail);
      blockedRef.current = false;
      setBlocked(false);
    } catch (error) {
      if (seq !== refreshSequence.current || leavingRef.current) return;
      initialAdmission.current = null;
      stopAdmission();
      const absent = error instanceof ApiError && error.status === 404 && error.code === 'not_found';
      if (absent) {
        canvasRef.current = null;
        layoutReceipt.current = null;
        setCanvas(null);
        setOverrides({});
        setNotice('');
      }
      await beforeLeave.current().catch(() => undefined);
      if (absent || seq !== refreshSequence.current || leavingRef.current) return;
      setNotice(`Canvas unavailable: ${String(error)}`);
      setCanvas((previous) => {
        const next = previous
          ? { ...previous, status: 'unreachable' as const, origin: null, sessionId: null, writeReady: false }
          : null;
        canvasRef.current = next;
        return next;
      });
    }
  }, [policy, leave, stopAdmission]);
  useEffect(() => {
    void refresh();
    refreshSources();
    const unsubscribe = subscribeEvents(
      (event) => {
        if (event.type === 'canvas-renders' && event.id === policy.canvasId) renderEvents.current(event.keys);
        if (event.type === 'canvas-changed' || event.type === 'canvas-removed') {
          refreshSources();
          if (event.type === 'canvas-removed' ? event.id === policy.canvasId : event.ids.includes(policy.canvasId))
            void refresh();
        } else if (event.type === 'canvas-navigate') {
          const target = canvasNavigateSchema.safeParse(event.target),
            seen = `${event.seq}@${event.at}`;
          if (!target.success || sessionStorage.getItem('sbr-nav-seen') === seen) return;
          sessionStorage.setItem('sbr-nav-seen', seen);
          if (target.data.canvas === policy.canvasId) {
            const url = canvasUrl(location.origin, target.data);
            cancelPlayback.current();
            setView(readCanvasView(new URL(url)));
          } else void leave(canvasUrl(location.origin, target.data));
        } else if (event.type === 'navigate') {
          const seen = `${event.seq}@${event.at}`;
          if (sessionStorage.getItem('sbr-nav-seen') === seen) return;
          sessionStorage.setItem('sbr-nav-seen', seen);
          void leave(hostUrl(location.origin, event.target));
        } else if (event.type === 'review-changed' || event.type === 'review_updated') refreshSources();
      },
      () => {
        renderEvents.current();
        void refresh();
        refreshSources();
      },
    );
    return () => {
      refreshSequence.current++;
      unsubscribe();
      mutation.current?.abort();
    };
  }, [policy.canvasId, refresh, refreshSources, leave]);
  useEffect(() => {
    const pop = () => {
      cancelPlayback.current();
      setView(readCanvasView());
    };
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !picker &&
        !pickerOpen.current &&
        !target?.isContentEditable &&
        !['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')
      ) {
        setCompare(null);
        cancelPlayback.current();
        setView((v) => ({ ...v, selected: compare ? null : v.selected, mode: 'canvas' }));
      }
    };
    window.addEventListener('popstate', pop);
    // Observe picker ownership before its own Escape handler closes it.
    // A single Escape must not also leave the staged Frame.
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('popstate', pop);
      window.removeEventListener('keydown', key, true);
    };
  }, [picker, compare]);
  useEffect(() => {
    if (canvas) document.title = `${canvas.title} · Construct`;
  }, [canvas]);
  const selected = canvas?.members.find((m) => m.id === view.selected);
  const selectedGroup = selected ? comparisonKey(selected) : null;
  const effectiveView = useMemo(() => {
    const raw =
      selectedGroup && !view.explicitChoice && deviceChoices[selectedGroup]
        ? { ...view, ...deviceChoices[selectedGroup] }
        : view;
    return sanitizeCanvasViewForMember(selected, raw);
  }, [view, selected, selectedGroup, deviceChoices]);
  useEffect(() => {
    if (!leaving) history.replaceState(null, '', viewUrl(policy.canvasId, effectiveView));
  }, [policy.canvasId, effectiveView, leaving]);
  const preferenceFor = useCallback(
    (member: IndexedMember) => {
      const group = comparisonKey(member);
      // A selected comparison uses one common explicit choice (including
      // a direct page route's device selection) for every member.
      const raw =
        group && group === selectedGroup
          ? {
              device: effectiveView.device,
              orientation: effectiveView.orientation,
              shell: effectiveView.shell,
              appearance: effectiveView.appearance,
            }
          : (deviceChoices[group ?? member.id] ?? deviceChoices[member.id]);
      return raw ? sanitizeDeviceChoiceForMember(member, raw) : undefined;
    },
    [deviceChoices, selectedGroup, effectiveView],
  );
  const boot = useCallback(
    (member: IndexedMember) => memberBoot(member, effectiveView, scheme, 'capture', preferenceFor(member)),
    [effectiveView, scheme, preferenceFor],
  );
  const staged = view.mode !== 'canvas' && selected;
  const stageBoot = staged ? boot(selected) : null;
  const changeDevice = useCallback(
    (patch: Partial<DeviceChoice>) => {
      if (!view.selected) return;
      cancelPlayback.current();
      const raw = {
        device: effectiveView.device,
        orientation: effectiveView.orientation,
        shell: effectiveView.shell,
        appearance: effectiveView.appearance,
        ...patch,
      };
      const choice = selected ? sanitizeDeviceChoiceForMember(selected, raw) : raw;
      setDeviceChoices((old) => {
        const next = { ...old, [view.selected!]: choice };
        if (selectedGroup) {
          delete next[selectedGroup];
          next[selectedGroup] = choice;
        }
        return next;
      });
      setView((v) => ({ ...v, ...choice, explicitChoice: true }));
    },
    [view.selected, selected, selectedGroup, effectiveView],
  );
  const restoreDeclared = useCallback((members: IndexedMember[]) => {
    setOverrides((old) => {
      const next = { ...old };
      for (const member of members) {
        const value = next[member.id];
        if (value) next[member.id] = { ...value, assignment: declaredSelection(member, value.assignment) };
      }
      return next;
    });
  }, []);
  const comparison = useComparison({
    canvas,
    selected,
    slots,
    failures: frameToasts,
    pool,
    restoreDeclared,
    blocked: blocked || leaving,
    gesture: gesture.current,
    compact: profile.compact,
    otherPicker: !!picker,
  });
  comparisonEvent.current = comparison.onEvent;
  const stageFlowMember = useCallback(
    (id: string) => {
      const member = canvasRef.current?.members.find((m) => m.id === id);
      const choice = member ? (preferenceFor(member) ?? defaultDeviceChoice) : defaultDeviceChoice;
      setView((v) => ({
        ...v,
        ...choice,
        selected: id,
        mode: profile.compact ? 'page' : 'focus',
        explicitChoice: false,
      }));
    },
    [preferenceFor, profile.compact],
  );
  const backFlow = useCallback(() => setView((v) => ({ ...v, mode: 'canvas' })), []);
  const resetDeclaredForPlayback = useCallback((id: string) => {
    setOverrides((old) => {
      if (!old[id]) return old;
      const next = { ...old };
      delete next[id];
      return next;
    });
  }, []);
  const playback = usePlayback({
    canvas,
    sourceRef: canvasRef,
    selected,
    slots,
    pool,
    staged: !!staged,
    blocked: blocked || leaving || canvas?.status !== 'live' || !policy.origin,
    compact: profile.compact,
    stage: stageFlowMember,
    back: backFlow,
    otherPicker: !!picker || comparison.inert,
    resetDeclared: resetDeclaredForPlayback,
    closeOthers: () => closePlaybackOthers.current(),
  });
  cancelPlayback.current = playback.cancel;
  admissionFailure.current = playback.admissionError;
  const controls = useStageControls({
    member: selected,
    sessionId: canvas?.sessionId,
    slots,
    pool,
    staged: view.mode !== 'canvas' && !blocked && !leaving,
    compact: profile.compact,
    fixtureLocked: comparison.active || playback.active,
    argsLocked: playback.active,
  });
  const device = useStageDevice({
    boot: stageBoot ?? (selectedGroup && selected ? boot(selected) : null),
    choice: effectiveView,
    change: changeDevice,
    slot: controls.slot,
    pool,
    staged: !!staged,
    touch: profile.touch,
    compact: profile.compact,
    otherPicker: controls.inert || comparison.inert || playback.inert || !!picker,
    desktopOnly: selected ? isAvaloniaMember(selected) : false,
  });
  pickerOpen.current = controls.inert || device.inert || comparison.inert || playback.inert;
  closePlaybackOthers.current = () => {
    controls.closePickers();
    device.closePickers();
    comparison.closePicker();
    setPicker(null);
  };
  const otherControlOpen = controls.inert || device.inert;
  const closePlaybackPicker = playback.closePicker;
  useEffect(() => {
    if (otherControlOpen) closePlaybackPicker();
  }, [otherControlOpen, closePlaybackPicker]);
  outsidePress.current = (member, documentId, generation) => {
    if (
      member === selected?.id &&
      slots.some(
        (s) => s.memberId === member && s.admitted && s.documentId === documentId && s.generation === generation,
      )
    ) {
      controls.closePickers();
      device.closePickers();
      comparison.closePicker();
      playback.closePicker();
      setPicker(null);
    }
  };
  const writable =
    !!canvas &&
    !blocked &&
    !saving &&
    canvas.status === 'live' &&
    canvas.writeReady &&
    canvas.layout.state !== 'invalid' &&
    canvas.origin === policy.origin &&
    canvas.sessionId === policy.sessionId;
  const moveLayout = useCallback(
    async (edit: LayoutDrag) => {
      const current = canvasRef.current;
      if (
        !current ||
        blockedRef.current ||
        mutation.current ||
        current.status !== 'live' ||
        !current.writeReady ||
        current.layout.state === 'invalid' ||
        !policy.origin ||
        current.sessionId !== policy.sessionId ||
        current.origin !== policy.origin
      )
        return;
      if (current.semanticRevision !== edit.semanticRevision || current.layout.revision !== edit.layoutRevision) {
        setNotice('Layout conflict — the source changed during the drag');
        void refresh();
        return;
      }
      const controller = new AbortController();
      mutation.current = controller;
      setSaving(true);
      try {
        const body = layoutEditSchema.parse({
          type: 'edit',
          canvasId: current.id,
          semanticRevision: edit.semanticRevision,
          layoutRevision: edit.layoutRevision,
          edits: [{ type: 'set-position', key: edit.key, x: edit.x, y: edit.y }],
        });
        const cap = await api.layoutCapability(current.id, controller.signal);
        if (
          blockedRef.current ||
          cap.origin !== policy.origin ||
          cap.canvasId !== current.id ||
          cap.sessionId !== policy.sessionId ||
          canvasRef.current?.sessionId !== policy.sessionId
        )
          throw new Error('Retired layout capability');
        const response = await fetch(new URL('/__construct/v2/layout', policy.origin), {
          method: 'POST',
          mode: 'cors',
          credentials: 'omit',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${cap.capability}` },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!response.ok) {
          const error = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
          throw new Error(error?.error?.message ?? `Layout conflict (${response.status})`);
        }
        const layout = layoutReadSchema.parse(await response.json());
        if (
          blockedRef.current ||
          layout.state === 'invalid' ||
          canvasRef.current?.sessionId !== policy.sessionId ||
          canvasRef.current?.semanticRevision !== current.semanticRevision
        )
          return;
        layoutReceipt.current = {
          sessionId: current.sessionId,
          semanticRevision: current.semanticRevision,
          indexRevision: current.indexRevision,
          layout,
        };
        const next = { ...canvasRef.current, layout, lastGoodLayout: layout.document };
        canvasRef.current = next;
        setCanvas(next);
        setNotice('Layout saved');
        void refresh();
      } catch (error) {
        if (!controller.signal.aborted) {
          setNotice(`Layout conflict: ${String(error)}`);
          void refresh();
        }
      } finally {
        if (mutation.current === controller) {
          mutation.current = null;
          setSaving(false);
        }
      }
    },
    [policy, refresh],
  );

  const groupAssignmentFor = comparison.assignmentFor;
  const playbackAssignmentFor = playback.assignmentFor;
  const assignmentFor = useCallback(
    (member: IndexedMember) => {
      const value = overrides[member.id];
      if (
        !value ||
        value.sourceRevision !== member.sourceRevision ||
        value.graphId !== member.graphId ||
        value.graphRevision !== member.graphRevision
      )
        return playbackAssignmentFor(member, groupAssignmentFor(member, member.assignment));
      if (
        value.theme !== boot(member).theme &&
        value.assignment.globals &&
        !Object.hasOwn(member.assignment.globals ?? {}, 'theme')
      ) {
        const globals = { ...value.assignment.globals };
        delete globals.theme;
        return playbackAssignmentFor(member, groupAssignmentFor(member, { ...value.assignment, globals }));
      }
      return playbackAssignmentFor(member, groupAssignmentFor(member, value.assignment));
    },
    [overrides, boot, groupAssignmentFor, playbackAssignmentFor],
  );
  const liveGroup = !staged && compare === selectedGroup ? compare : null;
  const canWarm = selected && memberOverviewMode(selected) === 'live' && profile.canWarm;
  useLayoutEffect(() => {
    if (!liveGroup) setCompare(null);
    if (!canWarm || liveGroup) {
      setWarm(null);
      return;
    }
    if (staged) {
      setWarm(selected.id);
      return;
    }
    if (warm === selected.id) return;
    setWarm(null);
    // Restart the quiet interval even if selection survived a gesture.
    const timer = setTimeout(() => {
      if (gestureEpoch.current === settled && !gesture.current) setWarm(selected.id);
    }, 150);
    return () => clearTimeout(timer);
  }, [canWarm, liveGroup, staged, selected?.id, warm, settled]);
  const desired = useMemo<DesiredCanvasFrame[]>(() => {
    if (
      !canvas ||
      playback.blocking ||
      blocked ||
      leaving ||
      !policy.origin ||
      canvas.status !== 'live' ||
      canvas.sessionId !== policy.sessionId ||
      canvas.origin !== policy.origin
    )
      return [];
    let members: IndexedMember[];
    if (view.mode !== 'canvas') members = selected ? [selected] : [];
    else if (liveGroup)
      members = canvas.members.filter((m) => comparisonKey(m) === liveGroup && memberOverviewMode(m) === 'live');
    else members = canWarm && warm === selected.id ? [selected] : [];
    return members
      .filter((m) => m.status === 'static-only')
      .slice(0, playback.active ? 1 : profile.maxLive)
      .map((member) => ({
        canvas,
        member,
        boot: memberBoot(member, effectiveView, scheme, 'canvas', preferenceFor(member)),
        assignment: assignmentFor(member),
      }));
  }, [
    canvas,
    blocked,
    leaving,
    policy,
    view,
    selected,
    canWarm,
    warm,
    liveGroup,
    profile.maxLive,
    scheme,
    assignmentFor,
    preferenceFor,
    effectiveView,
    playback.active,
    playback.blocking,
  ]);
  useLayoutEffect(() => {
    const instance = pool.current;
    if (!instance) return;
    if (blocked || leaving || playback.blocking || !policy.origin) {
      instance.block();
      return;
    }
    instance.unblock();
    if (canvas) instance.retainMembers(new Set(canvas.members.map((m) => m.id)));
    instance.update(desired, playback.active ? 1 : profile.maxLive, {
      warm: !liveGroup && !staged,
      touchOverview: profile.touch && view.mode === 'canvas',
      inert: Boolean(picker) || controls.inert || device.inert || comparison.inert || playback.inert,
    });
    instance.reposition();
  }, [
    desired,
    liveGroup,
    staged,
    blocked,
    leaving,
    policy.origin,
    canvas,
    profile.maxLive,
    profile.touch,
    view.mode,
    picker,
    controls.inert,
    device.inert,
    comparison.inert,
    playback.inert,
    playback.active,
    playback.blocking,
  ]);
  const gestureChanged = useCallback((active: boolean) => {
    pool.current?.setGesture(active);
    gesture.current = active;
    if (active) gestureEpoch.current++;
    else setSettled(gestureEpoch.current);
  }, []);
  const reposition = useCallback(() => pool.current?.reposition(), []);
  const inputs: PreviewInput[] = useMemo(() => {
    if (!canvas) return [];
    const order = new Map(visible.map((v, i) => [v.id, { ...v, i }]));
    return [...canvas.members]
      .sort(
        (a, b) =>
          Number(order.get(b.id)?.visible ?? false) - Number(order.get(a.id)?.visible ?? false) ||
          Number(b.id === view.selected) - Number(a.id === view.selected) ||
          // Keep visible siblings in reading order. Rank offscreen prefetch by distance.
          (order.get(a.id)?.visible
            ? 0
            : (order.get(a.id)?.distance ?? Infinity) - (order.get(b.id)?.distance ?? Infinity)),
      )
      .map((member) => ({
        eligible: !leaving && canvas.status === 'live' && member.status === 'static-only',
        session: canvas.sessionId,
        request: {
          memberId: member.id,
          priority: order.get(member.id)?.visible ? ('visible' as const) : ('other' as const),
          sourceRevision: member.sourceRevision,
          graphDigest: member.graphDigest,
          assignment: assignmentFor(member),
          boot: boot(member),
        },
      }));
  }, [canvas, view.selected, visible, boot, leaving, assignmentFor]);
  const previews = useCanvasPreviews(
    policy.canvasId,
    inputs,
    zoom,
    gesture,
    refresh,
    renderEvents,
    !!staged || visible.length > 0,
  );
  const inputByMember = useMemo(() => new Map(inputs.map((input) => [input.request.memberId, input])), [inputs]);
  const previewKeys = useMemo(
    () => new Map(inputs.map((input) => [input.request.memberId, canonicalJson(input)])),
    [inputs],
  );
  const placeholder = (member: IndexedMember) =>
    !slots.some((slot) => slot.memberId === member.id && slot.admitted) && !hasImage(previews[member.id]);
  const render = (member: IndexedMember, scale: number) => (
    <Box data-live-target={staged ? member.id : undefined} sx={{ position: 'absolute', inset: 0 }}>
      <Thumbnail
        entry={previews[member.id]}
        input={inputByMember.get(member.id)!}
        zoom={scale}
        offline={canvas?.status === 'offline'}
        connecting={!!(staged || liveGroup) && slots.some((s) => s.memberId === member.id && s.phase === 'mounting')}
      />
    </Box>
  );
  const choiceForMember = useCallback(
    (id: string, previous: CanvasView) => {
      const member = canvas?.members.find((m) => m.id === id),
        prior = canvas?.members.find((m) => m.id === previous.selected);
      if (
        previous.selected === id ||
        (member && prior && comparisonKey(member) && comparisonKey(member) === comparisonKey(prior))
      )
        return {};
      return {
        ...(member ? (preferenceFor(member) ?? defaultDeviceChoice) : defaultDeviceChoice),
        explicitChoice: false,
      };
    },
    [canvas, preferenceFor],
  );
  const select = useCallback(
    (id: string) => {
      cancelPlayback.current();
      setView((v) => ({ ...v, ...choiceForMember(id, v), selected: id }));
    },
    [choiceForMember],
  );
  const focus = useCallback(
    (id: string) => {
      cancelPlayback.current();
      setView((v) => ({ ...v, ...choiceForMember(id, v), mode: profile.compact ? 'page' : 'focus', selected: id }));
    },
    [choiceForMember, profile.compact],
  );
  const page = (id: string) => {
    cancelPlayback.current();
    window.open(
      viewUrl(policy.canvasId, { ...view, ...choiceForMember(id, view), selected: id, mode: 'page' }),
      '_blank',
      'noopener',
    );
  };
  const items = [
    ...sources.map(canvasPickerItem),
    ...reviews.map((r) => ({ id: r.id, label: r.title, detail: r.state, group: 'Reviews' })),
  ];
  const tools = (
    <>
      {staged ? (
        <DockButton
          label="Back to Canvas"
          onClick={() => {
            cancelPlayback.current();
            setView((v) => ({ ...v, mode: 'canvas' }));
          }}
        >
          <ArrowBackIcon sx={{ fontSize: 18 }} />
          Canvas
        </DockButton>
      ) : (
        <>
          <DockButton label="Focus selected frame" disabled={!selected} onClick={() => selected && focus(selected.id)}>
            <GridViewIcon sx={{ fontSize: 18 }} />
          </DockButton>
          <ZoomPill
            zoom={zoom}
            onZoomIn={() => surface.current?.zoomBy(1.25)}
            onZoomOut={() => surface.current?.zoomBy(0.8)}
            onActual={() => surface.current?.actual()}
            onFit={() => surface.current?.fit()}
            onSelection={selected ? () => surface.current?.selection() : null}
          />
        </>
      )}
      <DockDivider />
      <DockButton label="Open frame page" disabled={!selected} onClick={() => selected && page(selected.id)}>
        <OpenInNewIcon sx={{ fontSize: 18 }} />
      </DockButton>
      {controls.fixtureButton}
      {comparison.button}
      {playback.flowButton}
      {playback.scriptButton}
      {device.deviceButton}
      {device.keyboardButton}
      {controls.storyButton}
      <ThemePill dock />
    </>
  );
  return (
    <Box
      data-testid="construct-canvas-document"
      data-policy-origin={policy.origin ?? 'none'}
      data-policy-session={policy.sessionId ?? 'none'}
      data-layout-revision={canvas?.layout.revision ?? 'unknown'}
      data-write-ready={String(writable)}
      sx={{
        position: 'fixed',
        inset: 0,
        overflow: 'hidden',
        bgcolor: tokens.canvas,
        color: tokens.text,
        fontFamily: tokens.font,
      }}
    >
      {canvas ? (
        staged && stageBoot ? (
          <Backdrop glow={null}>
            <DeviceStage
              frameUrl={null}
              frameKey={selected.id}
              device={catalogueManifest(stageBoot.device)}
              geometry={frameGeometry(stageBoot.device, stageBoot.orientation, stageBoot.shell).geometry}
              landscape={stageBoot.orientation === 'landscape'}
              shell={stageBoot.shell}
              scale="fit"
              keyboard={device.keyboard}
              keyboardViewport={device.viewport}
              overlayRoot={poolRoot.current}
              onGeometry={reposition}
              dark={stageBoot.theme === 'dark'}
              iframeRef={unusedIframe}
              onFrameLoad={() => undefined}
              placeholder={placeholder(selected)}
              frameContent={(scale) => render(selected, scale)}
              inert={Boolean(picker) || controls.inert || device.inert || comparison.inert || playback.inert}
              caption={
                view.mode === 'focus' ? (
                  <>
                    {selected.title} · {catalogueManifest(stageBoot.device).name}
                  </>
                ) : undefined
              }
            />
          </Backdrop>
        ) : (
          <CanvasSurface
            ref={surface}
            gesture={gesture}
            poolRoot={poolRoot}
            previewKey={(member) => previewKeys.get(member.id)!}
            previewEntry={(member) => previews[member.id]}
            connecting={(member) =>
              !!liveGroup && slots.some((s) => s.memberId === member.id && s.phase === 'mounting')
            }
            liveGroup={liveGroup}
            liveIds={new Set(desired.map((d) => d.member.id))}
            compare={(member) => {
              if (!member || comparisonKey(member) === liveGroup) {
                setCompare(null);
                setView((v) => ({ ...v, selected: null }));
              } else {
                select(member.id);
                setCompare(comparisonKey(member));
              }
            }}
            canvas={canvas}
            selected={view.selected}
            writable={writable}
            boot={boot}
            placeholder={placeholder}
            render={render}
            select={select}
            focus={focus}
            page={page}
            moveLayout={moveLayout}
            onZoom={setZoom}
            onGesture={gestureChanged}
            onVisible={setVisible}
            onGeometry={reposition}
            comparisonStatus={comparison.statusFor}
            scrollStatus={comparison.scrollStatus}
          />
        )
      ) : (
        <Backdrop glow={null}>
          <Typography sx={{ m: 'auto', color: tokens.textMuted }}>
            {blocked && !initialAdmission.current ? 'Canvas unavailable' : 'Loading Canvas…'}
          </Typography>
        </Backdrop>
      )}
      <Box
        ref={poolRoot}
        data-testid="canvas-pool"
        sx={{ position: 'absolute', inset: 0, transformOrigin: '0 0', pointerEvents: 'none', zIndex: 1 }}
      />
      <Box
        data-chrome
        sx={{
          position: 'absolute',
          top: 'calc(var(--sat, 0px) + 16px)',
          left: 'calc(var(--sal, 0px) + 16px)',
          display: 'flex',
          gap: 1,
          alignItems: 'center',
          maxWidth: 'calc(100% - 32px)',
          zIndex: 5,
        }}
      >
        <Pill
          title="Choose source"
          onClick={(e) => {
            controls.closePickers();
            device.closePickers();
            comparison.closePicker();
            playback.closePicker();
            setPicker(e.currentTarget);
          }}
        >
          {canvas?.title ?? 'Canvas'}
        </Pill>
        {canvas && (
          <Glass sx={{ px: 1.5, py: 0.75, fontSize: 12, color: tokens.textSecondary }}>
            {leaving
              ? 'Reopening'
              : initialAdmission.current
                ? 'Connecting'
                : blocked
                  ? 'Unavailable'
                  : canvas.status === 'live'
                    ? 'Live source'
                    : canvas.status}
            {!writable && ' · Read-only'}
            {canvas.layout.state === 'invalid' && ' · Invalid layout'}
          </Glass>
        )}
      </Box>
      {view.mode === 'focus' && !profile.compact ? (
        <>
          {controls.inline && (
            <Box
              data-chrome
              sx={{
                position: 'absolute',
                top: 'calc(var(--sat, 0px) + 16px)',
                left: '50%',
                transform: 'translateX(-50%)',
                width: 'min(44vw, 640px)',
                zIndex: 6,
              }}
            >
              {controls.story()}
            </Box>
          )}
          <Glass
            data-chrome
            sx={{
              position: 'absolute',
              top: 'calc(var(--sat, 0px) + 16px)',
              right: 'calc(var(--sar, 0px) + 16px)',
              display: 'flex',
              alignItems: 'center',
              px: 0.5,
              gap: 0.25,
              zIndex: 6,
            }}
          >
            {tools}
          </Glass>
        </>
      ) : (
        <Dock
          secondary={controls.inline ? controls.story(true) : undefined}
          secondaryWidth={controls.inline ? controls.width : 0}
        >
          {tools}
        </Dock>
      )}
      {!controls.inline && controls.story()}
      {controls.fixturePanel}
      {comparison.panel}
      {playback.panel}
      {device.devicePanel}
      {device.keyboardPanel}
      {(notice || controls.notice || device.notice || playback.notice) && (
        <Glass
          sx={{
            position: 'absolute',
            bottom: 16,
            right: 16,
            maxWidth: 360,
            p: 1.5,
            fontSize: 13,
            color: tokens.textSecondary,
            zIndex: 5,
          }}
        >
          <Typography data-testid="canvas-notice" sx={{ fontSize: 13 }}>
            {playback.notice || device.notice || controls.notice || notice}
          </Typography>
          <Pill title="Dismiss" onClick={() => setNotice('')}>
            Dismiss
          </Pill>
        </Glass>
      )}
      <FrameErrorToast
        toast={frameToasts.find((t) => t.frameId === view.selected) ?? frameToasts[0] ?? null}
        onRetry={() => {
          const toast = frameToasts.find((t) => t.frameId === view.selected) ?? frameToasts[0];
          if (toast) pool.current?.retry(toast.frameId);
        }}
        onDismiss={() => {
          const toast = frameToasts.find((t) => t.frameId === view.selected) ?? frameToasts[0];
          if (toast) pool.current?.dismiss(toast.frameId);
        }}
      />
      <ListPicker
        open={Boolean(picker)}
        anchor={picker}
        title="Source"
        items={items}
        selectedId={policy.canvasId}
        onClose={() => setPicker(null)}
        onChoose={(id) => {
          setPicker(null);
          if (id === policy.canvasId) return;
          void leave(
            id.startsWith('canvas:')
              ? canvasUrl(location.origin, { canvas: id })
              : hostUrl(location.origin, { review: id }),
          );
        }}
      />
    </Box>
  );
}
