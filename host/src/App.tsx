import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import KeyboardIcon from '@mui/icons-material/KeyboardOutlined';
import MenuIcon from '@mui/icons-material/Menu';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import ScreenRotationIcon from '@mui/icons-material/ScreenRotationOutlined';
import TuneIcon from '@mui/icons-material/Tune';
import {
  Alert,
  Box,
  Chip,
  Dialog,
  FormControlLabel,
  MenuItem,
  Select,
  Snackbar,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canvasShell } from '../../shared/canvas';
import type { Json, RuntimeSchema, StoryToHost } from '../../shared/protocol';
import type {
  Board,
  FeedbackComment,
  FeedbackView,
  KeyboardLayout,
  ManifestDevice,
  ReviewDetail,
  ReviewSummary,
  Shell,
} from '../../shared/types';
import { api, subscribeEvents } from './api';
import { browserEnv, HostBridge } from './bridge';
import { Canvas, type CanvasCellRef, type CanvasHandle, navigationOrder } from './Canvas';
import { Glass, Pill, ThemePill, ZoomPill } from './Chrome';
import { DeviceStage, type ScaleMode } from './DeviceStage';
import { FALLBACK_DEVICES, geometryFor, KNOWN_LIMITS, resolveDevice } from './devices';
import { defaultLayout, LAYOUTS, requestedHeight } from './keyboard';
import { ListPicker } from './ListPicker';
import { PageView } from './PageView';
import { BoardsPanel, type CommentDraft, CommentsPanel, loadDraft, saveDraft } from './Panels';
import { agentPrompt, ReviewStateBanner, ReviewStatePanel } from './ReviewState';
import { tokens } from './tokens';
import { parseView, serializeView, storyFrameUrl, type ViewState } from './viewState';
import { Widget, type WidgetHandle, type WidgetItem, widgetItems } from './Widget';

type Picker = null | 'rv' | 'device' | 'shell' | 'keyboard' | 'help';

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

