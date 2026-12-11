import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import GridViewIcon from '@mui/icons-material/GridViewOutlined';
import KeyboardIcon from '@mui/icons-material/KeyboardOutlined';
import LaunchIcon from '@mui/icons-material/Launch';
import MenuIcon from '@mui/icons-material/Menu';
import MoreIcon from '@mui/icons-material/MoreHoriz';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import RefreshIcon from '@mui/icons-material/Refresh';
import ScreenRotationIcon from '@mui/icons-material/ScreenRotationOutlined';
import {
  Alert,
  Box,
  Chip,
  Dialog,
  FormControlLabel,
  MenuItem,
  Popover,
  Select,
  Snackbar,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canvasShell, snapshotName, storyDevices } from '../../shared/canvas';
import { type CanvasSummary, canvasNavigateSchema, canvasUrl } from '../../shared/canvasNavigation';
import type { Json, RuntimeSchema, StoryToHost } from '../../shared/protocol';
import { type Bar, validateBar } from '../../shared/storyBar';
import type { Board, KeyboardLayout, ManifestDevice, ReviewDetail, ReviewSummary, Shell } from '../../shared/types';
import { api, subscribeEvents } from './api';
import { Backdrop, glowColor, useAmbientColor } from './Backdrop';
import { browserEnv, HostBridge } from './bridge';
import { Canvas, type CanvasCellRef, type CanvasHandle, DeviceIcon, navigationOrder } from './Canvas';
import { FloatingMenu, Glass, Pill, THEMES, ThemePill, ZoomPill } from './Chrome';
import { standalone, useProfile } from './capability';
import { DeviceStage, SANDBOX, type ScaleMode } from './DeviceStage';
import { Dock, DockButton, DockDivider } from './Dock';
import { FALLBACK_DEVICES, geometryFor, KNOWN_LIMITS, resolveDevice } from './devices';
import { FrameErrorToast } from './FrameErrorToast';
import { FrameSkeleton } from './FrameSkeleton';
import { type FrameErrorToastState, FrameRecoveryController } from './frameResilience';
import { defaultLayout, LAYOUTS, requestedHeight } from './keyboard';
import { dropdownPaperSx, dropdownPlacement, ListPicker } from './ListPicker';
import { BoardsPanel } from './Panels';
import { agentPrompt, ReviewStateBanner, ReviewStatePanel } from './ReviewState';
import { StoryBar } from './StoryBar';
import { type BarIdentity, defaultBar, StoryBarModel } from './storyBarModel';
import { buzz, TouchControl, useTouchSettings } from './Touch';
import * as telemetry from './telemetry';
import { useThemeControls } from './theme';
import { tokens } from './tokens';
import { parseView, serializeView, standaloneUrl, storyFrameUrl, type ViewState } from './viewState';
import { LegacyEditor, type WidgetItem, widgetItems } from './Widget';

type Picker = null | 'rv' | 'device' | 'shell' | 'keyboard';

interface StoryInfo {
  review: { question?: string; summary?: string; devices?: string[] } | null;
  argTypes: Record<string, import('../../shared/protocol').ArgTypeLite>;
  appliedArgs: Record<string, Json>;
}

const STATE_LABEL: Record<ReviewSummary['state'], string> = {
  ok: 'ok',
  invalid: 'file has errors',
  missing: 'file missing',
  unreachable: 'Storybook unreachable',
  loading: 'loading',
};

const SHELL_LABEL: Record<Shell, string> = {
  browser: 'Browser (Safari)',
  pwa: 'Home-screen web app',
  native: 'Native shell',
};

function isTypingTarget(el: EventTarget | null): boolean {
  const h = el as HTMLElement | null;
  if (!h) return false;
  return h.isContentEditable || h.tagName === 'INPUT' || h.tagName === 'TEXTAREA' || h.tagName === 'SELECT';
}

