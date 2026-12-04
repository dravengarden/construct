/**
 * Canvas view: every variant of every board on a pan/zoom canvas, like a
 * design tool. One row per board (its question as the heading), one group per
 * variant, one frame per device. Frames near the middle of the viewport (and
 * large enough to use) run the real app; all others show a snapshot.
 */
import ThumbDownIcon from '@mui/icons-material/ThumbDown';
import ThumbUpIcon from '@mui/icons-material/ThumbUp';
import { Box, Typography } from '@mui/material';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { boardDevices, canvasShell, snapshotName } from '../../shared/canvas';
import type { Board, FeedbackView, ManifestDevice, ReviewDetail, VerdictValue } from '../../shared/types';
import { geometryFor, resolveDevice } from './devices';
import { tokens } from './tokens';
import { storyFrameUrl } from './viewState';

export interface CanvasCellRef {
  boardKey: string;
  storyId: string;
  device: string;
}

export const cellKey = (c: CanvasCellRef) => `${c.boardKey}|${c.storyId}|${c.device}`;

interface Placed extends CanvasCellRef {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Viewport box inside the frame (browser chrome / status bar offset). */
  vx: number;
  vy: number;
  vw: number;
  vh: number;
  dev: ManifestDevice;
  variantName: string;
  note?: string;
  rowIndex: number;
}

interface RowHeader {
  boardKey: string;
  title: string;
  question?: string;
  x: number;
  y: number;
}

interface GroupLabel {
  storyId: string;
  name: string;
  note?: string;
  boardKey: string;
  x: number;
  y: number;
}

const PAD = 80;
// Labels are drawn in screen space above the frames; the world only reserves
// gaps (enough for title + question + variant label at ~30 % zoom).
const ROW_HEADER = 0;
const GROUP_LABEL = 0;
const FRAME_GAP = 28;
const GROUP_GAP = 120;
const ROW_GAP = 300;
const LABEL_PX = 22;
const MAX_LIVE = 6;
const MIN_LIVE_PX = 240;

export function layoutCanvas(boards: Board[], devices: ManifestDevice[]) {
  const cells: Placed[] = [];
  const rows: RowHeader[] = [];
  const groups: GroupLabel[] = [];
  let y = PAD + 240;
  let maxX = 0;
  boards.forEach((b, rowIndex) => {
    rows.push({ boardKey: b.key, title: b.title, question: b.question, x: PAD, y });
    const ids = boardDevices(b, devices);
    const devs = ids.map((id) => resolveDevice(id, devices)).filter((d): d is ManifestDevice => d !== null);
    const frameH = Math.max(...devs.map((d) => d.height), 0);
    let x = PAD;
    const top = y + ROW_HEADER;
    for (const s of b.stories) {
      groups.push({ storyId: s.id, name: s.name, note: s.note, boardKey: b.key, x, y: top });
      let gx = x;
      for (const d of devs) {
        const g = geometryFor(d, 'portrait', canvasShell(d.kind));
        cells.push({
          boardKey: b.key,
          storyId: s.id,
          device: d.id,
          x: gx,
          y: top + GROUP_LABEL,
          w: g.screen.width,
          h: g.screen.height,
          vx: g.offset.left,
          vy: g.offset.top,
          vw: g.viewport.width,
          vh: g.viewport.height,
          dev: d,
          variantName: s.name,
          note: s.note,
          rowIndex,
        });
        gx += g.screen.width + FRAME_GAP;
      }
      x = gx - FRAME_GAP + GROUP_GAP;
    }
    maxX = Math.max(maxX, x - GROUP_GAP);
    y = top + GROUP_LABEL + frameH + ROW_GAP;
  });
  return { cells, rows, groups, width: maxX + PAD, height: y - ROW_GAP + PAD };
}

export interface CanvasHandle {
  fit(): void;
  zoomBy(factor: number): void;
  actualSize(): void;
  reveal(cell: CanvasCellRef, zoomIn?: boolean): void;
  revealBoard(boardKey: string): void;
}

