import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import GridViewIcon from '@mui/icons-material/GridViewOutlined';
import LaunchIcon from '@mui/icons-material/Launch';
import MenuIcon from '@mui/icons-material/Menu';
import MoreIcon from '@mui/icons-material/MoreHoriz';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import RefreshIcon from '@mui/icons-material/Refresh';
import ScreenRotationIcon from '@mui/icons-material/ScreenRotationOutlined';
import { Alert, Box, Chip, Dialog, MenuItem, Snackbar, TextField, Typography } from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { snapshotFile, snapshotName, storyDevices } from '../../shared/canvas';
import { canvasNavigateSchema, canvasUrl } from '../../shared/canvasNavigation';
import { sitePage } from '../../shared/site';
import type { Board, ReviewDetail, ReviewSummary } from '../../shared/types';
import { api, subscribeEvents } from './api';
import { Backdrop, glowColor, StatusBarFade, useAmbientColor } from './Backdrop';
import { Canvas, type CanvasCellRef, type CanvasHandle, DeviceIcon, navigationOrder } from './Canvas';
import { FloatingMenu, Glass, Pill, THEMES, ThemePill, ZoomPill } from './Chrome';
import { useCanvasSources } from './canvas/useCanvasSources';
import { standalone, useProfile } from './capability';
import { DeviceStage, SANDBOX } from './DeviceStage';
import { Dock, DockButton, DockDivider } from './Dock';
import { geometryFor, KNOWN_LIMIT, REVIEW_DEVICES, resolveDevice } from './devices';
import { FrameSkeleton } from './FrameSkeleton';
import { canvasPickerItem, ListPicker } from './ListPicker';
import { BoardsPanel } from './Panels';
import { neverHidden, useFrameLoad } from './perf';
import { agentPrompt, ReviewStateBanner, ReviewStatePanel } from './ReviewState';
import { publishSnapshot } from './snapshots';
import * as telemetry from './telemetry';
import { useThemeControls } from './theme';
import { tokens } from './tokens';
import { parseView, serializeView, type ViewState } from './viewState';

const devices = REVIEW_DEVICES;
const deviceItems = [
  ...devices.map((d) => ({
    id: d.id,
    label: d.name,
    detail: `${d.width}×${d.height} · ${d.kind}`,
    group: d.kind === 'desktop' ? 'Desktop' : d.kind === 'tablet' ? 'Tablet' : 'Phone',
  })),
  { id: '__custom', label: 'Custom size…', detail: 'custom:<w>x<h>:<phone|tablet|desktop>', group: 'Custom' },
];

type Picker = null | 'rv' | 'device';

