/**
 * Canvas view: every variant of every board on a pan/zoom canvas, like a
 * design tool. One row per board (its question as the heading), one group per
 * variant, one frame per device. Frames near the middle of the viewport (and
 * large enough to use) run the real app; all others show a snapshot.
 */
import DesktopMacOutlinedIcon from '@mui/icons-material/DesktopMacOutlined';
import PhoneIphoneOutlinedIcon from '@mui/icons-material/PhoneIphoneOutlined';
import TabletMacOutlinedIcon from '@mui/icons-material/TabletMacOutlined';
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
import { canvasShell, snapshotName, storyDevices } from '../../shared/canvas';
import type { Board, ManifestDevice, ReviewDetail } from '../../shared/types';
import { DotLayers, useSpotlight } from './Backdrop';
import { FrameToolbar } from './Chrome';
import { geometryFor, resolveDevice } from './devices';
import { FrameSkeleton } from './FrameSkeleton';
import * as telemetry from './telemetry';
import { useThemeControls } from './theme';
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
    // Each variant uses its own devices (review file or the story's declaration).
    const devsOf = (s: Board['stories'][number]) =>
      storyDevices(b, s, devices)
        .map((id) => resolveDevice(id, devices))
        .filter((d): d is ManifestDevice => d !== null);
    const frameH = Math.max(...b.stories.flatMap((s) => devsOf(s).map((d) => d.height)), 0);
    let x = PAD;
    const top = y + ROW_HEADER;
    for (const s of b.stories) {
      const devs = devsOf(s);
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
  zoomToSelection(): void;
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
  selected: CanvasCellRef | null;
  snapshotVersion: Record<string, number>;
  /** Space reserved by floating panels on the left (px), so fits avoid them. */
  insetLeft: number;
  onSelect: (c: CanvasCellRef | null) => void;
  onFullscreen: (c: CanvasCellRef) => void;
  onNewTab: (c: CanvasCellRef) => void;
  onZoom: (z: number) => void;
}