interface Camera {
  x: number;
  y: number;
  z: number;
}

interface Props {
  review: ReviewDetail;
  devices: ManifestDevice[];
  feedback: FeedbackView | null;
  selected: CanvasCellRef | null;
  snapshotVersion: Record<string, number>;
  onSelect: (c: CanvasCellRef) => void;
  onOpen: (c: CanvasCellRef) => void;
  onVerdict: (storyId: string, boardKey: string, v: VerdictValue) => void;
}

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas(
  { review, devices, feedback, selected, snapshotVersion, onSelect, onOpen, onVerdict },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1200, h: 800 });
  const camKey = `sbr-camera:${review.id}`;
  const [cam, setCam] = useState<Camera>(() => {
    try {
      const c = JSON.parse(localStorage.getItem(camKey) ?? '') as Camera;
      if (Number.isFinite(c.x) && Number.isFinite(c.z)) return c;
    } catch {
      /* default */
    }
    return { x: 0, y: 0, z: 0 };
  });
  const layout = useMemo(() => layoutCanvas(review.boards, devices), [review.boards, devices]);

  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (cam.z > 0) localStorage.setItem(camKey, JSON.stringify(cam));
  }, [cam, camKey]);

  const fit = useCallback(() => {
    const z = Math.min(1, (size.w - 40) / layout.width, (size.h - 40) / layout.height);
    setCam({ z, x: (size.w - layout.width * z) / 2, y: Math.max(20, (size.h - layout.height * z) / 2) });
  }, [size, layout]);

  // First view of a review: the first board at a readable size (its row
  // height fills the view); wide rows continue to the right. `f` fits all.
  const firstView = useCallback(() => {
    const r = layout.rows[0];
    if (!r) return fit();
    const cells = layout.cells.filter((x) => x.boardKey === r.boardKey);
    const bottom = Math.max(...cells.map((x) => x.y + x.h));
    const right = Math.max(...cells.map((x) => x.x + x.w));
    // Fit the whole first board when that keeps frames usable (≥ 30 %).
    const top = cells.length ? Math.min(...cells.map((x) => x.y)) : r.y;
    const z = Math.min(1, (size.h - 140) / (bottom - top), Math.max(0.3, (size.w - 80) / (right - r.x)));
    setCam({ z, x: 40 - r.x * z, y: 90 - top * z });
  }, [layout, size, fit]);
  useEffect(() => {
    if (cam.z === 0 && size.w > 100) firstView();
  }, [cam.z, size.w, firstView]);

  const zoomAt = useCallback((factor: number, px: number, py: number) => {
    setCam((c) => {
      const z = Math.min(2, Math.max(0.05, c.z * factor));
      const k = z / c.z;
      return { z, x: px - (px - c.x) * k, y: py - (py - c.y) * k };
    });
  }, []);

  const center = useCallback(
    (x: number, y: number, w: number, h: number, zoomIn: boolean) => {
      setCam((c) => {
        const z = zoomIn ? Math.min(1, (size.w - 120) / w, (size.h - 120) / h) : c.z;
        return { z, x: size.w / 2 - (x + w / 2) * z, y: size.h / 2 - (y + h / 2) * z };
      });
    },
    [size],
  );

  useImperativeHandle(ref, () => ({
    fit,
    zoomBy: (f) => zoomAt(f, size.w / 2, size.h / 2),
    actualSize: () => zoomAt(1 / (cam.z || 1), size.w / 2, size.h / 2),
    reveal: (c, zoomIn = false) => {
      const p = layout.cells.find((x) => cellKey(x) === cellKey(c));
      if (p) center(p.x, p.y - GROUP_LABEL, p.w, p.h + GROUP_LABEL, zoomIn);
    },
    revealBoard: (boardKey) => {
      const r = layout.rows.find((x) => x.boardKey === boardKey);
      if (!r) return;
      const cells = layout.cells.filter((x) => x.boardKey === boardKey);
      const right = Math.max(...cells.map((x) => x.x + x.w));
      const bottom = Math.max(...cells.map((x) => x.y + x.h));
      setCam(() => {
        const top = Math.min(...cells.map((x) => x.y));
        const z = Math.min(1, (size.w - 80) / (right - r.x), (size.h - 140) / (bottom - top));
        return { z, x: 40 - r.x * z, y: 90 - top * z };
      });
    },
  }));

  // The canvas never scrolls: focus inside a frame must not move it.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const reset = () => {
      if (el.scrollTop || el.scrollLeft) {
        el.scrollTop = 0;
        el.scrollLeft = 0;
      }
    };
    el.addEventListener('scroll', reset);
    // Pull keyboard focus back to the Host if a frame grabs it.
    const onBlur = () =>
      setTimeout(() => {
        if (document.activeElement?.tagName === 'IFRAME') (document.activeElement as HTMLElement).blur();
      }, 0);
    window.addEventListener('blur', onBlur);
    return () => {
      el.removeEventListener('scroll', reset);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Wheel: pan; pinch / Ctrl / Cmd + wheel: zoom around the cursor.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - rect.left, e.clientY - rect.top);
      else setCam((c) => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // Drag the background to pan.
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-frame]')) return;
    drag.current = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d) setCam((c) => ({ ...c, x: d.cx + e.clientX - d.x, y: d.cy + e.clientY - d.y }));
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  // Which frames run live: visible, big enough on screen, nearest the center.
  const live = useMemo(() => {
    const keys = new Set<string>();
    if (!review.storybook) return keys;
    const vis = layout.cells
      .map((p) => {
        const sx = cam.x + p.x * cam.z;
        const sy = cam.y + p.y * cam.z;
        const sw = p.w * cam.z;
        const sh = p.h * cam.z;
        const visible = sx + sw > 0 && sy + sh > 0 && sx < size.w && sy < size.h;
        const dist = Math.hypot(sx + sw / 2 - size.w / 2, sy + sh / 2 - size.h / 2);
        return { p, visible, big: Math.max(sw, sh) >= MIN_LIVE_PX, dist };
      })
      .filter((v) => v.visible && v.big)
      .sort((a, b) => a.dist - b.dist);
    for (const v of vis.slice(0, MAX_LIVE)) keys.add(cellKey(v.p));
    return keys;
  }, [layout, cam, size, review.storybook]);

  const verdictOf = (boardKey: string, storyId: string) =>
    feedback?.verdicts.find((v) => v.boardKey === boardKey && v.storyId === storyId)?.value;
  const openCount = (boardKey: string, storyId: string) =>
    feedback?.comments.filter((c) => c.boardKey === boardKey && c.storyId === storyId && c.status === 'open').length ??
    0;

  const reviewMode = review.bridge;
  const textScale = 1 / Math.max(cam.z, 0.2);

  return (
    <Box
      ref={hostRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      sx={{
        flex: 1,
        minWidth: 0,
        position: 'relative',
        overflow: 'hidden',
        bgcolor: tokens.stage,
        backgroundImage: `radial-gradient(${tokens.divider} 1px, transparent 1px)`,
        backgroundSize: `${24 * cam.z}px ${24 * cam.z}px`,
        backgroundPosition: `${cam.x}px ${cam.y}px`,
        cursor: drag.current ? 'grabbing' : 'grab',
      }}
    >
      <Box
        sx={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: layout.width,
          height: layout.height,
          transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`,
          transformOrigin: '0 0',
        }}
      >
        {layout.cells.map((p) => {
          const key = cellKey(p);
          const isSel = selected !== null && cellKey(selected) === key;
          const isLive = live.has(key);
          const mobile = p.dev.kind !== 'desktop';
          const name = snapshotName(p.storyId, p.device);
          const src =
            name && review.buildId
              ? `/api/snapshots/${review.id}/${review.buildId}/${encodeURIComponent(name)}?v=${snapshotVersion[`${p.storyId}|${p.device}`] ?? 0}`
              : null;
          return (
            <Box
              key={key}
              data-frame
              onClick={() => onSelect(p)}
              onDoubleClick={() => onOpen(p)}
              sx={{
                position: 'absolute',
                left: p.x,
                top: p.y,
                width: p.w,
                height: p.h,
                borderRadius: mobile ? `${Math.max(16, p.dev.cornerRadius)}px` : '8px',
                overflow: 'hidden',
                bgcolor: tokens.raised,
                outline: `${isSel ? 4 * textScale : 1 * textScale}px solid ${isSel ? tokens.primary : tokens.divider}`,
                boxShadow: '0 20px 60px rgba(0,0,0,0.45)',
                cursor: 'pointer',
              }}
            >
              {!isLive && (
                <Box
                  sx={{
                    position: 'absolute',
                    inset: 0,
                    display: 'grid',
                    placeItems: 'center',
                    color: tokens.textMuted,
                    fontSize: 14 * Math.min(textScale, 4),
                  }}
                >
                  capturing snapshot…
                </Box>
              )}
              {isLive && review.storybook ? (
                <iframe
                  title={`${p.variantName} · ${p.dev.name}`}
                  src={storyFrameUrl(
                    review.storybook,
                    p.storyId,
                    {
                      mode: 'canvas',
                      review: review.id,
                      board: p.boardKey,
                      story: p.storyId,
                      device: p.device,
                      orientation: 'portrait',
                      shell: canvasShell(p.dev.kind),
                      kb: 'off',
                    },
                    reviewMode,
                  )}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-pointer-lock"
                  // View-only on the canvas: apps that autofocus must not take
                  // keys or scroll the canvas. Open the frame to interact.
                  inert
                  tabIndex={-1}
                  style={{
                    position: 'absolute',
                    left: p.vx,
                    top: p.vy,
                    width: p.vw,
                    height: p.vh,
                    border: 0,
                    pointerEvents: 'none',
                  }}
                />
              ) : src ? (
                <img
                  alt={`${p.variantName} on ${p.dev.name}`}
                  src={src}
                  draggable={false}
                  style={{ position: 'absolute', left: p.vx, top: p.vy, width: p.vw, height: p.vh, objectFit: 'cover' }}
                  // Not captured yet (404) until snapshot-ready bumps the URL.
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.visibility = 'hidden';
                  }}
                  onLoad={(e) => {
                    (e.currentTarget as HTMLImageElement).style.visibility = 'visible';
                  }}
                />
              ) : null}
              <Box
                sx={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  px: 1 * textScale,
                  py: 0.5 * textScale,
                  fontSize: 12 * Math.min(textScale, 3),
                  color: tokens.textSecondary,
                  bgcolor: 'rgba(10,10,13,0.72)',
                  display: isSel || cam.z < 0.35 ? 'flex' : 'none',
                  justifyContent: 'space-between',
                  pointerEvents: 'none',
                }}
              >
                <span>{p.dev.name}</span>
                {!mobile && <span>{isLive ? 'live preview' : 'snapshot'} · double-click or Enter to use</span>}
              </Box>
              {isSel && (
                <Box
                  sx={{
                    position: 'absolute',
                    top: 8 * textScale,
                    right: 8 * textScale,
                    display: 'flex',
                    gap: 0.5 * textScale,
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {(['up', 'down'] as const).map((v) => (
                    <Box
                      key={v}
                      component="button"
                      aria-label={v === 'up' ? 'Verdict up' : 'Verdict down'}
                      onClick={() => onVerdict(p.storyId, p.boardKey, v)}
                      sx={{
                        border: 0,
                        borderRadius: 2,
                        p: 0.75 * textScale,
                        bgcolor: 'rgba(10,10,13,0.8)',
                        color:
                          verdictOf(p.boardKey, p.storyId) === v ? (v === 'up' ? tokens.up : tokens.down) : tokens.text,
                        cursor: 'pointer',
                        display: 'grid',
                      }}
                    >
                      {v === 'up' ? (
                        <ThumbUpIcon sx={{ fontSize: 18 * textScale }} />
                      ) : (
                        <ThumbDownIcon sx={{ fontSize: 18 * textScale }} />
                      )}
                    </Box>
                  ))}
                </Box>
              )}
            </Box>
          );
        })}
      </Box>
      {/* Screen-space labels: readable at any zoom, never overlapping frames. */}
      <Box sx={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
        {cam.z >= 0.06 &&
          layout.rows.map((r) => {
            const first = layout.cells.find((c) => c.boardKey === r.boardKey);
            if (!first) return null;
            const top = cam.y + first.y * cam.z - (cam.z >= 0.18 ? LABEL_PX : 0) - 6;
            return (
              <Box
                key={r.boardKey}
                sx={{
                  position: 'absolute',
                  left: cam.x + r.x * cam.z,
                  top,
                  transform: 'translateY(-100%)',
                  whiteSpace: 'nowrap',
                }}
              >
                <Typography sx={{ fontSize: cam.z >= 0.18 ? 17 : 13, fontWeight: 700, lineHeight: 1.25 }}>
                  {r.title}
                </Typography>
                {r.question && cam.z >= 0.18 && (
                  <Typography sx={{ fontSize: 13, color: tokens.textSecondary, lineHeight: 1.35 }}>
                    {r.question}
                  </Typography>
                )}
              </Box>
            );
          })}
        {cam.z >= 0.18 &&
          layout.groups.map((g) => {
            const v = verdictOf(g.boardKey, g.storyId);
            const n = openCount(g.boardKey, g.storyId);
            const firstCell = layout.cells.find((c) => c.boardKey === g.boardKey && c.storyId === g.storyId);
            if (!firstCell) return null;
            return (
              <Box
                key={`${g.boardKey}|${g.storyId}`}
                sx={{
                  position: 'absolute',
                  left: cam.x + firstCell.x * cam.z,
                  top: cam.y + firstCell.y * cam.z - 4,
                  transform: 'translateY(-100%)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.75,
                  whiteSpace: 'nowrap',
                  height: LABEL_PX,
                }}
              >
                <Typography sx={{ fontSize: 13, fontWeight: 600 }}>{g.name}</Typography>
                {v &&
                  (v === 'up' ? (
                    <ThumbUpIcon sx={{ fontSize: 14, color: tokens.up }} />
                  ) : (
                    <ThumbDownIcon sx={{ fontSize: 14, color: tokens.down }} />
                  ))}
                {n > 0 && (
                  <Box sx={{ fontSize: 11, px: 0.75, borderRadius: 8, bgcolor: tokens.warn, color: '#000' }}>{n}</Box>
                )}
                {g.note && <Typography sx={{ fontSize: 12, color: tokens.textMuted }}>{g.note}</Typography>}
              </Box>
            );
          })}
      </Box>
      <Box
        sx={{
          position: 'absolute',
          right: 12,
          bottom: 12,
          px: 1,
          py: 0.5,
          borderRadius: 1,
          bgcolor: tokens.raised,
          fontSize: 12,
          color: tokens.textSecondary,
          pointerEvents: 'none',
        }}
      >
        {Math.round(cam.z * 100)}% · {live.size} live
      </Box>
    </Box>
  );
});

/** Ordered list of cells for keyboard navigation (row-major). */
export function navigationOrder(review: ReviewDetail, devices: ManifestDevice[]): CanvasCellRef[] {
  return layoutCanvas(review.boards, devices).cells.map(({ boardKey, storyId, device }) => ({
    boardKey,
    storyId,
    device,
  }));
}