const STATE_LABEL: Record<ReviewSummary['state'], string> = {
  ok: 'ok',
  invalid: 'file has errors',
  missing: 'file missing',
  unreachable: 'site unreachable',
  loading: 'loading',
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
  const [canvasSources, refreshCanvasSources] = useCanvasSources();
  const [rv, setRv] = useState<ReviewDetail | null>(null);
  const [frameNonce, setFrameNonce] = useState(0);
  const [picker, setPickerState] = useState<Picker>(null);
  // The trigger a dropdown hangs from (null: centred under the top bar).
  const [pickerAnchor, setPickerAnchor] = useState<HTMLElement | null>(null);
  const setPicker = useCallback((p: Picker, anchor: HTMLElement | null = null) => {
    setPickerAnchor(anchor);
    setPickerState(p);
  }, []);
  const [toast, setToast] = useState<{ msg: string; severity: 'info' | 'error' | 'success' } | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const canvasRef = useRef<CanvasHandle>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Without a review in the URL, the boot waits for the reviewer's choice.
  const bootRecorded = useRef(!view.review);

  useEffect(() => {
    history.replaceState(null, '', serializeView(view));
  }, [view]);
  useEffect(() => {
    const story = rv?.boards.flatMap((b) => b.stories).find((st) => st.id === view.story);
    document.title = view.mode === 'page' && story && rv ? `${story.name} · ${rv.title}` : rv ? rv.title : 'Construct';
  }, [view.mode, view.story, rv]);

  const device = resolveDevice(view.device, devices) ?? devices.find((d) => d.kind === 'desktop') ?? devices[0]!;
  const geometry = geometryFor(device, view.orientation);
  const board: Board | null = rv?.boards.find((b) => b.key === view.board) ?? null;
  const storyId = board?.stories.some((s) => s.id === view.story) ? view.story : (board?.stories[0]?.id ?? null);
  const variantIndex = board && storyId ? board.stories.findIndex((s) => s.id === storyId) : -1;
  // Capability profile: phones get a compact layout, real touch, fewer live
  // frames and no backdrop blur (capability.ts).
  const prof = useProfile();
  // On a phone, a phone story fills the screen: the reviewer's phone *is* the
  // On a phone, a phone story fills the screen: the reviewer's phone *is* the
  // device, so no bezel.
  const fullBleed = prof.compact && view.mode === 'page' && device.kind === 'phone';
  // Installed as a PWA, the Host covers the whole screen (viewport-fit=cover):
  // the story then covers it too, and reads the phone's own safe areas. In a
  // Safari tab it stays inside the safe area.
  const pwaHost = fullBleed && standalone();
  const frameUrl =
    view.mode !== 'canvas' && rv?.site && storyId
      ? sitePage(rv.site, storyId, { theme: hostScheme, kind: device.kind }).toString()
      : null;
  const frameKey = `${frameUrl ?? ''}#${frameNonce}`;
  const frameLoaded = useFrameLoad(frameUrl ? frameKey : null, device.kind, view.mode);
  const snap = rv?.buildId && storyId && view.mode !== 'canvas' ? snapshotName(storyId, device.id, hostScheme) : null;
  const ambient = useAmbientColor(
    snap && rv?.buildId ? `/api/snapshots/${rv.id}/${rv.buildId}/${encodeURIComponent(snapshotFile(snap, 's'))}` : null,
  );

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

  // ---- Data loading -------------------------------------------------------
  const refreshReviews = useCallback(() => {
    api.reviews().then(setReviews, (e: Error) => notify(`Reviews: ${e.message}`, 'error'));
  }, [notify]);

  const loadReview = useCallback(
    async (id: string) => {
      try {
        const detail = await api.review(id);
        if (!bootRecorded.current) {
          bootRecorded.current = true;
          // Navigation start to the first review detail in hand.
          if (neverHidden())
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
    // A new build reloads the open frame in place; there is nothing else to watch.
    const refreshCurrent = (id: string) => {
      const before = rvRef.current;
      void loadReview(id).then((d) => {
        if (!d || !before) return;
        const changed =
          d.buildId !== before.buildId ||
          d.site !== before.site ||
          (before.state === 'unreachable' && d.state === 'ok');
        if (!changed || viewRef.current.mode === 'canvas') return;
        setFrameNonce((n) => n + 1);
        notify('Site updated — reloaded in place');
      });
    };
    return subscribeEvents(
      (e) => {
        if (e.type === 'review-changed' || e.type === 'review_updated') {
          refreshReviews();
          const id = viewRef.current.review;
          if (id && e.ids.includes(id)) refreshCurrent(id);
        } else if (e.type === 'canvas-changed' || e.type === 'canvas-removed') {
          refreshCanvasSources();
        } else if (e.type === 'canvas-navigate') {
          const target = canvasNavigateSchema.safeParse(e.target);
          const id = `${e.seq}@${e.at}`;
          if (!target.success || sessionStorage.getItem('construct-nav-seen') === id) return;
          sessionStorage.setItem('construct-nav-seen', id);
          // The CSP of this page cannot be widened by an event; a Canvas gets
          // its own response policy.
          location.assign(canvasUrl(location.origin, target.data));
        } else if (e.type === 'snapshot-ready' || e.type === 'snapshot-failed') {
          publishSnapshot(e);
        } else if (e.type === 'navigate') {
          // An agent ran `construct open`: switch this Host to it
          // (once per navigate, even when replayed after a reconnect).
          const key = 'construct-nav-seen';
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
        publishSnapshot(null);
        refreshCurrent(id);
      },
    );
  }, [refreshReviews, refreshCanvasSources, loadReview, notify]);

  // ---- Actions ------------------------------------------------------------
  const reload = useCallback(() => setFrameNonce((n) => n + 1), []);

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
  const boardsKey = prof.compact ? 'construct-boards-open-compact' : 'construct-boards-open';
  const [boardsOpen, setBoardsOpen] = useState(
    () => localStorage.getItem(boardsKey) === '1' || (!prof.compact && localStorage.getItem(boardsKey) !== '0'),
  );
  useEffect(() => localStorage.setItem(boardsKey, boardsOpen ? '1' : '0'), [boardsOpen, boardsKey]);
  const panelInset = boardsOpen && !prof.compact ? 300 : 0;
  const openNewTab = useCallback(
    (c: CanvasCellRef) => {
      const url = serializeView({
        ...view,
        mode: 'page',
        board: c.boardKey,
        story: c.storyId,
        device: c.device,
        orientation: 'portrait',
      });
      window.open(`/${url}`, '_blank', 'noopener');
    },
    [view],
  );
  const order = useMemo(() => (rv ? navigationOrder(rv, devices) : []), [rv]);
  const selectCell = useCallback(
    (c: CanvasCellRef, reveal = false) => {
      setSelectedOn(true);
      patchView({
        board: c.boardKey,
        story: c.storyId,
        device: c.device,
        orientation: 'portrait',
      });
      if (reveal) canvasRef.current?.reveal(c);
    },
    [patchView],
  );
  const openCell = useCallback(
    (c: CanvasCellRef) => {
      patchView({
        mode: profileCompact.current ? 'page' : 'focus',
        board: c.boardKey,
        story: c.storyId,
        device: c.device,
        orientation: 'portrait',
      });
    },
    [patchView],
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
    patchView({ story: sid, device: next, orientation: 'portrait' });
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
        detail: `${r.state === 'ok' ? '' : `${STATE_LABEL[r.state]} · `}${r.boardCount} boards · ${r.path}`,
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
      ...canvasSources.map(canvasPickerItem),
    ],
    [reviews, canvasSources],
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
  const banner =
    stateActions && rv && rv.state !== 'ok' && rv.boards.length > 0 ? <ReviewStateBanner {...stateActions} /> : null;

  const [customOpen, setCustomOpen] = useState(false);
  const [pageLoadedKey, setPageLoadedKey] = useState<string | null>(null);
  const [variantAnchor, setVariantAnchor] = useState<HTMLElement | null>(null);

  // While Host UI owns the keyboard the frame is inert, and focus that is
  // still inside it is pulled back so the app cannot keep receiving keys.
  const frameInert = picker !== null || customOpen;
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
            insetLeft={panelInset}
            onSelect={(c) => (c ? selectCell(c) : setSelectedOn(false))}
            onFullscreen={openCell}
            onNewTab={openNewTab}
            onZoom={setZoom}
          />
          <StatusBarFade zIndex={7} />
          {banner && (
            <Box
              sx={{
                position: 'absolute',
                top: 'calc(64px + var(--sat))',
                left: panelInset ? `calc(${panelInset}px + var(--sal))` : 'calc(16px + var(--sal))',
                right: 'calc(16px + var(--sar))',
                zIndex: 8,
              }}
            >
              {banner}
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
                frameLoaded();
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
              dark={hostScheme === 'dark'}
              iframeRef={iframeRef}
              banner={banner}
              inert={frameInert}
              onFrameLoad={frameLoaded}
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
                  <Pill
                    title="Rotate"
                    onClick={() =>
                      patchView({ orientation: view.orientation === 'portrait' ? 'landscape' : 'portrait' })
                    }
                    sx={{ px: 1 }}
                  >
                    <ScreenRotationIcon sx={{ fontSize: 18 }} />
                  </Pill>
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
        <Dock styleControl={false} autoCollapse={moreAnchor || variantAnchor || picker ? 0 : 4000}>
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
        <MenuItem
          disabled={!rv?.site || !storyId}
          onClick={() => {
            setMoreAnchor(null);
            if (rv?.site && storyId) window.open(sitePage(rv.site, storyId), '_blank', 'noopener');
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
        <Dock>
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
            <DockButton
              label="Rotate"
              onClick={() => patchView({ orientation: view.orientation === 'portrait' ? 'landscape' : 'portrait' })}
            >
              <ScreenRotationIcon sx={{ fontSize: 18 }} />
            </DockButton>
          )}
          <DockDivider />
          <DockButton label="Reload the story" onClick={reload}>
            <RefreshIcon sx={{ fontSize: 18 }} />
          </DockButton>
          <DockButton
            label="Open the raw story"
            disabled={!rv.site || !storyId}
            onClick={() => window.open(sitePage(rv.site!, storyId!), '_blank', 'noopener')}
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
          else patchView({ device: id });
        }}
        footer={<Typography sx={{ fontSize: 11, color: tokens.textMuted }}>{KNOWN_LIMIT}</Typography>}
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