export function DeviceIcon({ kind }: { kind: ManifestDevice['kind'] }) {
  const sx = { fontSize: 14, color: tokens.textMuted };
  if (kind === 'desktop') return <DesktopMacOutlinedIcon sx={sx} />;
  if (kind === 'tablet') return <TabletMacOutlinedIcon sx={sx} />;
  return <PhoneIphoneOutlinedIcon sx={sx} />;
}

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas(
  { review, devices, selected, snapshotVersion, insetLeft, onSelect, onFullscreen, onNewTab, onZoom },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  // Frames and snapshots follow the Host's appearance.
  const { scheme } = useThemeControls();
  const [size, setSize] = useState({ w: 1200, h: 800 });
  const camKey = `sbr-camera:${review.id}`;
  const [cam, setCam] = useState<Camera>(() => {
    try {
      const c = JSON.parse(localStorage.getItem(camKey) ?? '') as Camera;
      if (Number.isFinite(c.x) && Number.isFinite(c.z) && c.z > 0) return c;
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
    if (cam.z > 0) {
      localStorage.setItem(camKey, JSON.stringify(cam));
      onZoom(cam.z);
    }
  }, [cam, camKey, onZoom]);

  // Usable area: the viewport minus the floating panels on the left.
  const area = { x: insetLeft, w: Math.max(200, size.w - insetLeft) };

  const fitBox = useCallback(
    (x: number, y: number, w: number, h: number, maxZ = 1, minZ = 0.02) => {
      const z = Math.max(minZ, Math.min(maxZ, (area.w - 96) / w, (size.h - 160) / h));
      setCam({ z, x: area.x + (area.w - w * z) / 2 - x * z, y: (size.h - h * z) / 2 - y * z + 20 });
    },
    [area.w, area.x, size.h],
  );

  const fit = useCallback(() => fitBox(0, PAD + 200, layout.width, layout.height - PAD - 200), [fitBox, layout]);

  // First view: the first board, whole if frames stay usable (≥ 30 %).
  const firstView = useCallback(() => {
    const r = layout.rows[0];
    if (!r) return fit();
    const cells = layout.cells.filter((x) => x.boardKey === r.boardKey);
    const top = Math.min(...cells.map((x) => x.y));
    const right = Math.max(...cells.map((x) => x.x + x.w));
    const bottom = Math.max(...cells.map((x) => x.y + x.h));
    const zw = (area.w - 96) / (right - r.x);
    const zh = (size.h - 200) / (bottom - top);
    const z = Math.min(1, zh, Math.max(0.3, zw));
    setCam({ z, x: area.x + 48 - r.x * z, y: 120 - top * z });
  }, [layout, area.w, area.x, size.h, fit]);

  useEffect(() => {
    if (cam.z === 0 && size.w > 100) firstView();
  }, [cam.z, size.w, firstView]);

  const zoomAt = useCallback((factor: number, px: number, py: number) => {
    setCam((c) => {
      const z = Math.min(2, Math.max(0.02, c.z * factor));
      const k = z / c.z;
      return { z, x: px - (px - c.x) * k, y: py - (py - c.y) * k };
    });
  }, []);

  const cellOf = useCallback((c: CanvasCellRef) => layout.cells.find((x) => cellKey(x) === cellKey(c)), [layout]);

  useImperativeHandle(ref, () => ({
    fit,
    zoomBy: (f) => zoomAt(f, area.x + area.w / 2, size.h / 2),
    actualSize: () => zoomAt(1 / (cam.z || 1), area.x + area.w / 2, size.h / 2),
    zoomToSelection: () => {
      const p = selected && cellOf(selected);
      if (p) fitBox(p.x, p.y, p.w, p.h, 1);
    },
    reveal: (c, zoomIn = false) => {
      const p = cellOf(c);
      if (!p) return;
      if (zoomIn) fitBox(p.x, p.y, p.w, p.h, 1);
      else
        setCam((cc) => ({
          ...cc,
          x: area.x + area.w / 2 - (p.x + p.w / 2) * cc.z,
          y: size.h / 2 - (p.y + p.h / 2) * cc.z,
        }));
    },
    revealBoard: (boardKey) => {
      const cells = layout.cells.filter((x) => x.boardKey === boardKey);
      if (!cells.length) return;
      const left = Math.min(...cells.map((x) => x.x));
      const top = Math.min(...cells.map((x) => x.y));
      const right = Math.max(...cells.map((x) => x.x + x.w));
      const bottom = Math.max(...cells.map((x) => x.y + x.h));
      fitBox(left, top, right - left, bottom - top, 1, 0.08);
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
    return () => el.removeEventListener('scroll', reset);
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

  // Dot spotlight that follows the pointer and fades when it rests (Stitch).
  const { spotRef, move: moveSpot, hide: hideSpot } = useSpotlight(hostRef);

  // Drag the background to pan.
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const [dragEnded, setDragEnded] = useState(0);
  /** When each live frame was mounted, for load timing. */
  const frameStart = useRef(new Map<string, number>());
  // Pan smoothness: frame intervals while dragging (p95 and long frames).
  const frames = useRef<{ last: number; gaps: number[]; raf: number } | null>(null);
  const startFrameMeter = () => {
    const m = { last: performance.now(), gaps: [] as number[], raf: 0 };
    const tick = (t: number) => {
      m.gaps.push(t - m.last);
      m.last = t;
      m.raf = requestAnimationFrame(tick);
    };
    m.raf = requestAnimationFrame(tick);
    frames.current = m;
  };
  const stopFrameMeter = (moved: boolean) => {
    const m = frames.current;
    frames.current = null;
    if (!m) return;
    cancelAnimationFrame(m.raf);
    if (!moved || m.gaps.length < 10) return;
    const s = [...m.gaps].sort((a, b) => a - b);
    telemetry.duration('pan_frame', s[Math.floor(s.length * 0.95)]!, {
      kind: 'p95',
      frames: s.length,
      long_frames: s.filter((g) => g > 50).length,
      live: live.size,
    });
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-frame],[data-chrome]')) return;
    drag.current = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    startFrameMeter();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    moveSpot(e);
    const d = drag.current;
    if (!d) return;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
    setCam((c) => ({ ...c, x: d.cx + e.clientX - d.x, y: d.cy + e.clientY - d.y }));
  };
  const onPointerUp = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    stopFrameMeter(d.moved);
    if (!d.moved) onSelect(null); // a click on empty canvas clears the selection
    setDragEnded((n) => n + 1);
  };

  // Live frames: visible, large enough, nearest the middle; the selection is
  // always live. Recomputed when the camera settles (never mid-drag) and
  // sticky, so panning never reloads apps.
  const [live, setLive] = useState<Set<string>>(() => new Set());
  const camRef = useRef(cam);
  camRef.current = cam;
  const selKey = selected ? cellKey(selected) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-arm the settle timer on every camera move.
  useEffect(() => {
    const t = setTimeout(() => {
      if (drag.current) return;
      const c = camRef.current;
      if (!review.storybook) {
        setLive(new Set());
        return;
      }
      const scored = layout.cells.map((p) => {
        const sx = c.x + p.x * c.z;
        const sy = c.y + p.y * c.z;
        const sw = p.w * c.z;
        const sh = p.h * c.z;
        const visible = sx + sw > 0 && sy + sh > 0 && sx < size.w && sy < size.h;
        const dist = Math.hypot(sx + sw / 2 - size.w / 2, sy + sh / 2 - size.h / 2);
        return { key: cellKey(p), visible, ok: visible && Math.max(sw, sh) >= MIN_LIVE_PX, dist };
      });
      setLive((prev) => {
        const next = new Set<string>();
        const sel = scored.find((x) => x.key === selKey && x.visible);
        if (sel) next.add(sel.key);
        const eligible = scored.filter((x) => x.ok).sort((a, b) => a.dist - b.dist);
        for (const x of eligible) if (prev.has(x.key) && next.size < MAX_LIVE) next.add(x.key);
        for (const x of eligible) if (next.size < MAX_LIVE) next.add(x.key);
        const same = next.size === prev.size && [...next].every((k) => prev.has(k));
        return same ? prev : next;
      });
    }, 150);
    return () => clearTimeout(t);
  }, [layout, cam, size, review.storybook, dragEnded, selKey]);

  // Live frames fade in over their snapshot once loaded (no flash).
  const [loaded, setLoaded] = useState<Set<string>>(() => new Set());
  /** Frames whose snapshot image is showing (no skeleton needed beneath it). */
  const [shotLoaded, setShotLoaded] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    setLoaded((prev) => {
      const next = new Set([...prev].filter((k) => live.has(k)));
      return next.size === prev.size ? prev : next;
    });
  }, [live]);

  const sel = selected ? cellOf(selected) : undefined;
  const dotSize = 24 * Math.max(0.5, Math.min(1.5, cam.z * 2));

  return (
    <Box
      ref={hostRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={hideSpot}
      sx={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        bgcolor: tokens.canvas,
        cursor: drag.current ? 'grabbing' : 'default',
        userSelect: 'none',
      }}
    >
      {/* Dot grid + pointer spotlight */}
      <DotLayers size={dotSize} x={cam.x} y={cam.y} spotRef={spotRef} />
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
          const isSel = key === selKey;
          const isLive = live.has(key);
          const mobile = p.dev.kind !== 'desktop';
          const name = snapshotName(p.storyId, p.device, scheme);
          const src =
            name && review.buildId
              ? `/api/snapshots/${review.id}/${review.buildId}/${encodeURIComponent(name)}?v=${snapshotVersion[`${p.storyId}|${p.device}|${scheme}`] ?? 0}`
              : null;
          const line = 1 / cam.z;
          return (
            <Box
              key={key}
              data-frame
              onClick={(e) => {
                e.stopPropagation();
                if (!isSel) onSelect(p);
              }}
              onDoubleClick={() => onFullscreen(p)}
              sx={{
                position: 'absolute',
                left: p.x,
                top: p.y,
                width: p.w,
                height: p.h,
                borderRadius: mobile ? '18px' : '8px',
                overflow: 'hidden',
                bgcolor: tokens.frameBg,
                outline: isSel ? `${2 * line}px solid ${tokens.primary}` : `${line}px solid ${tokens.divider}`,
                outlineOffset: isSel ? `${2 * line}px` : 0,
                boxShadow: '0 12px 40px rgba(0,0,0,0.18)',
                transition: 'outline-color 120ms ease',
                cursor: isSel ? 'auto' : 'pointer',
                '&:hover': isSel ? undefined : { outlineColor: tokens.textMuted },
              }}
            >
              {!loaded.has(key) && !shotLoaded.has(key) && <FrameSkeleton zoom={cam.z} />}
              {src && (
                <img
                  alt={`${p.variantName} on ${p.dev.name}`}
                  src={src}
                  draggable={false}
                  style={{ position: 'absolute', left: p.vx, top: p.vy, width: p.vw, height: p.vh, objectFit: 'cover' }}
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.visibility = 'hidden';
                    setShotLoaded((prev) => {
                      if (!prev.has(key)) return prev;
                      const next = new Set(prev);
                      next.delete(key);
                      return next;
                    });
                  }}
                  onLoad={(e) => {
                    (e.currentTarget as HTMLImageElement).style.visibility = 'visible';
                    setShotLoaded((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
                  }}
                />
              )}
              {isLive && review.storybook && (
                <iframe
                  ref={(el) => {
                    if (el && !frameStart.current.has(key)) frameStart.current.set(key, performance.now());
                  }}
                  onLoad={() => {
                    const t0 = frameStart.current.get(key);
                    if (t0 !== undefined && !loaded.has(key))
                      telemetry.duration('frame_load', performance.now() - t0, { kind: p.dev.kind, selected: isSel });
                    setTimeout(() => setLoaded((prev) => new Set(prev).add(key)), 250);
                  }}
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
                    review.bridge,
                    scheme,
                  )}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-pointer-lock allow-popups"
                  // Only the selected frame is interactive; the others are
                  // view-only so apps that autofocus cannot take keys.
                  inert={!isSel}
                  tabIndex={isSel ? 0 : -1}
                  style={{
                    position: 'absolute',
                    left: p.vx,
                    top: p.vy,
                    width: p.vw,
                    height: p.vh,
                    border: 0,
                    pointerEvents: isSel ? 'auto' : 'none',
                    opacity: loaded.has(key) ? 1 : 0,
                    transition: 'opacity 200ms ease',
                  }}
                />
              )}
            </Box>
          );
        })}
      </Box>

      {/* Screen-space labels and the selection toolbar */}
      <Box sx={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
        {cam.z >= 0.05 &&
          layout.rows.map((r) => {
            const first = layout.cells.find((c) => c.boardKey === r.boardKey);
            if (!first) return null;
            const top = cam.y + first.y * cam.z - (cam.z >= 0.14 ? LABEL_PX + 10 : 8);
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
                <Typography
                  sx={{ fontSize: cam.z >= 0.14 ? 15 : 12, fontWeight: 600, color: tokens.text, lineHeight: 1.3 }}
                >
                  {r.title.replace(/^Drafts\//, '')}
                </Typography>
                {r.question && cam.z >= 0.14 && (
                  <Typography sx={{ fontSize: 12.5, color: tokens.textMuted, lineHeight: 1.4 }}>
                    {r.question}
                  </Typography>
                )}
              </Box>
            );
          })}
        {cam.z >= 0.14 &&
          layout.cells.map((p) => {
            const w = p.w * cam.z;
            return (
              <Box
                key={`label|${cellKey(p)}`}
                sx={{
                  position: 'absolute',
                  left: cam.x + p.x * cam.z,
                  top: cam.y + p.y * cam.z - 6,
                  transform: 'translateY(-100%)',
                  width: w,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.75,
                  height: LABEL_PX,
                  overflow: 'hidden',
                }}
              >
                <DeviceIcon kind={p.dev.kind} />
                <Typography noWrap sx={{ fontSize: 12.5, color: tokens.textSecondary, minWidth: 0 }}>
                  {p.variantName}
                </Typography>
              </Box>
            );
          })}
        {sel && (
          <Box
            data-chrome
            sx={{
              position: 'absolute',
              left: cam.x + (sel.x + sel.w) * cam.z,
              top: cam.y + sel.y * cam.z - 10,
              transform: 'translate(-100%, -100%)',
              pointerEvents: 'auto',
              mt: cam.z >= 0.14 ? `-${LABEL_PX}px` : 0,
            }}
          >
            <FrameToolbar onFullscreen={() => onFullscreen(sel)} onNewTab={() => onNewTab(sel)} />
          </Box>
        )}
      </Box>
    </Box>
  );
});

/** Ordered list of cells (row-major). */
export function navigationOrder(review: ReviewDetail, devices: ManifestDevice[]): CanvasCellRef[] {
  return layoutCanvas(review.boards, devices).cells.map(({ boardKey, storyId, device }) => ({
    boardKey,
    storyId,
    device,
  }));
}