export function App() {
  const [view, setView] = useState<ViewState>(() => parseView(location.search));
  // The reviewed app follows the Host's appearance (emulated prefers-color-scheme).
  const { scheme: hostScheme } = useThemeControls();
  const [reviews, setReviews] = useState<ReviewSummary[]>([]);
  const [canvasSources, setCanvasSources] = useState<CanvasSummary[]>([]);
  const [rv, setRv] = useState<ReviewDetail | null>(null);
  const [frameNonce, setFrameNonce] = useState(0);
  const [picker, setPickerState] = useState<Picker>(null);
  // The trigger a dropdown hangs from (null: centred under the top bar).
  const [pickerAnchor, setPickerAnchor] = useState<HTMLElement | null>(null);
  const setPicker = useCallback((p: Picker, anchor: HTMLElement | null = null) => {
    setPickerAnchor(anchor);
    setPickerState(p);
  }, []);
  const [scale, _setScale] = useState<ScaleMode>('fit');
  const [storyAnchor, setStoryAnchor] = useState<HTMLElement | null>(null);
  const [storyPopupOpen, setStoryPopupOpen] = useState(false);
  const [storyBarWidth, setStoryBarWidth] = useState(0);
  const dockStory = useRef<HTMLElement | null>(null);
  const [toast, setToast] = useState<{ msg: string; severity: 'info' | 'error' | 'success' } | null>(null);
  const [frameToasts, setFrameToasts] = useState<readonly FrameErrorToastState[]>([]);

  // Bridge-reported state (only applied values are shown).
  const [ready, setReady] = useState(false);
  // Touch input preferences (phone/tablet frames); null = story not connected.
  const [touch, patchTouch] = useTouchSettings();
  const [touchSupported, setTouchSupported] = useState<boolean | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [bridgeMissing, setBridgeMissing] = useState(false);
  const [_leader, setLeader] = useState('Control+Backquote');
  const [storyInfo, setStoryInfo] = useState<StoryInfo | null>(null);
  const [runtime, setRuntime] = useState<{ schema: RuntimeSchema | null; applied: Record<string, Json> }>({
    schema: null,
    applied: {},
  });
  const [scheme, setScheme] = useState<'light' | 'dark'>('dark');
  const [editableFocus, setEditableFocus] = useState(false);
  const [appliedOverlap, setAppliedOverlap] = useState(0);

  // Keyboard model.
  const [kbLayout, setKbLayout] = useState<KeyboardLayout | null>(null);
  const [kbOverride, setKbOverride] = useState<number | null>(null);
  const [kbAccessory, setKbAccessory] = useState(true);

  // Replay only values acknowledged by the previous bridge generation.
  const desired = useRef(new Map<string, Record<string, Json>>());
  const written = useRef({ args: new Set<string>(), settings: new Set<string>() });
  const replayed = useRef(false);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const canvasRef = useRef<CanvasHandle>(null);
  const [snapshotVersion, setSnapshotVersion] = useState<Record<string, number>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const missingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bridgeWait = useRef<ReturnType<typeof telemetry.begin> | null>(null);
  const bootRecorded = useRef(false);
  const handlerRef = useRef<(m: StoryToHost, gen: number) => void>(() => undefined);
  const bridgeRef = useRef<HostBridge | null>(null);
  if (!bridgeRef.current) {
    bridgeRef.current = new HostBridge(
      browserEnv(() => iframeRef.current),
      (m, gen) => handlerRef.current(m, gen),
    );
  }
  const bridge = bridgeRef.current;

  useEffect(() => {
    history.replaceState(null, '', serializeView(view));
  }, [view]);
  useEffect(() => {
    const story = rv?.boards.flatMap((b) => b.stories).find((st) => st.id === view.story);
    document.title = view.mode === 'page' && story && rv ? `${story.name} · ${rv.title}` : rv ? rv.title : 'Construct';
  }, [view.mode, view.story, rv]);

  const devices: ManifestDevice[] = rv?.devices.length ? rv.devices : FALLBACK_DEVICES;
  const device = resolveDevice(view.device, devices) ?? devices.find((d) => d.kind === 'desktop') ?? devices[0]!;
  const geometry = geometryFor(device, view.orientation, view.shell);
  const board: Board | null = rv?.boards.find((b) => b.key === view.board) ?? null;
  const storyId = board?.stories.some((s) => s.id === view.story) ? view.story : (board?.stories[0]?.id ?? null);
  const variantIndex = board && storyId ? board.stories.findIndex((s) => s.id === storyId) : -1;
  const reviewMode = Boolean(rv?.bridge);
  // Capability profile: phones get a compact layout, real touch, fewer live
  // frames and no backdrop blur (capability.ts).
  const prof = useProfile();
  // On a phone, a phone story fills the screen: the reviewer's phone *is* the
  // device, so no bezel and the browser shell (Safari already applies safe areas).
  const fullBleed = prof.compact && view.mode === 'page' && device.kind === 'phone';
  // Installed as a PWA, the Host covers the whole screen (viewport-fit=cover):
  // the story then runs as a home-screen app with the device's safe areas.
  // In a Safari tab it stays inside the safe area as a browser page.
  const pwaHost = fullBleed && standalone();
  const frameUrl =
    view.mode !== 'canvas' && rv?.storybook && storyId
      ? storyFrameUrl(
          rv.storybook,
          storyId,
          fullBleed ? { ...view, shell: pwaHost ? 'pwa' : 'browser', orientation: 'portrait' } : view,
          reviewMode,
          hostScheme,
        )
      : null;
  const frameKey = `${frameUrl ?? ''}#${frameNonce}`;
  const snap = rv?.buildId && storyId && view.mode !== 'canvas' ? snapshotName(storyId, device.id, hostScheme) : null;
  const ambient = useAmbientColor(
    snap && rv?.buildId ? `/api/snapshots/${rv.id}/${rv.buildId}/${encodeURIComponent(snap)}` : null,
  );

  const layout = kbLayout ?? defaultLayout(device);
  // A real touch device brings its own keyboard.
  const kbVisible =
    !prof.touch &&
    device.kind !== 'desktop' &&
    layout !== 'none' &&
    (view.kb === 'pinned' || (view.kb === 'auto' && editableFocus));
  const kbHeight = requestedHeight(layout, geometry.keyboardHeight, kbOverride);
  const kbAccessoryOn = kbAccessory && layout !== 'hardware' && layout !== 'ipad-floating';

  const patchView = useCallback((p: Partial<ViewState>) => setView((v) => ({ ...v, ...p })), []);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const { choice: themeChoice, setChoice: setThemeChoice } = useThemeControls();
  const profileCompact = useRef(prof.compact);
  profileCompact.current = prof.compact;
  // The full-screen stage with its top bar does not fit a phone: use the page view.
  useEffect(() => {
    if (prof.compact && view.mode === 'focus') patchView({ mode: 'page' });
  }, [prof.compact, view.mode, patchView]);
  const notify = useCallback(
    (msg: string, severity: 'info' | 'error' | 'success' = 'info') => setToast({ msg, severity }),
    [],
  );

  // ---- Frame error resilience (auto-retry, bounded backoff, compact toast) ----
  const activeFrameId = view.mode !== 'canvas' && rv?.id && storyId ? `${rv.id}|${storyId}|${device.id}` : null;
  const activeFrameIdRef = useRef(activeFrameId);
  activeFrameIdRef.current = activeFrameId;
  const deviceKindRef = useRef(device.kind);
  deviceKindRef.current = device.kind;
  const storyLabelRef = useRef<string>('Story');
  storyLabelRef.current = (board && variantIndex >= 0 ? board.stories[variantIndex]?.name : null) ?? storyId ?? 'Story';
  const [recovery] = useState(
    () =>
      new FrameRecoveryController({
        onReload: (frameId, reason) => {
          if (frameId !== activeFrameIdRef.current) return;
          setFrameNonce((n) => n + 1);
          if (reason === 'source_build') notify('Storybook updated — reloaded in place');
        },
        onToastChange: (toasts) => setFrameToasts(toasts),
        onTelemetry: (ev) => {
          telemetry.record(
            ev.level,
            ev.event,
            { ...ev.attrs, device: deviceKindRef.current, mode: viewRef.current.mode },
            ev.msg,
          );
        },
      }),
  );
  useEffect(() => () => recovery.dispose(), [recovery]);
  const prevFrameId = useRef<string | null>(null);
  useEffect(() => {
    if (prevFrameId.current && prevFrameId.current !== activeFrameId) recovery.leaveFrame(prevFrameId.current);
    prevFrameId.current = activeFrameId;
  }, [activeFrameId, recovery]);
  const activeErrorToast = activeFrameId ? (frameToasts.find((t) => t.frameId === activeFrameId) ?? null) : null;

  // ---- Data loading -------------------------------------------------------
  const refreshReviews = useCallback(() => {
    api.reviews().then(setReviews, (e: Error) => notify(`Reviews: ${e.message}`, 'error'));
  }, [notify]);
  const refreshCanvasSources = useCallback(() => {
    void api.canvases().then(setCanvasSources, () => undefined);
  }, []);

  const loadReview = useCallback(
    async (id: string) => {
      try {
        const detail = await api.review(id);
        if (!bootRecorded.current) {
          bootRecorded.current = true;
          // Navigation start to the first review detail in hand.
          telemetry.duration('host_boot', performance.now(), { kind: detail.state, boards: detail.boards.length });
        }
        // Keep the same object when nothing changed so dependents stay stable.
        setRv((prev) => (prev && JSON.stringify(prev) === JSON.stringify(detail) ? prev : detail));
        return detail;
      } catch (e) {
        notify(`Review ${id}: ${(e as Error).message}`, 'error');
        setRv(null);
        return null;
      }
    },
    [notify],
  );

  useEffect(refreshReviews, [refreshReviews]);
  useEffect(refreshCanvasSources, [refreshCanvasSources]);

  useEffect(() => {
    if (!view.review) {
      setRv(null);
      setPicker('rv');
      return;
    }
    void loadReview(view.review);
  }, [view.review, loadReview, setPicker]);

  // Default board/variant when the publication loads or the board disappears.
  useEffect(() => {
    if (!rv) return;
    if (!board) {
      const first = rv.boards.find((b) => b.draft) ?? rv.boards[0];
      if (first) patchView({ board: first.key, story: first.stories[0]?.id ?? null });
    } else if (storyId !== view.story) {
      patchView({ story: storyId });
    }
  }, [rv, board, storyId, view.story, patchView]);

  // Server events: review-changed reloads in place; navigate follows the agent.
  const viewRef = useRef(view);
  viewRef.current = view;
  const rvRef = useRef(rv);
  rvRef.current = rv;
  useEffect(() => {
    // Reload the frame automatically when `/sbr-build.json` changes, or nudge a failed frame on index updates.
    const refreshCurrent = (id: string) => {
      const before = rvRef.current;
      void loadReview(id).then((d) => {
        if (!d || !before) return;
        const buildChanged =
          d.buildId !== before.buildId ||
          d.storybook !== before.storybook ||
          (before.state === 'unreachable' && d.state === 'ok');
        const boardsChanged = JSON.stringify(d.boards) !== JSON.stringify(before.boards);
        if (buildChanged) {
          if (activeFrameIdRef.current) recovery.reportSourceUpdate(activeFrameIdRef.current, 'build');
          else notify('Storybook updated — reloaded in place');
        } else if (boardsChanged && activeFrameIdRef.current) {
          recovery.reportSourceUpdate(activeFrameIdRef.current, 'index');
        }
      });
    };
    return subscribeEvents(
      (e) => {
        if (e.type === 'review-changed' || e.type === 'review_updated') {
          refreshReviews();
          const id = viewRef.current.review;
          if (id && e.ids.includes(id)) refreshCurrent(id);
        } else if (e.type === 'canvas-changed') {
          refreshCanvasSources();
        } else if (e.type === 'canvas-navigate') {
          const target = canvasNavigateSchema.safeParse(e.target);
          const id = `${e.seq}@${e.at}`;
          if (!target.success || sessionStorage.getItem('sbr-nav-seen') === id) return;
          sessionStorage.setItem('sbr-nav-seen', id);
          // The legacy CSP cannot be widened by an event. A Canvas gets
          // its own response policy, never an in-place v2 admission.
          location.assign(canvasUrl(location.origin, target.data));
        } else if (e.type === 'snapshot-ready') {
          if (viewRef.current.review === e.review) {
            const k = `${e.storyId}|${e.device}|${e.scheme}`;
            setSnapshotVersion((v) => ({ ...v, [k]: (v[k] ?? 0) + 1 }));
          }
        } else if (e.type === 'navigate') {
          // An agent ran `construct open`: switch this Host to it
          // (once per navigate, even when replayed after a reconnect).
          const key = 'sbr-nav-seen';
          const seen = sessionStorage.getItem(key);
          const id = `${e.seq}@${e.at}`;
          if (seen === id) return;
          sessionStorage.setItem(key, id);
          const t = e.target;
          setView((v) => ({
            ...v,
            review: t.review,
            board: t.board ?? (t.review === v.review ? v.board : null),
            story: t.story ?? (t.board ? null : t.review === v.review ? v.story : null),
            device: t.device ?? v.device,
            orientation: t.o ? (t.o === 'l' ? 'landscape' : 'portrait') : v.orientation,
            shell: t.shell ?? v.shell,
          }));
          notify(`Opened by agent: ${t.review}`);
          window.focus();
        }
      },
      () => {
        // (Re)connected: resync anything an outage may have hidden.
        const id = viewRef.current.review;
        refreshReviews();
        refreshCanvasSources();
        if (!id || rvRef.current?.id !== id) return;
        refreshCurrent(id);
      },
    );
  }, [refreshReviews, refreshCanvasSources, loadReview, notify, recovery]);

  // ---- Bridge -------------------------------------------------------------
  const sendKeyboard = useCallback(
    (animating: boolean) => {
      bridge.send({
        type: 'keyboard',
        height: kbVisible ? kbHeight : 0,
        accessory: kbVisible && kbAccessoryOn ? 44 : 0,
        animating,
      });
    },
    [bridge, kbVisible, kbHeight, kbAccessoryOn],
  );

  const activeIdentity = useRef<BarIdentity | null>(null);
  activeIdentity.current =
    rv?.storybook && storyId && frameUrl
      ? {
          origin: new URL(rv.storybook).origin,
          buildId: rv.buildId,
          storyId,
        }
      : null;
  const modelSend = useRef<(kind: 'args' | 'settings', key: string, value: Json) => void>(() => undefined);
  const [barModel] = useState(
    () =>
      new StoryBarModel(
        () => ({ identity: bridge.isReady ? activeIdentity.current : null, generation: bridge.currentGeneration }),
        (group, key, value) => modelSend.current(group, key, value),
        (action) => bridge.send({ type: 'runtime-action', action }),
      ),
  );

  handlerRef.current = (m, gen) => {
    if (gen !== bridge.currentGeneration) return;
    // Any message over the MessageChannel proves the bridge is present (even if a story errored before `ready`).
    if (missingTimer.current) {
      clearTimeout(missingTimer.current);
      missingTimer.current = null;
    }
    setBridgeMissing(false);
    const argsKey = JSON.stringify([rv?.id, storyId]);
    const settingsKey = JSON.stringify([rv?.id, 'settings']);
    const remember = (group: 'args' | 'settings', key: string, values: Record<string, Json>) => {
      if (!barModel.enabled || !written.current[group].size) return;
      const approved = Object.entries(values).filter(([name]) => written.current[group].has(name));
      desired.current.set(key, { ...desired.current.get(key), ...Object.fromEntries(approved) });
    };
    switch (m.type) {
      case 'ready': {
        bridgeWait.current?.end();
        if (activeFrameIdRef.current) recovery.reportSuccess(activeFrameIdRef.current);
        if (bridge.currentOrigin)
          barModel.ready({ origin: bridge.currentOrigin, buildId: m.buildId, storyId: m.storyId }, gen);
        setReady(true);
        setLeader(m.leader);
        {
          const hasTouch = (m.features ?? []).includes('touch');
          setTouchSupported(device.kind === 'desktop' ? null : hasTouch);
          if (hasTouch) bridge.send({ type: 'touch', enabled: touch.enabled, show: touch.show });
        }
        if (rv && m.buildId && rv.buildId && m.buildId !== rv.buildId) void loadReview(rv.id);
        sendKeyboard(false);
        break;
      }
      case 'story':
        if (activeFrameIdRef.current) recovery.reportSuccess(activeFrameIdRef.current);
        barModel.story(m.argTypes, m.appliedArgs);
        remember('args', argsKey, m.appliedArgs);
        setStoryInfo({ review: m.review, argTypes: m.argTypes, appliedArgs: m.appliedArgs });
        break;
      case 'runtime':
        remember('settings', settingsKey, m.appliedSettings);
        barModel.settings(m.schema, m.appliedSettings);
        setRuntime({ schema: m.schema, applied: m.appliedSettings });
        break;
      case 'focus':
        setEditableFocus(m.editable);
        break;
      case 'scheme':
        setScheme(m.scheme);
        break;
      case 'keyboard-applied':
        setAppliedOverlap(m.overlap);
        break;
      case 'error':
        if (m.kind === 'runtime') barModel.settingsFailed();
        recovery.reportError({
          frameId: activeFrameIdRef.current ?? 'active',
          storyTitle: storyLabelRef.current,
          kind: m.kind,
          message: m.message,
        });
        break;
      case 'haptic':
        buzz(stageRef.current, m.ms);
        break;
      case 'leader':
      case 'pick-result':
        // Shortcuts and comments were removed; these messages are ignored.
        break;
    }
    if (barModel.enabled && !replayed.current) {
      replayed.current = true;
      for (const [name, value] of Object.entries(desired.current.get(settingsKey) ?? {}))
        if (value !== barModel.read(`settings.${name}`)) barModel.legacy('settings', name, value);
      for (const [name, value] of Object.entries(desired.current.get(argsKey) ?? {}))
        if (value !== barModel.read(`args.${name}`)) barModel.legacy('args', name, value);
    }
  };

  const onFrameLoad = useCallback(() => {
    barModel.reset();
    replayed.current = false;
    written.current.args.clear();
    written.current.settings.clear();
    setStoryAnchor(null);
    setReady(false);
    setTouchSupported(null);
    setStoryInfo(null);
    setRuntime({ schema: null, applied: {} });
    setEditableFocus(false);
    setAppliedOverlap(0);
    if (!rv || !frameUrl) return;
    if (!reviewMode) {
      setBridgeMissing(true);
      return;
    }
    bridge.connect(new URL(rv.storybook!).origin);
    bridgeWait.current = telemetry.begin('bridge_ready', { kind: device.kind, mode: view.mode });
    if (missingTimer.current) clearTimeout(missingTimer.current);
    missingTimer.current = setTimeout(() => {
      setBridgeMissing(true);
      bridgeWait.current?.end({}, 'timeout');
      telemetry.record('warning', 'host.bridge_missing', {
        kind: device.kind,
        mode: view.mode,
        addon: rv.addonVersion ?? '',
      });
    }, 8000);
  }, [barModel, bridge, rv, frameUrl, reviewMode, device.kind, view.mode]);

  useEffect(() => () => bridge.disconnect(), [bridge]);

  // A new frame URL or reload invalidates the old channel immediately, before
  // the new document's load event.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the frame identity only.
  useEffect(() => {
    bridge.disconnect();
    barModel.reset();
    replayed.current = false;
    written.current.args.clear();
    written.current.settings.clear();
    setStoryAnchor(null);
    setReady(false);
  }, [bridge, frameKey]);

  useEffect(() => {
    if (ready) sendKeyboard(true);
  }, [ready, sendKeyboard]);

  useEffect(() => {
    if (ready && touchSupported) bridge.send({ type: 'touch', enabled: touch.enabled, show: touch.show });
  }, [bridge, ready, touchSupported, touch.enabled, touch.show]);

  const touchPlatform = device.platform === 'android' ? 'android' : 'ios';

  // ---- Actions ------------------------------------------------------------
  const reload = useCallback(() => {
    if (activeFrameIdRef.current) recovery.reportManualReload(activeFrameIdRef.current);
    setFrameNonce((n) => n + 1);
  }, [recovery]);

  const onWidgetSet = (item: WidgetItem, value: Json) => {
    if (item.kind === 'setting' || item.kind === 'arg')
      barModel.legacy(item.kind === 'setting' ? 'settings' : 'args', item.key, value);
  };
  const onWidgetAction = (item: WidgetItem) => barModel.action(item.key);

  const items = useMemo(
    () => widgetItems(runtime.schema, runtime.applied, storyInfo?.argTypes ?? {}, storyInfo?.appliedArgs ?? {}),
    [runtime, storyInfo],
  );

  modelSend.current = (group, key, value) => {
    written.current[group].add(key);
    bridge.send(
      group === 'settings'
        ? { type: 'runtime-settings', patch: { [key]: value } }
        : { type: 'args', patch: { [key]: value } },
    );
  };
  const barInfo = board?.stories.find((s) => s.id === storyId)?.bar;
  const barReview = rv?.id;
  const barBuild = rv?.buildId;
  const barKey = JSON.stringify([rv?.storybook, barReview, barBuild, storyId]);
  const [declared, setDeclared] = useState<{ key: string; bar: Bar } | null>(null);
  useEffect(() => {
    if (barInfo?.state !== 'ok' || !barReview || !barBuild || !storyId) return;
    const controller = new AbortController();
    void api
      .bar(barReview, barBuild, storyId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted || result.state !== 'ok') return;
        const parsed = validateBar(result.bar, storyId);
        if (parsed.state === 'ok') setDeclared({ key: barKey, bar: parsed.bar });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [barKey, barInfo?.state, barReview, barBuild, storyId]);
  const fallbackBar = useMemo(() => defaultBar(runtime.schema), [runtime.schema]);
  const authored = declared?.key === barKey && barInfo?.state === 'ok' ? declared.bar : null;
  const activeBar = authored ?? fallbackBar;
  const hasBar = !!frameUrl && reviewMode && !bridgeMissing && barInfo?.state !== 'false';
  const hasInlineStoryBar =
    hasBar &&
    activeBar
      .slice(1)
      .some((item) => !('pin' in item && item.pin === 'menu') && !(item.type === 'Action' && item.tone === 'danger'));
  useEffect(() => {
    if (!hasBar) setStoryAnchor(null);
  }, [hasBar]);
  useEffect(() => {
    if (!hasInlineStoryBar) setStoryBarWidth(0);
  }, [hasInlineStoryBar]);
  const showStory = (inline: boolean, dock = false) =>
    hasBar && (
      <StoryBar
        key={`${frameKey}:${bridge.currentGeneration}`}
        bar={activeBar}
        model={barModel}
        anchor={storyAnchor}
        setAnchor={setStoryAnchor}
        inline={inline}
        dock={dock}
        onNaturalWidth={dock ? setStoryBarWidth : undefined}
        onPopupChange={setStoryPopupOpen}
        phone={prof.compact}
        warnings={barInfo?.warnings}
        legacy={
          authored ? undefined : (
            <LegacyEditor
              items={items}
              enabled={ready && barModel.enabled}
              actionsPending={barModel.settingPending}
              onSet={onWidgetSet}
              onAction={onWidgetAction}
            />
          )
        }
      />
    );
  const storyDockButton = hasBar && (
    <DockButton label="Story" active={!!storyAnchor} onClick={(event) => setStoryAnchor(event.currentTarget)}>
      <Box
        component="span"
        ref={(el: HTMLElement | null) => {
          dockStory.current = el?.closest('button') ?? null;
        }}
      >
        Story
      </Box>
    </DockButton>
  );

  const copy = useCallback(
    async (text: string, what: string) => {
      try {
        await navigator.clipboard.writeText(text);
        notify(`Copied ${what}`, 'success');
      } catch {
        notify('Clipboard unavailable', 'error');
      }
    },
    [notify],
  );

  // ---- Canvas -------------------------------------------------------------
  const [selectedOn, setSelectedOn] = useState(true);
  const canvasSel: CanvasCellRef | null =
    selectedOn && board && storyId ? { boardKey: board.key, storyId, device: view.device } : null;
  const [zoom, setZoom] = useState(1);
  // Phones start with the boards sheet closed; it covers the canvas there.
  const boardsKey = prof.compact ? 'sbr-boards-open-compact' : 'sbr-boards-open';
  const [boardsOpen, setBoardsOpen] = useState(
    () => localStorage.getItem(boardsKey) === '1' || (!prof.compact && localStorage.getItem(boardsKey) !== '0'),
  );
  useEffect(() => localStorage.setItem(boardsKey, boardsOpen ? '1' : '0'), [boardsOpen, boardsKey]);
  const panelInset = boardsOpen && !prof.compact ? 300 : 0;
  const openNewTab = useCallback(
    (c: CanvasCellRef) => {
      const kind = resolveDevice(c.device, devices)?.kind;
      const url = serializeView({
        ...view,
        mode: 'page',
        board: c.boardKey,
        story: c.storyId,
        device: c.device,
        orientation: 'portrait',
        shell: canvasShell(kind),
      });
      window.open(`/${url}`, '_blank', 'noopener');
    },
    [view, devices],
  );
  const order = useMemo(() => (rv ? navigationOrder(rv, devices) : []), [rv, devices]);
  const selectCell = useCallback(
    (c: CanvasCellRef, reveal = false) => {
      setSelectedOn(true);
      const kind = resolveDevice(c.device, devices)?.kind;
      patchView({
        board: c.boardKey,
        story: c.storyId,
        device: c.device,
        orientation: 'portrait',
        shell: canvasShell(kind),
      });
      if (reveal) canvasRef.current?.reveal(c);
    },
    [patchView, devices],
  );
  const openCell = useCallback(
    (c: CanvasCellRef) => {
      const kind = resolveDevice(c.device, devices)?.kind;
      patchView({
        mode: profileCompact.current ? 'page' : 'focus',
        board: c.boardKey,
        story: c.storyId,
        device: c.device,
        orientation: 'portrait',
        shell: canvasShell(kind),
      });
    },
    [patchView, devices],
  );
  /** Switch variant; move to the variant's own device when the current one is not among them. */
  const selectVariant = (sid: string) => {
    const st = board?.stories.find((x) => x.id === sid);
    const ids = board && st ? storyDevices(board, st, devices) : [];
    if (!ids.length || ids.includes(view.device)) {
      patchView({ story: sid });
      return;
    }
    const next = ids[0]!;
    patchView({
      story: sid,
      device: next,
      orientation: 'portrait',
      shell: canvasShell(resolveDevice(next, devices)?.kind),
    });
  };
  const backToCanvas = () => {
    patchView({ mode: 'canvas' });
    const sel = canvasSel;
    if (sel) setTimeout(() => canvasRef.current?.reveal(sel), 50);
  };
  // ---- Keyboard -----------------------------------------------------------
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyHandler.current = (e: KeyboardEvent) => {
    // No shortcuts beyond Esc, which leaves full screen.
    if (picker || isTypingTarget(e.target) || e.key !== 'Escape' || view.mode !== 'focus') return;
    backToCanvas();
    e.preventDefault();
  };
  useEffect(() => {
    const fn = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, []);

  // Closing a picker returns keyboard focus to the Host, not the document body.
  useEffect(() => {
    if (picker === null) rootRef.current?.focus();
  }, [picker]);

  // ---- Picker items -------------------------------------------------------
  const reviewItems = useMemo(
    () => [
      ...reviews.map((r) => ({
        id: r.id,
        label: r.title,
        detail: `${r.state === 'ok' ? '' : `${STATE_LABEL[r.state]} · `}${r.boardCount} boards${r.bridge || r.state !== 'ok' ? '' : ' · no bridge'} · ${r.path}`,
        group: r.state === 'ok' ? 'Reviews' : 'Needs attention',
        badge: (
          <Box sx={{ display: 'flex', gap: 0.5 }}>
            {r.state !== 'ok' && (
              <Chip
                size="small"
                color={r.state === 'missing' ? 'default' : 'error'}
                label={STATE_LABEL[r.state]}
                sx={{ height: 18 }}
              />
            )}
          </Box>
        ),
      })),
      ...canvasSources.map((c) => ({
        id: c.id,
        label: c.title,
        detail: `${c.status} · ${c.memberCount} frames · ${c.path}`,
        group: 'Canvases',
      })),
    ],
    [reviews, canvasSources],
  );
  const deviceItems = useMemo(
    () => [
      ...devices.map((d) => ({
        id: d.id,
        label: d.name,
        detail: `${d.width}×${d.height} · ${d.kind}`,
        group: d.kind === 'desktop' ? 'Desktop' : d.kind === 'tablet' ? 'Tablet' : 'Phone',
      })),
      { id: '__custom', label: 'Custom size…', detail: 'custom:<w>x<h>:<phone|tablet|desktop>', group: 'Custom' },
    ],
    [devices],
  );

  const stateActions = rv
    ? {
        review: rv,
        onCopyPrompt: () => void copy(agentPrompt(rv), 'note for the agent'),
        onHide: () =>
          void api.setHidden(rv.id, true).then(() => {
            patchView({ review: null, board: null, story: null });
            refreshReviews();
          }),
      }
    : null;
  const stateBanner =
    stateActions && rv && rv.state !== 'ok' && rv.boards.length > 0 ? <ReviewStateBanner {...stateActions} /> : null;
  const banner =
    stateBanner ??
    (rv && rv.state === 'ok' && (!rv.bridge || bridgeMissing) ? (
      <Alert severity="warning" sx={{ position: 'absolute', top: 12, left: 12, right: 12, zIndex: 10, py: 0 }}>
        {rv.bridge
          ? 'The story did not answer the review handshake; showing it in plain mode (no shims or controls).'
          : 'This Storybook has no review bridge (plain mode: no shims or controls). Rebuild it with the current addon.'}
      </Alert>
    ) : null);

  const [customOpen, setCustomOpen] = useState(false);
  const [pageLoadedKey, setPageLoadedKey] = useState<string | null>(null);
  const [variantAnchor, setVariantAnchor] = useState<HTMLElement | null>(null);

  // While Host UI owns the keyboard the frame is inert, and focus that is
  // still inside it is pulled back so the app cannot keep receiving keys.
  const frameInert = picker !== null || customOpen || !!storyAnchor || storyPopupOpen;
  useEffect(() => {
    if (!frameInert) return;
    // Chrome lets a child document re-focus an inert frame (apps that keep a
    // mobile editor focused do this on blur), so pull focus back each time.
    const refocusHost = () => {
      if (document.activeElement !== iframeRef.current) return;
      const target =
        document.querySelector<HTMLElement>(
          '[role="dialog"] input:focus-within, [role="dialog"] [tabindex="0"], [role="dialog"] input',
        ) ?? rootRef.current;
      target?.focus();
    };
    refocusHost();
    const onBlur = () => setTimeout(refocusHost, 0);
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [frameInert]);
  const [custom, setCustom] = useState('custom:1024x768:tablet');

  const inCanvas = view.mode === 'canvas';
  const inPage = view.mode === 'page';
  const variantName = board && variantIndex >= 0 ? board.stories[variantIndex]!.name : null;

  return (
    <Box
      ref={rootRef}
      tabIndex={-1}
      data-bridge={ready ? 'ready' : bridgeMissing ? 'plain' : 'connecting'}
      sx={{
        position: 'fixed',
        inset: 0,
        outline: 'none',
        bgcolor: tokens.canvas,
        color: tokens.text,
        overflow: 'hidden',
      }}
    >
      {stateActions && rv && rv.state !== 'ok' && rv.state !== 'loading' && rv.boards.length === 0 ? (
        <Box sx={{ position: 'absolute', inset: 0, display: 'flex' }}>
          <ReviewStatePanel {...stateActions} />
        </Box>
      ) : inCanvas && rv ? (
        <>
          <Canvas
            key={rv.id}
            ref={canvasRef}
            review={rv}
            devices={devices}
            selected={canvasSel}
            snapshotVersion={snapshotVersion}
            insetLeft={panelInset}
            maxLive={prof.maxLive}
            touch={prof.touch}
            onSelect={(c) => (c ? selectCell(c) : setSelectedOn(false))}
            onFullscreen={openCell}
            onNewTab={openNewTab}
            onZoom={setZoom}
          />
          {stateBanner && (
            <Box
              sx={{
                position: 'absolute',
                top: 'calc(64px + var(--sat))',
                left: panelInset ? `calc(${panelInset}px + var(--sal))` : 'calc(16px + var(--sal))',
                right: 'calc(16px + var(--sar))',
                zIndex: 8,
              }}
            >
              {stateBanner}
            </Box>
          )}
        </>
      ) : inPage && (device.kind === 'desktop' || fullBleed) ? (
        // Standalone page: the app fills the tab (inside the Host's safe area,
        // except a phone story on an installed Host); the dock floats above.
        <Box
          sx={{
            position: 'absolute',
            inset: pwaHost ? 0 : 'var(--sat) var(--sar) var(--sab) var(--sal)',
          }}
        >
          {banner}
          {frameUrl && (
            <iframe
              key={frameKey}
              ref={iframeRef}
              title="Story"
              src={frameUrl}
              sandbox={SANDBOX}
              inert={frameInert}
              allow="clipboard-read; clipboard-write"
              onLoad={() => {
                setPageLoadedKey(frameKey);
                onFrameLoad();
              }}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }}
            />
          )}
          {frameUrl && <FrameSkeleton fade={pageLoadedKey === frameKey} />}
        </Box>
      ) : !inCanvas ? (
        // The stage starts below the floating top bar so pills never cover the app.
        <Backdrop glow={ambient}>
          <Box
            ref={stageRef}
            sx={{
              position: 'absolute',
              top: inPage ? 0 : 'calc(64px + var(--sat))',
              left: 0,
              right: 0,
              bottom: 0,
              display: 'flex',
            }}
          >
            <DeviceStage
              frameUrl={frameUrl}
              frameKey={frameKey}
              device={device}
              geometry={geometry}
              landscape={view.orientation === 'landscape'}
              shell={view.shell}
              scale={scale}
              keyboard={{
                visible: kbVisible,
                layout,
                height: kbHeight,
                accessory: kbAccessoryOn,
                applied: kbVisible ? appliedOverlap : 0,
              }}
              dark={scheme === 'dark'}
              iframeRef={iframeRef}
              onFrameLoad={onFrameLoad}
              banner={banner}
              inert={frameInert}
              glow={glowColor(ambient, 0.38)}
              caption={
                <>
                  <DeviceIcon kind={device.kind} />
                  {variantName ?? device.name}
                </>
              }
            />
          </Box>
        </Backdrop>
      ) : null}

      {!inPage && (
        <Box
          sx={{
            position: 'absolute',
            top: 'calc(16px + var(--sat))',
            left: 'calc(16px + var(--sal))',
            right: 'calc(16px + var(--sar))',
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            zIndex: 10,
            pointerEvents: 'none',
            '& > *': { pointerEvents: 'auto' },
          }}
        >
          {/* Top left: boards toggle / back, review title */}
          <Box
            sx={{
              display: 'flex',
              minWidth: 0,
              gap: 1,
              alignItems: 'center',
              zIndex: 10,
            }}
          >
            {inCanvas ? (
              <Pill
                title={boardsOpen ? 'Hide boards' : 'Show boards'}
                onClick={() => setBoardsOpen((o) => !o)}
                sx={{ px: 1 }}
              >
                <MenuIcon sx={{ fontSize: 18 }} />
              </Pill>
            ) : (
              <Pill title="Back to the canvas (Esc)" onClick={backToCanvas} sx={{ px: 1 }}>
                <ArrowBackIcon sx={{ fontSize: 18 }} />
              </Pill>
            )}
            <Pill onClick={(e) => setPicker('rv', e.currentTarget)} title="Switch review">
              <Typography
                noWrap
                sx={{ fontSize: 13.5, fontWeight: 600, maxWidth: prof.compact ? '52vw' : 'min(26vw, 360px)' }}
              >
                {rv?.title ?? 'Choose a review'}
              </Typography>
              {rv && rv.state !== 'ok' && (
                <Box sx={{ fontSize: 11, px: 0.75, borderRadius: 8, bgcolor: tokens.warn, color: '#000' }}>
                  {STATE_LABEL[rv.state]}
                </Box>
              )}
            </Pill>
            {!inCanvas && board && variantName && (
              <Pill title="Variant" onClick={(e) => setVariantAnchor(e.currentTarget)}>
                <Typography noWrap sx={{ fontSize: 13, maxWidth: 'min(16vw, 320px)' }}>
                  {variantName}
                </Typography>
                {board.stories.length > 1 && <ExpandMoreIcon sx={{ fontSize: 18, color: tokens.textSecondary }} />}
              </Pill>
            )}
          </Box>

          {showStory(true)}
          {/* Top right: full-screen controls, appearance */}
          <Box
            sx={{
              display: 'flex',
              flexShrink: 0,
              ml: 'auto',
              gap: 1,
              alignItems: 'center',
              zIndex: 10,
            }}
          >
            {!inCanvas && (
              <>
                <Pill title="Device" onClick={(e) => setPicker('device', e.currentTarget)}>
                  {device.name}
                  {view.orientation === 'landscape' ? ' · landscape' : ''}
                </Pill>
                {device.kind !== 'desktop' && (
                  <>
                    <Pill
                      title="Rotate"
                      onClick={() =>
                        patchView({ orientation: view.orientation === 'portrait' ? 'landscape' : 'portrait' })
                      }
                      sx={{ px: 1 }}
                    >
                      <ScreenRotationIcon sx={{ fontSize: 18 }} />
                    </Pill>
                    <Pill title="Shell" onClick={(e) => setPicker('shell', e.currentTarget)}>
                      {SHELL_LABEL[view.shell]}
                    </Pill>
                    {/* A real touch screen has its own keyboard and fingers. */}
                    {!prof.touch && (
                      <>
                        <Pill
                          title="Software keyboard"
                          active={kbVisible}
                          onClick={(e) => setPicker('keyboard', e.currentTarget)}
                          sx={{ px: 1 }}
                        >
                          <KeyboardIcon sx={{ fontSize: 18 }} />
                        </Pill>
                        <TouchControl
                          settings={touch}
                          onChange={patchTouch}
                          supported={touchSupported}
                          platform={touchPlatform}
                        />
                      </>
                    )}
                  </>
                )}
                <Pill title="Reload the story" onClick={reload} sx={{ px: 1 }}>
                  <RefreshIcon sx={{ fontSize: 18 }} />
                </Pill>
                {canvasSel && (
                  <Pill title="Open in a new tab" onClick={() => openNewTab(canvasSel)} sx={{ px: 1 }}>
                    <OpenInNewIcon sx={{ fontSize: 18 }} />
                  </Pill>
                )}
              </>
            )}
            <ThemePill />
          </Box>
        </Box>
      )}
      {inPage && (prof.compact || !hasInlineStoryBar) && showStory(false)}

      {/* Left: boards */}
      {inCanvas && boardsOpen && rv && (
        <Glass
          sx={{
            position: 'absolute',
            top: 'calc(64px + var(--sat))',
            left: 'calc(16px + var(--sal))',
            maxHeight: prof.compact ? '55%' : 'calc(100% - 80px)',
            width: prof.compact ? 'calc(100% - 32px - var(--sal) - var(--sar))' : 268,
            overflowY: 'auto',
            WebkitOverflowScrolling: 'touch',
            zIndex: 9,
          }}
        >
          <BoardsPanel
            boards={rv.boards}
            boardKey={board?.key ?? null}
            onPick={(b) => {
              const c = order.find((x) => x.boardKey === b.key);
              if (c) selectCell(c);
              canvasRef.current?.revealBoard(b.key);
              if (prof.compact) setBoardsOpen(false);
            }}
          />
        </Glass>
      )}

      {/* Bottom right: zoom */}
      {inCanvas && rv && (
        <Box
          sx={{ position: 'absolute', right: 'calc(16px + var(--sar))', bottom: 'calc(16px + var(--sab))', zIndex: 10 }}
        >
          <ZoomPill
            zoom={zoom}
            onZoomIn={() => canvasRef.current?.zoomBy(1.25)}
            onZoomOut={() => canvasRef.current?.zoomBy(0.8)}
            onActual={() => canvasRef.current?.actualSize()}
            onFit={() => canvasRef.current?.fit()}
            onSelection={canvasSel ? () => canvasRef.current?.zoomToSelection() : null}
          />
        </Box>
      )}

      {board && (
        <FloatingMenu anchor={variantAnchor} onClose={() => setVariantAnchor(null)} align="left">
          {board.stories.map((st) => (
            <MenuItem
              key={st.id}
              selected={st.id === storyId}
              onClick={() => {
                setVariantAnchor(null);
                selectVariant(st.id);
              }}
              sx={{ fontSize: 13 }}
            >
              {st.name}
            </MenuItem>
          ))}
        </FloatingMenu>
      )}

      {inPage && rv && prof.compact && (
        // Phone dock: navigation and reload up front, the rest in one menu.
        <Dock
          styleControl={false}
          autoCollapse={moreAnchor || variantAnchor || picker || storyAnchor || storyPopupOpen ? 0 : 4000}
        >
          <DockButton label="Back to the canvas" onClick={() => patchView({ mode: 'canvas' })}>
            <GridViewIcon sx={{ fontSize: 18 }} />
          </DockButton>
          {board && variantName && (
            <>
              <DockButton
                label="Previous variant"
                disabled={variantIndex <= 0}
                onClick={() => selectVariant(board.stories[variantIndex - 1]!.id)}
              >
                <ChevronLeftIcon sx={{ fontSize: 20 }} />
              </DockButton>
              <DockButton label="Variant" onClick={(e) => setVariantAnchor(e.currentTarget)}>
                <Box component="span" sx={{ maxWidth: 96, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {variantName}
                </Box>
              </DockButton>
              <DockButton
                label="Next variant"
                disabled={variantIndex >= board.stories.length - 1}
                onClick={() => selectVariant(board.stories[variantIndex + 1]!.id)}
              >
                <ChevronRightIcon sx={{ fontSize: 20 }} />
              </DockButton>
            </>
          )}
          <DockButton label="Reload the story" onClick={reload}>
            <RefreshIcon sx={{ fontSize: 18 }} />
          </DockButton>
          {!hasInlineStoryBar && storyDockButton}
          <DockButton label="More" active={Boolean(moreAnchor)} onClick={(e) => setMoreAnchor(e.currentTarget)}>
            <MoreIcon sx={{ fontSize: 20 }} />
          </DockButton>
        </Dock>
      )}
      <FloatingMenu anchor={moreAnchor} onClose={() => setMoreAnchor(null)} up>
        <MenuItem
          onClick={() => {
            setPicker('device', moreAnchor);
            setMoreAnchor(null);
          }}
          sx={{ fontSize: 14, minHeight: 44 }}
        >
          Device · {device.kind === 'desktop' ? 'Desktop' : device.name}
        </MenuItem>
        {hasBar && (
          <MenuItem
            onClick={() => {
              setMoreAnchor(null);
              setStoryAnchor(dockStory.current);
            }}
          >
            Story
          </MenuItem>
        )}
        <MenuItem
          disabled={!rv?.storybook || !storyId}
          onClick={() => {
            setMoreAnchor(null);
            if (rv?.storybook && storyId) window.open(standaloneUrl(rv.storybook, storyId), '_blank', 'noopener');
          }}
          sx={{ fontSize: 14, minHeight: 44 }}
        >
          Open the raw story
        </MenuItem>
        <MenuItem
          onClick={() => {
            setMoreAnchor(null);
            void copy(location.href, 'link');
          }}
          sx={{ fontSize: 14, minHeight: 44 }}
        >
          Copy link
        </MenuItem>
        {THEMES.map((t) => (
          <MenuItem
            key={t.id}
            selected={t.id === themeChoice}
            onClick={() => {
              setMoreAnchor(null);
              setThemeChoice(t.id);
            }}
            sx={{ fontSize: 14, minHeight: 44, gap: 1.5 }}
          >
            {t.icon}
            {t.label}
          </MenuItem>
        ))}
      </FloatingMenu>

      {inPage && rv && !prof.compact && (
        <Dock
          secondary={hasInlineStoryBar ? showStory(true, true) : undefined}
          secondaryWidth={hasInlineStoryBar ? storyBarWidth : 0}
        >
          <DockButton label="Back to the canvas" onClick={() => patchView({ mode: 'canvas' })}>
            <GridViewIcon sx={{ fontSize: 18 }} />
          </DockButton>
          <DockDivider />
          {board && variantName && (
            <>
              <DockButton
                label="Previous variant"
                disabled={variantIndex <= 0}
                onClick={() => selectVariant(board.stories[variantIndex - 1]!.id)}
              >
                <ChevronLeftIcon sx={{ fontSize: 20 }} />
              </DockButton>
              <DockButton label="Variant" onClick={(e) => setVariantAnchor(e.currentTarget)}>
                <Box component="span" sx={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {variantName}
                </Box>
              </DockButton>
              <DockButton
                label="Next variant"
                disabled={variantIndex >= board.stories.length - 1}
                onClick={() => selectVariant(board.stories[variantIndex + 1]!.id)}
              >
                <ChevronRightIcon sx={{ fontSize: 20 }} />
              </DockButton>
              <DockDivider />
            </>
          )}
          <DockButton label="Device" onClick={(e) => setPicker('device', e.currentTarget)}>
            {/* A desktop page fills the tab, so its size is the window's, not the preset's. */}
            {device.kind === 'desktop' ? 'Desktop' : device.name}
          </DockButton>
          {device.kind !== 'desktop' && (
            <>
              <DockButton
                label="Rotate"
                onClick={() => patchView({ orientation: view.orientation === 'portrait' ? 'landscape' : 'portrait' })}
              >
                <ScreenRotationIcon sx={{ fontSize: 18 }} />
              </DockButton>
              <DockButton label="Shell" onClick={(e) => setPicker('shell', e.currentTarget)}>
                {SHELL_LABEL[view.shell]}
              </DockButton>
              {!prof.touch && (
                <>
                  <DockButton
                    label="Software keyboard"
                    active={kbVisible}
                    onClick={(e) => setPicker('keyboard', e.currentTarget)}
                  >
                    <KeyboardIcon sx={{ fontSize: 18 }} />
                  </DockButton>
                  <TouchControl
                    settings={touch}
                    onChange={patchTouch}
                    supported={touchSupported}
                    platform={touchPlatform}
                    dock
                  />
                </>
              )}
            </>
          )}
          <DockDivider />
          <DockButton label="Reload the story" onClick={reload}>
            <RefreshIcon sx={{ fontSize: 18 }} />
          </DockButton>
          {!hasInlineStoryBar && storyDockButton}
          <DockButton
            label="Open the raw story"
            disabled={!rv.storybook || !storyId}
            onClick={() => window.open(standaloneUrl(rv.storybook!, storyId!), '_blank', 'noopener')}
          >
            <LaunchIcon sx={{ fontSize: 18 }} />
          </DockButton>
          <DockButton label="Copy link" onClick={() => void copy(location.href, 'link')}>
            <ContentCopyIcon sx={{ fontSize: 16 }} />
          </DockButton>
          <ThemePill dock />
        </Dock>
      )}

      <ListPicker
        open={picker === 'rv'}
        anchor={pickerAnchor}
        title="Review"
        items={reviewItems}
        selectedId={view.review}
        onClose={() => setPicker(null)}
        onChoose={(id) => {
          setPicker(null);
          if (id.startsWith('canvas:')) {
            location.assign(canvasUrl(location.origin, { canvas: id }));
            return;
          }
          if (id !== view.review) patchView({ review: id, board: null, story: null });
        }}
      />
      <ListPicker
        open={picker === 'device'}
        anchor={pickerAnchor}
        title="Device"
        items={deviceItems}
        selectedId={device.id}
        onClose={() => setPicker(null)}
        onChoose={(id) => {
          setPicker(null);
          if (id === '__custom') setCustomOpen(true);
          else {
            setKbLayout(null);
            patchView({ device: id });
          }
        }}
        footer={
          <Box>
            {KNOWN_LIMITS.map((l) => (
              <Typography key={l} sx={{ fontSize: 11, color: tokens.textMuted }}>
                · {l}
              </Typography>
            ))}
          </Box>
        }
      />
      <ListPicker
        open={picker === 'shell'}
        anchor={pickerAnchor}
        title="Shell"
        items={(['browser', 'pwa', 'native'] as Shell[]).map((s) => ({ id: s, label: SHELL_LABEL[s], detail: s }))}
        selectedId={view.shell}
        onClose={() => setPicker(null)}
        onChoose={(id) => {
          setPicker(null);
          patchView({ shell: id as Shell });
        }}
      />
      <Dialog open={customOpen} onClose={() => setCustomOpen(false)}>
        <Box sx={{ p: 2, display: 'flex', gap: 1, alignItems: 'center' }}>
          <TextField
            size="small"
            autoFocus
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && resolveDevice(custom, [])) {
                setCustomOpen(false);
                patchView({ device: custom });
              }
            }}
            helperText="custom:<w>x<h>:<phone|tablet|desktop>"
          />
        </Box>
      </Dialog>
      <Popover
        open={picker === 'keyboard'}
        onClose={() => setPicker(null)}
        disableRestoreFocus
        {...dropdownPlacement(pickerAnchor)}
        slotProps={{
          paper: {
            sx: {
              ...dropdownPaperSx,
              ...(dropdownPlacement(pickerAnchor).slotProps as { paper?: { sx?: object } } | undefined)?.paper?.sx,
            },
          },
        }}
      >
        <Box sx={{ p: 2, width: 'min(360px, calc(100vw - 24px))', display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Typography variant="subtitle2">Keyboard</Typography>
          <Select size="small" value={view.kb} onChange={(e) => patchView({ kb: e.target.value as ViewState['kb'] })}>
            <MenuItem value="auto">Auto (on editable focus)</MenuItem>
            <MenuItem value="pinned">Pinned open</MenuItem>
            <MenuItem value="off">Off</MenuItem>
          </Select>
          <Select size="small" value={layout} onChange={(e) => setKbLayout(e.target.value as KeyboardLayout)}>
            {LAYOUTS.map((l) => (
              <MenuItem key={l.id} value={l.id}>
                {l.label}
              </MenuItem>
            ))}
          </Select>
          <TextField
            size="small"
            type="number"
            label="Height override (px, empty = device default)"
            value={kbOverride ?? ''}
            onChange={(e) => setKbOverride(e.target.value ? Math.max(0, Math.min(1000, Number(e.target.value))) : null)}
          />
          <FormControlLabel
            control={<Switch checked={kbAccessory} onChange={(_, v) => setKbAccessory(v)} />}
            label="Accessory bar (44px)"
          />
          <Typography sx={{ fontSize: 11, color: tokens.textMuted }}>
            Requested {kbHeight}px; applied overlap {appliedOverlap}px (
            {view.shell === 'native' ? 'native shells resize the web view' : 'capped by the project detection ratio'}).
          </Typography>
        </Box>
      </Popover>
      <FrameErrorToast
        toast={activeErrorToast}
        onRetry={reload}
        onDismiss={() => activeFrameId && recovery.dismissToast(activeFrameId)}
      />
      <Snackbar
        open={toast !== null}
        autoHideDuration={toast?.severity === 'error' ? 6000 : 2500}
        onClose={() => setToast(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        {toast ? (
          <Alert severity={toast.severity} variant="filled" onClose={() => setToast(null)}>
            {toast.msg}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