function _timeAgo(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function isTypingTarget(el: EventTarget | null): boolean {
  const h = el as HTMLElement | null;
  if (!h) return false;
  return h.isContentEditable || h.tagName === 'INPUT' || h.tagName === 'TEXTAREA' || h.tagName === 'SELECT';
}

export function App() {
  const [view, setView] = useState<ViewState>(() => parseView(location.search));
  const [reviews, setReviews] = useState<ReviewSummary[]>([]);
  const [rv, setRv] = useState<ReviewDetail | null>(null);
  const [feedback, setFeedback] = useState<FeedbackView | null>(null);
  const [frameNonce, setFrameNonce] = useState(0);
  const [picker, setPicker] = useState<Picker>(null);
  const [scale, _setScale] = useState<ScaleMode>('fit');
  const [widgetVisible, setWidgetVisible] = useState(false);
  const [toast, setToast] = useState<{ msg: string; severity: 'info' | 'error' | 'success' } | null>(null);

  // Bridge-reported state (only applied values are shown).
  const [ready, setReady] = useState(false);
  const [bridgeMissing, setBridgeMissing] = useState(false);
  const [readyBuildId, setReadyBuildId] = useState<string | null>(null);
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

  // Replayed state: settings per publication, args per story.
  const desiredSettings = useRef<Record<string, Record<string, Json>>>({});
  const desiredArgs = useRef<Record<string, Record<string, Json>>>({});

  // Comments.
  const [draft, setDraft] = useState<CommentDraft | null>(() => loadDraft());
  const [composerOpen, setComposerOpen] = useState(() => loadDraft() !== null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const canvasRef = useRef<CanvasHandle>(null);
  const [snapshotVersion, setSnapshotVersion] = useState<Record<string, number>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<WidgetHandle>(null);
  const missingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handlerRef = useRef<(m: StoryToHost, gen: number) => void>(() => undefined);
  const bridgeRef = useRef<HostBridge | null>(null);
  if (!bridgeRef.current) {
    bridgeRef.current = new HostBridge(
      browserEnv(() => iframeRef.current),
      (m, gen) => handlerRef.current(m, gen),
    );
  }
  const bridge = bridgeRef.current;

  useEffect(() => saveDraft(draft), [draft]);
  useEffect(() => {
    history.replaceState(null, '', serializeView(view));
  }, [view]);

  const devices: ManifestDevice[] = rv?.devices.length ? rv.devices : FALLBACK_DEVICES;
  const device = resolveDevice(view.device, devices) ?? devices.find((d) => d.kind === 'desktop') ?? devices[0]!;
  const geometry = geometryFor(device, view.orientation, view.shell);
  const board: Board | null = rv?.boards.find((b) => b.key === view.board) ?? null;
  const storyId = board?.stories.some((s) => s.id === view.story) ? view.story : (board?.stories[0]?.id ?? null);
  const variantIndex = board && storyId ? board.stories.findIndex((s) => s.id === storyId) : -1;
  const reviewMode = Boolean(rv?.bridge);
  const frameUrl =
    view.mode === 'focus' && rv?.storybook && storyId ? storyFrameUrl(rv.storybook, storyId, view, reviewMode) : null;
  const frameKey = `${frameUrl ?? ''}#${frameNonce}`;

  const layout = kbLayout ?? defaultLayout(device);
  const kbVisible =
    device.kind !== 'desktop' && layout !== 'none' && (view.kb === 'pinned' || (view.kb === 'auto' && editableFocus));
  const kbHeight = requestedHeight(layout, geometry.keyboardHeight, kbOverride);
  const kbAccessoryOn = kbAccessory && layout !== 'hardware' && layout !== 'ipad-floating';

  const patchView = useCallback((p: Partial<ViewState>) => setView((v) => ({ ...v, ...p })), []);
  const notify = useCallback(
    (msg: string, severity: 'info' | 'error' | 'success' = 'info') => setToast({ msg, severity }),
    [],
  );

  // ---- Data loading -------------------------------------------------------
  const refreshReviews = useCallback(() => {
    api.reviews().then(setReviews, (e: Error) => notify(`Reviews: ${e.message}`, 'error'));
  }, [notify]);

  const loadReview = useCallback(
    async (id: string) => {
      try {
        const detail = await api.review(id);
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

  const loadFeedback = useCallback((label: string) => {
    api.feedback(label).then(setFeedback, () => setFeedback(null));
  }, []);

  useEffect(refreshReviews, [refreshReviews]);

  useEffect(() => {
    if (!view.review) {
      setRv(null);
      setFeedback(null);
      setPicker('rv');
      return;
    }
    void loadReview(view.review);
    loadFeedback(view.review);
  }, [view.review, loadReview, loadFeedback]);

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

  // Server events: publication-changed reloads in place; feedback-changed refetches.
  const viewRef = useRef(view);
  viewRef.current = view;
  const rvRef = useRef(rv);
  rvRef.current = rv;
  useEffect(() => {
    // Reload the frame only when the rendered bytes changed (new build or URL).
    const refreshCurrent = (id: string) => {
      const before = rvRef.current;
      void loadReview(id).then((d) => {
        if (!d || !before) return;
        if (d.buildId !== before.buildId || d.storybook !== before.storybook) {
          setFrameNonce((n) => n + 1);
          notify('Storybook updated — reloaded in place');
        }
      });
    };
    return subscribeEvents(
      (e) => {
        if (e.type === 'review-changed') {
          refreshReviews();
          const id = viewRef.current.review;
          if (id && e.ids.includes(id)) refreshCurrent(id);
        } else if (e.type === 'feedback-changed') {
          if (rvRef.current?.id === e.review) loadFeedback(e.review);
          refreshReviews();
        } else if (e.type === 'snapshot-ready') {
          if (viewRef.current.review === e.review) {
            const k = `${e.storyId}|${e.device}`;
            setSnapshotVersion((v) => ({ ...v, [k]: (v[k] ?? 0) + 1 }));
          }
        } else if (e.type === 'navigate') {
          // An agent ran `storybook-review open`: switch this Host to it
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
        if (!id || rvRef.current?.id !== id) return;
        loadFeedback(id);
        refreshCurrent(id);
      },
    );
  }, [refreshReviews, loadReview, loadFeedback, notify]);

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

  handlerRef.current = (m, gen) => {
    if (gen !== bridge.currentGeneration) return;
    switch (m.type) {
      case 'ready': {
        if (missingTimer.current) clearTimeout(missingTimer.current);
        setReady(true);
        setBridgeMissing(false);
        setReadyBuildId(m.buildId);
        setLeader(m.leader);
        if (rv && m.buildId && rv.buildId && m.buildId !== rv.buildId) void loadReview(rv.id);
        // Replay settings (per publication) and args (per story).
        const settings = rv ? desiredSettings.current[rv.id] : undefined;
        if (settings && Object.keys(settings).length) bridge.send({ type: 'runtime-settings', patch: settings });
        const args = storyId ? desiredArgs.current[storyId] : undefined;
        if (args && Object.keys(args).length) bridge.send({ type: 'args', patch: args });
        sendKeyboard(false);
        break;
      }
      case 'story':
        setStoryInfo({ review: m.review, argTypes: m.argTypes, appliedArgs: m.appliedArgs });
        break;
      case 'runtime':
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
        notify(`Story ${m.kind}: ${m.message}`, 'error');
        break;
      case 'pick-result':
        setDraft((d) => {
          if (!d || d.pickId !== m.pickId) return d; // stale pick: discard
          return {
            ...d,
            pickId: null,
            target: { selector: m.selector, component: m.component, text: m.text, rect: m.rect },
          };
        });
        setComposerOpen(true);
        break;
      case 'leader':
        // Shortcuts were removed; the leader chord is ignored.
        break;
    }
  };

  const onFrameLoad = useCallback(() => {
    setReady(false);
    setStoryInfo(null);
    setRuntime({ schema: null, applied: {} });
    setEditableFocus(false);
    setAppliedOverlap(0);
    // A pick outstanding on the old channel can never complete.
    setDraft((d) => (d?.pickId ? { ...d, pickId: null } : d));
    if (!rv || !frameUrl) return;
    if (!reviewMode) {
      setBridgeMissing(true);
      return;
    }
    bridge.connect(new URL(rv.storybook!).origin);
    if (missingTimer.current) clearTimeout(missingTimer.current);
    missingTimer.current = setTimeout(() => setBridgeMissing(true), 8000);
  }, [bridge, rv, frameUrl, reviewMode]);

  useEffect(() => () => bridge.disconnect(), [bridge]);

  // A new frame URL or reload invalidates the old channel immediately, before
  // the new document's load event.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the frame identity only.
  useEffect(() => {
    bridge.disconnect();
    setReady(false);
  }, [bridge, frameKey]);

  useEffect(() => {
    if (ready) sendKeyboard(true);
  }, [ready, sendKeyboard]);

  // ---- Actions ------------------------------------------------------------
  const reload = useCallback(() => setFrameNonce((n) => n + 1), []);

  const setSetting = useCallback(
    (key: string, value: Json) => {
      if (!rv) return;
      desiredSettings.current[rv.id] = { ...(desiredSettings.current[rv.id] ?? {}), [key]: value };
      bridge.send({ type: 'runtime-settings', patch: { [key]: value } });
    },
    [bridge, rv],
  );

  const setArg = useCallback(
    (key: string, value: Json) => {
      if (!storyId) return;
      desiredArgs.current[storyId] = { ...(desiredArgs.current[storyId] ?? {}), [key]: value };
      bridge.send({ type: 'args', patch: { [key]: value } });
    },
    [bridge, storyId],
  );

  const onWidgetSet = (item: WidgetItem, value: Json) => {
    if (item.kind === 'setting') setSetting(item.key, value);
    else if (item.kind === 'arg') setArg(item.key, value);
  };
  const onWidgetAction = (item: WidgetItem) => {
    if (item.kind === 'action') bridge.send({ type: 'runtime-action', action: item.key });
    else if (item.kind === 'reload') reload();
  };

  const items = useMemo(
    () => widgetItems(runtime.schema, runtime.applied, storyInfo?.argTypes ?? {}, storyInfo?.appliedArgs ?? {}),
    [runtime, storyInfo],
  );

  const captureContext = useCallback(() => {
    if (!rv || !board || !storyId) return null;
    return {
      review: rv.id,
      buildId: readyBuildId ?? rv.buildId,
      boardKey: board.key,
      storyId,
      variantName: board.stories.find((s) => s.id === storyId)?.name ?? null,
      device: device.id,
      orientation: view.orientation,
      shell: view.shell,
      keyboard: { mode: view.kb, layout, height: kbHeight, open: kbVisible },
      args: storyInfo?.appliedArgs ?? {},
      settings: runtime.applied,
    };
  }, [rv, board, storyId, readyBuildId, device.id, view, layout, kbHeight, kbVisible, storyInfo, runtime.applied]);

  const startComment = useCallback(
    (pin: boolean) => {
      if (draft && !pin) {
        setComposerOpen(true);
        return;
      }
      const context = captureContext();
      if (!context) return;
      if (pin && !ready) {
        notify('Pins need the review bridge; the story is not ready.', 'error');
        return;
      }
      const pickId = pin ? crypto.randomUUID().slice(0, 12) : null;
      // An existing draft keeps its captured context; a pin only adds a target.
      setDraft((d) => (d ? { ...d, pickId } : { body: '', context, target: null, pickId }));
      setComposerOpen(true);
      if (pickId) bridge.send({ type: 'pick-start', pickId });
    },
    [draft, captureContext, ready, notify, bridge],
  );

  const saveComment = useCallback(async () => {
    if (!draft?.body.trim()) return;
    setSaving(true);
    setSaveError(null);
    try {
      await api.addComment({
        review: draft.context.review,
        storyId: draft.context.storyId,
        buildId: draft.context.buildId,
        body: draft.body,
        context: draft.context,
        target: draft.target,
      });
      setDraft(null);
      setComposerOpen(false);
      if (rv) loadFeedback(rv.id);
      notify('Comment saved', 'success');
      rootRef.current?.focus();
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }, [draft, rv, loadFeedback, notify]);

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

  const selectComment = (c: FeedbackComment) => {
    if (c.boardKey !== board?.key || c.storyId !== storyId) {
      patchView({ board: c.boardKey, story: c.storyId });
      return;
    }
    if (c.target) bridge.send({ type: 'flash', selector: c.target.selector });
  };

  // ---- Canvas -------------------------------------------------------------
  const [selectedOn, setSelectedOn] = useState(true);
  const canvasSel: CanvasCellRef | null =
    selectedOn && board && storyId ? { boardKey: board.key, storyId, device: view.device } : null;
  const [zoom, setZoom] = useState(1);
  const [boardsOpen, setBoardsOpen] = useState(() => localStorage.getItem('sbr-boards-open') !== '0');
  useEffect(() => localStorage.setItem('sbr-boards-open', boardsOpen ? '1' : '0'), [boardsOpen]);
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
        mode: 'focus',
        board: c.boardKey,
        story: c.storyId,
        device: c.device,
        orientation: 'portrait',
        shell: canvasShell(kind),
      });
    },
    [patchView, devices],
  );
  const backToCanvas = () => {
    patchView({ mode: 'canvas' });
    const sel = canvasSel;
    if (sel) setTimeout(() => canvasRef.current?.reveal(sel), 50);
  };
  // ---- Keyboard -----------------------------------------------------------
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyHandler.current = (e: KeyboardEvent) => {
    // No shortcuts beyond Esc: cancel a pin, or leave full screen.
    if (picker || isTypingTarget(e.target) || e.key !== 'Escape') return;
    if (draft?.pickId) {
      bridge.send({ type: 'pick-cancel' });
      setDraft((d) => (d ? { ...d, pickId: null } : d));
    } else if (view.mode === 'focus') backToCanvas();
    else return;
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
    () =>
      reviews.map((r) => ({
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
            {r.openComments ? <Chip size="small" color="warning" label={r.openComments} sx={{ height: 18 }} /> : null}
          </Box>
        ),
      })),
    [reviews],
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

  const openByBoard = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of feedback?.comments ?? []) m.set(c.boardKey, (m.get(c.boardKey) ?? 0) + 1);
    return m;
  }, [feedback]);

  const stateActions = rv
    ? {
        review: rv,
        onCopyPrompt: () => void copy(agentPrompt(rv), 'note for the agent'),
        onExport: () =>
          void api.feedbackMarkdown(rv.id).then(
            (md) => copy(md, 'open comments'),
            (err: Error) => notify(err.message, 'error'),
          ),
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
          ? 'The story did not answer the review handshake; showing it in plain mode (no shims, controls, or pins).'
          : 'This Storybook has no review bridge (plain mode: no shims, controls, or pins). Rebuild it with the current addon.'}
      </Alert>
    ) : null);

  const [customOpen, setCustomOpen] = useState(false);

  // While Host UI owns the keyboard the frame is inert, and focus that is
  // still inside it is pulled back so the app cannot keep receiving keys.
  const frameInert = picker !== null || customOpen || (composerOpen && !draft?.pickId);
  useEffect(() => {
    if (!frameInert) return;
    // Chrome lets a child document re-focus an inert frame (apps that keep a
    // mobile editor focused do this on blur), so pull focus back each time.
    const refocusHost = () => {
      if (document.activeElement !== iframeRef.current) return;
      const target =
        document.querySelector<HTMLElement>(
          '[role="dialog"] input:focus-within, [role="dialog"] [tabindex="0"], [role="dialog"] input',
        ) ??
        (composerOpen ? document.querySelector<HTMLElement>('textarea') : null) ??
        rootRef.current;
      target?.focus();
    };
    refocusHost();
    const onBlur = () => setTimeout(refocusHost, 0);
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [frameInert, composerOpen]);
  const [custom, setCustom] = useState('custom:1024x768:tablet');

  if (view.mode === 'page') return <PageView review={rv} view={view} devices={devices} />;

  const inCanvas = view.mode === 'canvas';
  const showComments = Boolean(composerOpen || draft || !inCanvas || canvasSel);
  const commentsPanel = (
    <CommentsPanel
      board={board}
      storyId={storyId}
      feedback={feedback}
      question={storyInfo?.review?.question ?? board?.question ?? null}
      summary={storyInfo?.review?.summary ?? null}
      draft={draft}
      composerOpen={composerOpen}
      pinning={Boolean(draft?.pickId)}
      onDraftChange={(body) => setDraft((d) => (d ? { ...d, body } : d))}
      onSave={() => void saveComment()}
      onCloseComposer={() => {
        setComposerOpen(false);
        rootRef.current?.focus();
      }}
      onDiscard={() => {
        if (draft?.pickId) bridge.send({ type: 'pick-cancel' });
        setDraft(null);
        setComposerOpen(false);
        setSaveError(null);
        rootRef.current?.focus();
      }}
      onSelectVariant={(sid) => {
        if (inCanvas && board) {
          const c = { boardKey: board.key, storyId: sid, device: view.device };
          selectCell(c, true);
        } else patchView({ story: sid });
      }}
      onSelectComment={selectComment}
      onClose={inCanvas ? () => setSelectedOn(false) : undefined}
      saving={saving}
      error={saveError}
    />
  );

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
            feedback={feedback}
            selected={canvasSel}
            snapshotVersion={snapshotVersion}
            insetLeft={boardsOpen ? 300 : 0}
            onSelect={(c) => (c ? selectCell(c) : setSelectedOn(false))}
            onFullscreen={openCell}
            onNewTab={openNewTab}
            onComment={(c) => {
              selectCell(c);
              setTimeout(() => startComment(false), 0);
            }}
            onZoom={setZoom}
          />
          {stateBanner && (
            <Box sx={{ position: 'absolute', top: 64, left: boardsOpen ? 300 : 16, right: 352, zIndex: 8 }}>
              {stateBanner}
            </Box>
          )}
        </>
      ) : !inCanvas ? (
        <Box sx={{ position: 'absolute', inset: 0, display: 'flex', pr: '352px' }}>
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
          />
        </Box>
      ) : null}

      {/* Top left: boards toggle / back, review title */}
      <Box sx={{ position: 'absolute', top: 16, left: 16, display: 'flex', gap: 1, alignItems: 'center', zIndex: 10 }}>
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
        <Pill onClick={() => setPicker('rv')} title="Switch review">
          <Typography noWrap sx={{ fontSize: 13.5, fontWeight: 600, maxWidth: 360 }}>
            {rv?.title ?? 'Choose a review'}
          </Typography>
          {rv && rv.state !== 'ok' && (
            <Box sx={{ fontSize: 11, px: 0.75, borderRadius: 8, bgcolor: tokens.warn, color: '#000' }}>
              {STATE_LABEL[rv.state]}
            </Box>
          )}
        </Pill>
        {!inCanvas && board && variantIndex >= 0 && (
          <Typography noWrap sx={{ fontSize: 13, color: tokens.textSecondary, maxWidth: 360 }}>
            {board.stories[variantIndex]!.name}
          </Typography>
        )}
      </Box>

      {/* Top right: full-screen controls, appearance */}
      <Box sx={{ position: 'absolute', top: 16, right: 16, display: 'flex', gap: 1, alignItems: 'center', zIndex: 10 }}>
        {!inCanvas && (
          <>
            <Pill title="Device" onClick={() => setPicker('device')}>
              {device.name}
              {view.orientation === 'landscape' ? ' · landscape' : ''}
            </Pill>
            {device.kind !== 'desktop' && (
              <>
                <Pill
                  title="Rotate"
                  onClick={() => patchView({ orientation: view.orientation === 'portrait' ? 'landscape' : 'portrait' })}
                  sx={{ px: 1 }}
                >
                  <ScreenRotationIcon sx={{ fontSize: 18 }} />
                </Pill>
                <Pill title="Shell" onClick={() => setPicker('shell')}>
                  {SHELL_LABEL[view.shell]}
                </Pill>
                <Pill title="Software keyboard" active={kbVisible} onClick={() => setPicker('keyboard')} sx={{ px: 1 }}>
                  <KeyboardIcon sx={{ fontSize: 18 }} />
                </Pill>
              </>
            )}
            <Pill title="Controls" active={widgetVisible} onClick={() => setWidgetVisible((x) => !x)} sx={{ px: 1 }}>
              <TuneIcon sx={{ fontSize: 18 }} />
            </Pill>
            <Pill title="Pin a comment to an element" onClick={() => startComment(true)} sx={{ px: 1 }}>
              <PushPinOutlinedIcon sx={{ fontSize: 18 }} />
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

      {/* Left: boards */}
      {inCanvas && boardsOpen && rv && (
        <Glass
          sx={{
            position: 'absolute',
            top: 64,
            left: 16,
            maxHeight: 'calc(100% - 80px)',
            width: 268,
            overflowY: 'auto',
            zIndex: 9,
          }}
        >
          <BoardsPanel
            boards={rv.boards}
            boardKey={board?.key ?? null}
            openByBoard={openByBoard}
            onPick={(b) => {
              const c = order.find((x) => x.boardKey === b.key);
              if (c) selectCell(c);
              canvasRef.current?.revealBoard(b.key);
            }}
          />
        </Glass>
      )}

      {/* Right: comments for the selection */}
      {showComments && rv && (
        <Glass
          sx={{
            position: 'absolute',
            top: 64,
            right: 16,
            ...(inCanvas ? { maxHeight: 'calc(100% - 132px)' } : { bottom: 16 }),
            width: 320,
            zIndex: 9,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {commentsPanel}
        </Glass>
      )}

      {/* Bottom right: zoom */}
      {inCanvas && rv && (
        <Box sx={{ position: 'absolute', right: 16, bottom: 16, zIndex: 10 }}>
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

      <Widget
        ref={widgetRef}
        items={items}
        visible={widgetVisible && Boolean(frameUrl)}
        storyReady={ready}
        onSet={onWidgetSet}
        onAction={onWidgetAction}
        onExitFocus={() => rootRef.current?.focus()}
      />

      <ListPicker
        open={picker === 'rv'}
        title="Review"
        items={reviewItems}
        selectedId={view.review}
        onClose={() => setPicker(null)}
        onChoose={(id) => {
          setPicker(null);
          if (id !== view.review) patchView({ review: id, board: null, story: null });
        }}
      />
      <ListPicker
        open={picker === 'device'}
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
      <Dialog open={picker === 'keyboard'} onClose={() => setPicker(null)}>
        <Box sx={{ p: 2, width: 360, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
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
      </Dialog>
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
