import {
  Alert,
  Box,
  Button,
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
import { parseLeader } from '../../shared/protocol';
import type {
  Board,
  FeedbackComment,
  FeedbackView,
  KeyboardLayout,
  ManifestDevice,
  ReviewDetail,
  ReviewSummary,
  Shell,
  VerdictValue,
} from '../../shared/types';
import { api, subscribeEvents } from './api';
import { browserEnv, HostBridge } from './bridge';
import { Canvas, type CanvasCellRef, type CanvasHandle, cellKey, navigationOrder } from './Canvas';
import { DeviceStage, type ScaleMode } from './DeviceStage';
import { FALLBACK_DEVICES, geometryFor, KNOWN_LIMITS, resolveDevice } from './devices';
import { defaultLayout, LAYOUTS, requestedHeight } from './keyboard';
import { ListPicker } from './ListPicker';
import { BoardsPanel, type CommentDraft, CommentsPanel, loadDraft, saveDraft } from './Panels';
import { agentPrompt, ReviewStateBanner, ReviewStatePanel } from './ReviewState';
import { tokens } from './tokens';
import { parseView, serializeView, standaloneUrl, storyFrameUrl, type ViewState } from './viewState';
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

function leaderLabel(raw: string): string {
  const c = parseLeader(raw);
  if (!c) return raw;
  const key = c.code === 'Backquote' ? '`' : c.code.replace(/^Key|^Digit/, '');
  return [c.ctrl && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', c.meta && 'Cmd', key].filter(Boolean).join('+');
}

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

const CANVAS_HINTS: Array<[string, string]> = [
  ['h j k l', 'move'],
  ['] [', 'variant'],
  ['} {', 'board'],
  ['⏎', 'open'],
  ['f', 'fit'],
  ['+ − 1', 'zoom'],
  ['y n', 'verdict'],
  ['w', 'review'],
  ['x', 'copy feedback'],
  ['?', 'help'],
];

const HINTS: Array<[string, string]> = [
  ['] [', 'variant'],
  ['} {', 'board'],
  ['w', 'review'],
  ['d r', 'device · rotate'],
  ['e', 'shell'],
  ['v V', 'keyboard'],
  ['s S', 'controls'],
  ['c C', 'comment · pin'],
  ['y n', 'verdict'],
  ['x u', 'copy'],
  ['R i ?', 'reload · app · help'],
  ['Esc', 'canvas'],
];

const HELP: Array<[string, string]> = [
  ['Canvas', ''],
  ['h/l · j/k (arrows)', 'Previous / next frame · board row'],
  ['] / [ · } / {', 'Next / previous variant · board'],
  ['Enter / double-click', 'Open the frame (focus mode)'],
  ['f · + / − · 1', 'Fit all · zoom · 100%'],
  ['y / n', 'Verdict on the selected variant'],
  ['Drag / wheel · pinch or ⌘-wheel', 'Pan · zoom'],
  ['Focus mode', ''],
  ['Esc', 'Back to the canvas'],
  ['] / [', 'Next / previous variant'],
  ['} / {', 'Next / previous board'],
  ['w', 'Review picker (j/k, l/Enter, Esc, /)'],
  ['d · r · 1–9', 'Device picker · rotate · board devices'],
  ['e', 'Shell picker'],
  ['v / V', 'Keyboard toggle / settings'],
  ['s / S', 'Toggle controls / focus controls (j/k, h/l, Enter, Esc)'],
  ['c / C', 'Comment / pin to an element'],
  ['y / n', 'Verdict up / down (repeat clears)'],
  ['x', 'Copy open feedback as Markdown'],
  ['u', 'Copy standalone story URL'],
  ['z', 'Fit / 100% scale'],
  ['R · i · ?', 'Reload · focus app · help'],
];

export function App() {
  const [view, setView] = useState<ViewState>(() => parseView(location.search));
  const [reviews, setReviews] = useState<ReviewSummary[]>([]);
  const [rv, setRv] = useState<ReviewDetail | null>(null);
  const [feedback, setFeedback] = useState<FeedbackView | null>(null);
  const [frameNonce, setFrameNonce] = useState(0);
  const [picker, setPicker] = useState<Picker>(null);
  const [scale, setScale] = useState<ScaleMode>('fit');
  const [widgetVisible, setWidgetVisible] = useState(true);
  const [toast, setToast] = useState<{ msg: string; severity: 'info' | 'error' | 'success' } | null>(null);

  // Bridge-reported state (only applied values are shown).
  const [ready, setReady] = useState(false);
  const [bridgeMissing, setBridgeMissing] = useState(false);
  const [readyBuildId, setReadyBuildId] = useState<string | null>(null);
  const [leader, setLeader] = useState('Control+Backquote');
  const [leaderPending, setLeaderPending] = useState(false);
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
        setLeaderPending(true);
        rootRef.current?.focus();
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

  const verdict = useCallback(
    async (sid: string, value: VerdictValue) => {
      if (!rv || !board) return;
      const current = feedback?.verdicts.find((v) => v.boardKey === board.key && v.storyId === sid)?.value;
      try {
        await api.setVerdict({ review: rv.id, storyId: sid, value: current === value ? null : value });
        loadFeedback(rv.id);
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    },
    [rv, board, feedback, loadFeedback, notify],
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

  const moveVariant = (d: number) => {
    if (!board || variantIndex < 0) return;
    const next = board.stories[(variantIndex + d + board.stories.length) % board.stories.length];
    if (next) patchView({ story: next.id });
  };
  const moveBoard = (d: number) => {
    if (!rv?.boards.length) return;
    const i = rv.boards.findIndex((b) => b.key === board?.key);
    const next = rv.boards[(i + d + rv.boards.length) % rv.boards.length]!;
    patchView({ board: next.key, story: next.stories[0]?.id ?? null });
  };

  const selectComment = (c: FeedbackComment) => {
    if (c.boardKey !== board?.key || c.storyId !== storyId) {
      patchView({ board: c.boardKey, story: c.storyId });
      return;
    }
    if (c.target) bridge.send({ type: 'flash', selector: c.target.selector });
  };

  // ---- Canvas -------------------------------------------------------------
  const canvasSel: CanvasCellRef | null =
    board && storyId ? { boardKey: board.key, storyId, device: view.device } : null;
  const order = useMemo(() => (rv ? navigationOrder(rv, devices) : []), [rv, devices]);
  const selectCell = useCallback(
    (c: CanvasCellRef, reveal = false) => {
      patchView({ board: c.boardKey, story: c.storyId, device: c.device });
      if (reveal) canvasRef.current?.reveal(c);
    },
    [patchView],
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
  const canvasKey = (k: string): boolean => {
    const cur = canvasSel ? order.findIndex((c) => cellKey(c) === cellKey(canvasSel)) : -1;
    const at = (i: number) => {
      const c = order[Math.max(0, Math.min(order.length - 1, i))];
      if (c) selectCell(c, true);
    };
    const jumpBoard = (d: number) => {
      const keys = [...new Set(order.map((c) => c.boardKey))];
      const bi = keys.indexOf(canvasSel?.boardKey ?? '');
      const next = keys[(bi + d + keys.length) % keys.length];
      const c = order.find((x) => x.boardKey === next);
      if (c) selectCell(c, true);
    };
    const jumpVariant = (d: number) => {
      if (!canvasSel) return at(0);
      const same = order.filter((c) => c.boardKey === canvasSel.boardKey && c.device === canvasSel.device);
      const i = same.findIndex((c) => c.storyId === canvasSel.storyId);
      const c = same[(i + d + same.length) % same.length];
      if (c) selectCell(c, true);
    };
    switch (k) {
      case 'h':
      case 'ArrowLeft':
        at(cur - 1);
        return true;
      case 'l':
      case 'ArrowRight':
        at(cur + 1);
        return true;
      case 'j':
      case 'ArrowDown':
      case '}':
        jumpBoard(1);
        return true;
      case 'k':
      case 'ArrowUp':
      case '{':
        jumpBoard(-1);
        return true;
      case ']':
        jumpVariant(1);
        return true;
      case '[':
        jumpVariant(-1);
        return true;
      case 'Enter':
      case 'o':
        if (canvasSel) openCell(canvasSel);
        return true;
      case 'f':
      case '0':
        canvasRef.current?.fit();
        return true;
      case '=':
      case '+':
        canvasRef.current?.zoomBy(1.25);
        return true;
      case '-':
        canvasRef.current?.zoomBy(0.8);
        return true;
      case '1':
        canvasRef.current?.actualSize();
        return true;
      // Focus-only commands do nothing on the canvas.
      case 'd':
      case 'r':
      case 'e':
      case 'v':
      case 'V':
      case 's':
      case 'S':
      case 'c':
      case 'C':
      case 'R':
      case 'i':
      case 'z':
      case 'u':
        return true;
      default:
        return false;
    }
  };

  // ---- Keyboard -----------------------------------------------------------
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyHandler.current = (e: KeyboardEvent) => {
    if (picker || isTypingTarget(e.target)) return;
    if (e.metaKey || (e.ctrlKey && e.key !== '`') || e.altKey) return;
    const k = e.key;
    if (view.mode === 'canvas' && canvasKey(k)) {
      e.preventDefault();
      setLeaderPending(false);
      return;
    }
    let handled = true;
    switch (k) {
      case ']':
        moveVariant(1);
        break;
      case '[':
        moveVariant(-1);
        break;
      case '}':
        moveBoard(1);
        break;
      case '{':
        moveBoard(-1);
        break;
      case 'w':
        setPicker('rv');
        break;
      case 'd':
        setPicker('device');
        break;
      case 'r':
        patchView({ orientation: view.orientation === 'portrait' ? 'landscape' : 'portrait' });
        break;
      case 'e':
        setPicker('shell');
        break;
      case 'v':
        patchView({ kb: view.kb === 'pinned' ? 'auto' : 'pinned' });
        break;
      case 'V':
        setPicker('keyboard');
        break;
      case 's':
        setWidgetVisible((x) => !x);
        break;
      case 'S':
        setWidgetVisible(true);
        setTimeout(() => widgetRef.current?.focus(), 0);
        break;
      case 'c':
        startComment(false);
        break;
      case 'C':
        startComment(true);
        break;
      case 'y':
        if (storyId) void verdict(storyId, 'up');
        break;
      case 'n':
        if (storyId) void verdict(storyId, 'down');
        break;
      case 'x':
        if (rv && board) {
          void api.feedbackMarkdown(rv.id, board.key).then(
            (md) => copy(md, 'feedback Markdown'),
            (err: Error) => notify(err.message, 'error'),
          );
        }
        break;
      case 'u':
        if (rv?.storybook && storyId) void copy(standaloneUrl(rv.storybook, storyId), 'standalone URL');
        break;
      case 'R':
        reload();
        break;
      case 'i':
        // After the leader the frame is inert until this render settles.
        setTimeout(() => {
          iframeRef.current?.focus();
          iframeRef.current?.contentWindow?.focus();
        }, 0);
        break;
      case 'z':
        setScale((s) => (s === 'fit' ? 'actual' : 'fit'));
        break;
      case '?':
        setPicker('help');
        break;
      case 'Escape':
        if (draft?.pickId) {
          bridge.send({ type: 'pick-cancel' });
          setDraft((d) => (d ? { ...d, pickId: null } : d));
        } else if (view.mode === 'focus') backToCanvas();
        else handled = false;
        break;
      default: {
        const n = Number(k);
        const boardDevices = storyInfo?.review?.devices ?? [];
        if (n >= 1 && n <= 9 && boardDevices[n - 1]) patchView({ device: boardDevices[n - 1]! });
        else handled = false;
      }
    }
    if (handled) e.preventDefault();
    // The leader covers exactly one key, handled or not.
    setLeaderPending(false);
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
  const frameInert = picker !== null || customOpen || leaderPending || (composerOpen && !draft?.pickId);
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

  return (
    <Box
      ref={rootRef}
      tabIndex={-1}
      sx={{ height: '100vh', display: 'flex', flexDirection: 'column', outline: 'none', bgcolor: tokens.canvas }}
    >
      {/* Top bar */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: 1.5,
          height: 44,
          flex: 'none',
          borderBottom: `1px solid ${tokens.divider}`,
          fontSize: 12,
        }}
      >
        <Button size="small" onClick={() => setPicker('rv')} sx={{ textTransform: 'none', minWidth: 0 }}>
          {rv ? (
            <span>
              <b>{rv.title}</b>
              {rv.state !== 'ok' ? ` · ${STATE_LABEL[rv.state]}` : ''}
              {rv.buildId
                ? ` · ${(readyBuildId && readyBuildId !== rv.buildId ? '⟳ ' : '') + rv.buildId.slice(-10)}`
                : ''}
            </span>
          ) : (
            'Choose a review (w)'
          )}
        </Button>
        <Typography sx={{ color: tokens.textMuted }}>│</Typography>
        <Typography noWrap sx={{ fontSize: 12, maxWidth: 260 }}>
          {board?.title ?? '—'}
        </Typography>
        <Typography sx={{ color: tokens.textMuted }}>│</Typography>
        <Button size="small" onClick={() => moveVariant(-1)} sx={{ minWidth: 24 }}>
          ◀
        </Button>
        <Typography noWrap sx={{ fontSize: 12, maxWidth: 280 }}>
          {board && variantIndex >= 0
            ? `${variantIndex + 1}/${board.stories.length} ${board.stories[variantIndex]!.name}`
            : '—'}
        </Typography>
        <Button size="small" onClick={() => moveVariant(1)} sx={{ minWidth: 24 }}>
          ▶
        </Button>
        <Box sx={{ flex: 1 }} />
        <Button
          size="small"
          variant={view.mode === 'canvas' ? 'contained' : 'text'}
          onClick={() => (view.mode === 'canvas' ? canvasSel && openCell(canvasSel) : backToCanvas())}
          sx={{ textTransform: 'none' }}
        >
          {view.mode === 'canvas' ? 'Canvas' : '← Canvas (Esc)'}
        </Button>
        {view.mode === 'focus' && (
          <>
            <Button size="small" onClick={() => setPicker('device')} sx={{ textTransform: 'none' }}>
              {device.name}
              {view.orientation === 'landscape' ? ' ⟲' : ''}
            </Button>
            <Button size="small" onClick={() => setPicker('shell')} sx={{ textTransform: 'none' }}>
              {view.shell}
            </Button>
            <Button
              size="small"
              onClick={() => setPicker('keyboard')}
              sx={{ textTransform: 'none', color: kbVisible ? tokens.primary : undefined }}
            >
              ⌨ {view.kb}
            </Button>
          </>
        )}
        <Box
          title={ready ? 'Bridge connected' : bridgeMissing ? 'Plain mode' : 'Connecting'}
          sx={{
            width: 8,
            height: 8,
            borderRadius: '50%',
            bgcolor: ready ? tokens.up : bridgeMissing ? tokens.warn : tokens.textMuted,
          }}
        />
      </Box>

      {/* Main */}
      <Box sx={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <BoardsPanel
          boards={rv?.boards ?? []}
          boardKey={board?.key ?? null}
          openByBoard={openByBoard}
          onPick={(b) => {
            if (view.mode === 'canvas') {
              const c = order.find((x) => x.boardKey === b.key);
              if (c) patchView({ board: c.boardKey, story: c.storyId, device: c.device });
              canvasRef.current?.revealBoard(b.key);
            } else patchView({ board: b.key, story: b.stories[0]?.id ?? null });
          }}
        />
        {stateActions && rv && rv.state !== 'ok' && rv.state !== 'loading' && rv.boards.length === 0 ? (
          <ReviewStatePanel {...stateActions} />
        ) : view.mode === 'canvas' && rv ? (
          <Box sx={{ flex: 1, minWidth: 0, display: 'flex', position: 'relative' }}>
            {stateBanner}
            <Canvas
              key={rv.id}
              ref={canvasRef}
              review={rv}
              devices={devices}
              feedback={feedback}
              selected={canvasSel}
              snapshotVersion={snapshotVersion}
              onSelect={(c) => selectCell(c)}
              onOpen={openCell}
              onVerdict={(sid, _bk, v) => void verdict(sid, v)}
            />
          </Box>
        ) : (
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
        )}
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
          onVerdict={(sid, v) => void verdict(sid, v)}
          onSelectComment={selectComment}
          saving={saving}
          error={saveError}
        />
      </Box>

      {/* Key hints */}
      <Box
        sx={{
          display: 'flex',
          gap: 2,
          px: 1.5,
          height: 26,
          alignItems: 'center',
          flex: 'none',
          borderTop: `1px solid ${tokens.divider}`,
          color: tokens.textMuted,
          fontSize: 11,
          overflow: 'hidden',
          whiteSpace: 'nowrap',
        }}
      >
        <span style={{ color: leaderPending ? tokens.primary : undefined }}>
          {leaderPending ? 'Leader — next key goes to Review' : `In app: ${leaderLabel(leader)} then key`}
        </span>
        {(view.mode === 'canvas' ? CANVAS_HINTS : HINTS).map(([key, label]) => (
          <span key={key}>
            <b style={{ color: tokens.textSecondary, fontFamily: tokens.mono }}>{key}</b> {label}
          </span>
        ))}
      </Box>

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
      <Dialog open={picker === 'help'} onClose={() => setPicker(null)}>
        <Box sx={{ p: 2, width: 440 }}>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            Keys (inside the app press {leaderLabel(leader)} first)
          </Typography>
          {HELP.map(([key, label]) => (
            <Box key={key} sx={{ display: 'flex', gap: 2, py: 0.25 }}>
              <Typography sx={{ width: 110, fontFamily: tokens.mono, fontSize: 12, color: tokens.primary }}>
                {key}
              </Typography>
              <Typography sx={{ fontSize: 12 }}>{label}</Typography>
            </Box>
          ))}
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
