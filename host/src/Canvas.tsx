/**
 * Canvas view: every variant of every board on a pan/zoom canvas, like a
 * design tool. One row per board (its question as the heading), one group per
 * variant, one frame per device. Every frame is a static snapshot; the app
 * runs when a frame is opened. Pan and zoom write transforms directly, so a
 * gesture does not render React (req-vw0003).
 */
import DesktopMacOutlinedIcon from '@mui/icons-material/DesktopMacOutlined';
import PhoneIphoneOutlinedIcon from '@mui/icons-material/PhoneIphoneOutlined';
import TabletMacOutlinedIcon from '@mui/icons-material/TabletMacOutlined';
import { Box, Typography } from '@mui/material';
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  canvasShell,
  SNAPSHOT_EDGE,
  type SnapshotTier,
  snapshotFile,
  snapshotName,
  storyDevices,
} from '../../shared/canvas';
import type { Board, ManifestDevice, ReviewDetail } from '../../shared/types';
import { DotLayers, dotsSx, useDotGrid, useSpotlight } from './Backdrop';
import { FrameToolbar } from './Chrome';
import { notePan, profile } from './capability';
import { geometryFor, resolveDevice } from './devices';
import { type ShotStatus, useSnapshots } from './snapshots';
import * as telemetry from './telemetry';
import { useThemeControls } from './theme';
import { tokens } from './tokens';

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
/** Frames that may show more than the small copy at once (decoded image memory). */
const MAX_LARGE = 24;
const clampZ = (z: number) => Math.min(2, Math.max(0.02, z));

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

/** Swaps to a new source only once it is decoded, so a frame never flashes. */
function Shot({ src, alt, p, onMissing }: { src: string; alt: string; p: Placed; onMissing(src: string): void }) {
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    const img = new Image();
    img.src = src;
    img.decode().then(
      () => current && setShown(src),
      () => current && onMissing(src),
    );
    return () => {
      current = false;
    };
  }, [src, onMissing]);
  if (!shown) return null;
  return (
    <img
      alt={alt}
      src={shown}
      draggable={false}
      style={{ position: 'absolute', left: p.vx, top: p.vy, width: p.vw, height: p.vh, objectFit: 'cover' }}
    />
  );
}

const Frame = memo(function Frame({
  p,
  base,
  tier,
  status,
  selected,
  onClick,
  onOpen,
}: {
  p: Placed;
  /** URL of the full snapshot; null when this content has none. */
  base: string | null;
  tier: SnapshotTier;
  status: ShotStatus | undefined;
  selected: boolean;
  onClick(p: Placed): void;
  onOpen(p: Placed): void;
}) {
  // A larger copy may be missing (over its byte bound); the small one never is.
  const [missing, setMissing] = useState<string | null>(null);
  const src = base && status === 'ready' ? snapshotFile(base, tier) : null;
  const mobile = p.dev.kind !== 'desktop';
  return (
    <Box
      data-frame
      data-key={cellKey(p)}
      data-shot={!base || status === 'failed' ? 'none' : (status ?? 'pending')}
      onClick={(e) => {
        e.stopPropagation();
        onClick(p);
      }}
      onDoubleClick={() => onOpen(p)}
      sx={{
        position: 'absolute',
        borderRadius: mobile ? '18px' : '8px',
        overflow: 'hidden',
        bgcolor: tokens.frameBg,
        outline: `calc(var(--line) * ${selected ? 2 : 1}) solid ${selected ? tokens.primary : tokens.divider}`,
        outlineOffset: selected ? 'calc(var(--line) * 2)' : 0,
        boxShadow: '0 12px 40px rgba(0,0,0,0.18)',
        cursor: 'pointer',
        '&:hover': selected ? undefined : { outlineColor: tokens.textMuted },
      }}
      style={{ left: p.x, top: p.y, width: p.w, height: p.h }}
    >
      {/* Static on purpose: hundreds of animated placeholders made panning stutter. */}
      <Box
        sx={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          p: 2,
          color: tokens.textMuted,
          fontSize: 'calc(var(--line) * 12)',
        }}
      >
        {!base || status === 'failed' ? 'No preview. Double-click to open.' : status ? null : 'Waiting for preview'}
      </Box>
      {src && base && (
        <Shot
          src={missing === src ? snapshotFile(base, 's') : src}
          alt={`${p.variantName} on ${p.dev.name}`}
          p={p}
          onMissing={setMissing}
        />
      )}
    </Box>
  );
});

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas(
  { review, devices, selected, insetLeft, onSelect, onFullscreen, onNewTab, onZoom },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  // Snapshots follow the Host's appearance.
  const { scheme } = useThemeControls();
  const [size, setSize] = useState({ w: 1200, h: 800 });
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const camKey = `sbr-camera:${review.id}`;
  /** The settled camera. During a gesture only `camRef` and the DOM move. */
  const [cam, setCam] = useState<Camera>(() => {
    try {
      const c = JSON.parse(localStorage.getItem(camKey) ?? '') as Camera;
      if (Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z) && c.z > 0) return c;
    } catch {
      /* default */
    }
    return { x: 0, y: 0, z: 0 };
  });
  const camRef = useRef(cam);
  /** Camera that decides which frames are mounted. */
  const [region, setRegion] = useState(cam);
  const regionRef = useRef(cam);
  const worldRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const { dotsRef, paint: paintDots } = useDotGrid();
  const layout = useMemo(() => layoutCanvas(review.boards, devices), [review.boards, devices]);
  const frameBounds = useMemo(() => {
    const cs = layout.cells;
    if (!cs.length) return { x0: 0, y0: 0, x1: layout.width, y1: layout.height };
    return {
      x0: Math.min(...cs.map((c) => c.x)),
      y0: Math.min(...cs.map((c) => c.y)),
      x1: Math.max(...cs.map((c) => c.x + c.w)),
      y1: Math.max(...cs.map((c) => c.y + c.h)),
    };
  }, [layout]);

  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // ---- Camera ------------------------------------------------------------
  const active = useRef(false);
  const camRaf = useRef(0);
  const paint = useCallback(
    (c: Camera, settled: boolean) => {
      const transform = `translate3d(${c.x}px, ${c.y}px, 0) scale(${c.z})`;
      const world = worldRef.current;
      const labels = labelsRef.current;
      if (world) {
        world.style.transform = transform;
        // Composited while moving; rasterized crisply when it settles.
        world.style.willChange = settled ? 'auto' : 'transform';
        // Outlines keep their width per settled zoom (a style pass over the frames).
        if (settled) world.style.setProperty('--line', `${1 / (c.z || 1)}px`);
      }
      if (labels) {
        labels.style.transform = transform;
        // Labels keep their screen size. Panning changes neither variable.
        const zoom = String(c.z);
        if (labels.dataset.zoom !== zoom) {
          labels.dataset.zoom = zoom;
          labels.dataset.detail = c.z >= 0.14 ? 'all' : c.z >= 0.05 ? 'rows' : 'none';
          labels.style.setProperty('--z', zoom);
          labels.style.setProperty('--iz', String(1 / (c.z || 1)));
        }
      }
      paintDots(c.x, c.y, 24 * Math.max(0.5, Math.min(1.5, c.z * 2)), settled);
    },
    [paintDots],
  );
  // Newly mounted layers and a changed layout start from the current camera.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `layout` repaints remounted labels.
  useLayoutEffect(() => paint(camRef.current, !active.current), [paint, layout]);
  const settle = useCallback(() => {
    const c = camRef.current;
    paint(c, true);
    regionRef.current = c;
    setCam(c);
    setRegion(c);
  }, [paint]);
  const moveTo = useCallback(
    (next: Camera) => {
      camRef.current = next;
      if (camRaf.current) return;
      // Input can arrive faster than frames; draw at most once per frame.
      camRaf.current = requestAnimationFrame(() => {
        camRaf.current = 0;
        if (!active.current) {
          settle();
          return;
        }
        const c = camRef.current;
        paint(c, false);
        const { w, h } = sizeRef.current;
        const prior = regionRef.current;
        const k = c.z / (prior.z || 1);
        const dx = c.x - prior.x * k;
        const dy = c.y - prior.y * k;
        // Frames are mounted one viewport around; refill after half of it.
        if (
          Math.max(Math.abs(dx), Math.abs(dx + w * (k - 1))) > w / 2 ||
          Math.max(Math.abs(dy), Math.abs(dy + h * (k - 1))) > h / 2
        ) {
          regionRef.current = c;
          setRegion(c);
        }
      });
    },
    [paint, settle],
  );

  // Usable area: the viewport minus the floating panels on the left.
  const area = { x: insetLeft, w: Math.max(200, size.w - insetLeft) };

  const fitBox = useCallback(
    (x: number, y: number, w: number, h: number, maxZ = 1, minZ = 0.02) => {
      const z = Math.max(minZ, Math.min(maxZ, (area.w - 96) / w, (size.h - 160) / h));
      moveTo({ z, x: area.x + (area.w - w * z) / 2 - x * z, y: (size.h - h * z) / 2 - y * z + 20 });
    },
    [area.w, area.x, size.h, moveTo],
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
    moveTo({ z, x: area.x + 48 - r.x * z, y: 120 - top * z });
  }, [layout, area.w, area.x, size.h, fit, moveTo]);

  useEffect(() => {
    if (cam.z === 0 && size.w > 100) firstView();
  }, [cam.z, size.w, firstView]);

  const zoomAt = useCallback(
    (factor: number, px: number, py: number) => {
      const c = camRef.current;
      const z = clampZ(c.z * factor);
      const k = z / c.z;
      moveTo({ z, x: px - (px - c.x) * k, y: py - (py - c.y) * k });
    },
    [moveTo],
  );

  const cellOf = useCallback((c: CanvasCellRef) => layout.cells.find((x) => cellKey(x) === cellKey(c)), [layout]);

  useImperativeHandle(ref, () => ({
    fit,
    zoomBy: (f) => zoomAt(f, area.x + area.w / 2, size.h / 2),
    actualSize: () => zoomAt(1 / (camRef.current.z || 1), area.x + area.w / 2, size.h / 2),
    zoomToSelection: () => {
      const p = selected && cellOf(selected);
      if (p) fitBox(p.x, p.y, p.w, p.h, 1);
    },
    reveal: (c, zoomIn = false) => {
      const p = cellOf(c);
      if (!p) return;
      if (zoomIn) fitBox(p.x, p.y, p.w, p.h, 1);
      else {
        const { z } = camRef.current;
        moveTo({ z, x: area.x + area.w / 2 - (p.x + p.w / 2) * z, y: size.h / 2 - (p.y + p.h / 2) * z });
      }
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

  // Dot spotlight that follows the pointer and fades when it rests (Stitch).
  const { spotRef, move: moveSpot, hide: hideSpot } = useSpotlight(hostRef);

  // ---- Gestures ----------------------------------------------------------
  // Mouse: drag the background to pan (frames take their own clicks). Wheel:
  // pan; pinch / Ctrl / Cmd + wheel: zoom around the cursor. Touch: one finger
  // pans anywhere (with momentum), two fingers pinch-zoom around their
  // midpoint, a tap selects, a tap on the selection opens it full screen.
  type Gesture = {
    x: number;
    y: number;
    cx: number;
    cy: number;
    moved: boolean;
    touch: boolean;
    frameKey: string | null;
    pinch: null | { d0: number; z0: number; mx: number; my: number; cx: number; cy: number };
  };
  const drag = useRef<Gesture | null>(null);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const samples = useRef<Array<{ t: number; x: number; y: number }>>([]);
  const inertia = useRef(0);
  const pinched = useRef(false);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Smoothness: frame intervals during a gesture (p95 and long frames).
  const meter = useRef<{ last: number; gaps: number[]; raf: number } | null>(null);
  const beginGesture = useCallback(() => {
    if (active.current) return;
    active.current = true;
    // Frames sliding under a still pointer must not restyle on hover.
    if (worldRef.current) worldRef.current.style.pointerEvents = 'none';
    const m = { last: performance.now(), gaps: [] as number[], raf: 0 };
    const tick = (t: number) => {
      if (m.gaps.length < 6000) m.gaps.push(t - m.last);
      m.last = t;
      m.raf = requestAnimationFrame(tick);
    };
    m.raf = requestAnimationFrame(tick);
    meter.current = m;
  }, []);
  const endGesture = useCallback(
    (moved: boolean) => {
      if (!active.current) return;
      active.current = false;
      if (worldRef.current) worldRef.current.style.pointerEvents = '';
      const m = meter.current;
      meter.current = null;
      if (m) cancelAnimationFrame(m.raf);
      if (camRaf.current) cancelAnimationFrame(camRaf.current);
      camRaf.current = 0;
      settle();
      const gesture = pinched.current ? 'pinch' : 'pan';
      pinched.current = false;
      if (!m || !moved || m.gaps.length < 10) return;
      const s = [...m.gaps].sort((a, b) => a - b);
      const p95 = s[Math.floor(s.length * 0.95)]!;
      const longFrames = s.filter((g) => g > 50).length;
      const prof = profile();
      telemetry.duration('pan_frame', p95, {
        kind: 'p95',
        frames: s.length,
        long_frames: longFrames,
        live: 0,
        gesture,
        tier: prof.tier,
        touch: prof.touch,
      });
      notePan(p95, longFrames);
    },
    [settle],
  );
  const stopInertia = () => {
    if (inertia.current) cancelAnimationFrame(inertia.current);
    inertia.current = 0;
  };
  useEffect(
    () => () => {
      if (inertia.current) cancelAnimationFrame(inertia.current);
      if (camRaf.current) cancelAnimationFrame(camRaf.current);
      if (meter.current) cancelAnimationFrame(meter.current.raf);
      clearTimeout(wheelTimer.current);
    },
    [],
  );
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let rect: DOMRect | null = null;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // Measured once per gesture: a layout read per event is wasted work.
      if (!active.current || !rect) rect = el.getBoundingClientRect();
      if (inertia.current) cancelAnimationFrame(inertia.current);
      inertia.current = 0;
      beginGesture();
      if (e.ctrlKey || e.metaKey) {
        pinched.current = true;
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - rect.left, e.clientY - rect.top);
      } else {
        const c = camRef.current;
        moveTo({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY });
      }
      clearTimeout(wheelTimer.current);
      wheelTimer.current = setTimeout(() => {
        wheelTimer.current = undefined;
        if (!pts.current.size) endGesture(true);
      }, 160);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, moveTo, beginGesture, endGesture]);
  // Persist the camera and report the zoom only when it has settled:
  // localStorage is synchronous I/O and onZoom re-renders the whole App.
  useEffect(() => {
    if (cam.z <= 0) return;
    const t = setTimeout(() => {
      if (active.current) return;
      localStorage.setItem(camKey, JSON.stringify(cam));
      onZoom(cam.z);
    }, 120);
    return () => clearTimeout(t);
  }, [cam, camKey, onZoom]);
  const pinchOf = () => {
    const [a, b] = [...pts.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
    return { d: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };
  const localPoint = (e: { clientX: number; clientY: number }) => {
    const r = hostRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  const onPointerDown = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement;
    const isTouch = e.pointerType !== 'mouse';
    if (t.closest('[data-chrome]')) return;
    const frameEl = t.closest<HTMLElement>('[data-frame]');
    if (frameEl && !isTouch) return;
    stopInertia();
    const p = localPoint(e);
    pts.current.set(e.pointerId, p);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (pts.current.size === 1) {
      samples.current = [{ t: performance.now(), x: e.clientX, y: e.clientY }];
      drag.current = {
        x: e.clientX,
        y: e.clientY,
        cx: camRef.current.x,
        cy: camRef.current.y,
        moved: false,
        touch: isTouch,
        frameKey: frameEl?.dataset.key ?? null,
        pinch: null,
      };
      beginGesture();
    } else if (pts.current.size === 2 && drag.current) {
      const q = pinchOf();
      const c = camRef.current;
      drag.current.moved = true;
      drag.current.pinch = { d0: q.d, z0: c.z, mx: q.mx, my: q.my, cx: c.x, cy: c.y };
      pinched.current = true;
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') moveSpot(e);
    const d = drag.current;
    if (!d || !pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, localPoint(e));
    if (d.pinch && pts.current.size >= 2) {
      const q = pinchOf();
      const pz = d.pinch;
      const z = clampZ((pz.z0 * q.d) / pz.d0);
      // Keep the canvas point under the first midpoint under the fingers.
      const wx = (pz.mx - pz.cx) / pz.z0;
      const wy = (pz.my - pz.cy) / pz.z0;
      moveTo({ z, x: q.mx - wx * z, y: q.my - wy * z });
      return;
    }
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > (d.touch ? 8 : 3)) d.moved = true;
    if (!d.moved) return;
    const now = performance.now();
    samples.current.push({ t: now, x: e.clientX, y: e.clientY });
    while (samples.current.length > 2 && now - samples.current[0]!.t > 100) samples.current.shift();
    moveTo({ z: camRef.current.z, x: d.cx + e.clientX - d.x, y: d.cy + e.clientY - d.y });
  };
  const glide = (vx: number, vy: number) => {
    // Momentum like a scroll view: v·0.998^ms, stop below 0.02 px/ms.
    let last = performance.now();
    const step = (t: number) => {
      const dt = Math.min(32, t - last);
      last = t;
      const k = 0.998 ** dt;
      const dx = (vx * (k - 1)) / Math.log(0.998);
      const dy = (vy * (k - 1)) / Math.log(0.998);
      vx *= k;
      vy *= k;
      // Soft bounds: momentum stops before the boards leave the screen.
      const c = camRef.current;
      const m = 96;
      const tx = c.x + dx;
      const ty = c.y + dy;
      // Keep at least `m` px of the frames themselves on screen.
      const b = frameBounds;
      const x = Math.min(size.w - m - b.x0 * c.z, Math.max(m - b.x1 * c.z, tx));
      const y = Math.min(size.h - m - b.y0 * c.z, Math.max(m - b.y1 * c.z, ty));
      const hitEdge = x !== tx || y !== ty;
      moveTo({ ...c, x, y });
      if (!hitEdge && Math.hypot(vx, vy) > 0.02) inertia.current = requestAnimationFrame(step);
      else {
        inertia.current = 0;
        endGesture(true);
      }
    };
    inertia.current = requestAnimationFrame(step);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!pts.current.delete(e.pointerId) || !d) return;
    if (pts.current.size === 1) {
      // Pinch → pan with the remaining finger, from where things are now.
      const [rest] = [...pts.current.values()] as [{ x: number; y: number }];
      const r = hostRef.current?.getBoundingClientRect();
      d.pinch = null;
      d.x = rest.x + (r?.left ?? 0);
      d.y = rest.y + (r?.top ?? 0);
      const now = camRef.current;
      d.cx = now.x;
      d.cy = now.y;
      samples.current = [];
      return;
    }
    if (pts.current.size > 0) return;
    drag.current = null;
    if (!d.moved) {
      if (d.touch && d.frameKey) {
        const cell = layout.cells.find((x) => cellKey(x) === d.frameKey);
        if (cell && selected && d.frameKey === cellKey(selected)) onFullscreen(cell);
        else if (cell) onSelect(cell);
      } else onSelect(null); // a tap/click on empty canvas clears the selection
    } else if (d.touch && e.type !== 'pointercancel') {
      const s = samples.current;
      const a = s[0];
      const b = s[s.length - 1];
      if (a && b && b.t > a.t && performance.now() - b.t < 60) {
        const vx = (b.x - a.x) / (b.t - a.t);
        const vy = (b.y - a.y) / (b.t - a.t);
        const m = Math.hypot(vx, vy);
        const cap = m > 4 ? 4 / m : 1;
        if (m > 0.15) {
          glide(vx * cap, vy * cap);
          return;
        }
      }
    }
    if (!wheelTimer.current) endGesture(d.moved);
  };

  // ---- Frames ------------------------------------------------------------
  const { status, setVisible } = useSnapshots(review, scheme, active);
  const selKey = selected ? cellKey(selected) : null;
  const named = useMemo(
    () => layout.cells.map((p) => ({ p, key: cellKey(p), name: snapshotName(p.storyId, p.device, scheme) })),
    [layout, scheme],
  );
  // Only frames within one viewport of the screen are mounted.
  const mounted = useMemo(() => {
    const { x, y, z } = region;
    if (z <= 0) return [];
    return named.filter(({ p }) => {
      const sx = x + p.x * z;
      const sy = y + p.y * z;
      return sx + p.w * z > -size.w && sy + p.h * z > -size.h && sx < 2 * size.w && sy < 2 * size.h;
    });
  }, [named, region, size]);
  // The settled camera decides what is captured first and which images are larger.
  const tiers = useMemo(() => {
    const out = new Map<string, SnapshotTier>();
    if (cam.z <= 0) return out;
    const dpr = window.devicePixelRatio || 1;
    const near = named
      .map(({ p, key }) => {
        const sx = cam.x + p.x * cam.z;
        const sy = cam.y + p.y * cam.z;
        const sw = p.w * cam.z;
        const sh = p.h * cam.z;
        return {
          key,
          px: Math.max(p.vw, p.vh) * cam.z * dpr,
          visible: sx + sw > 0 && sy + sh > 0 && sx < size.w && sy < size.h,
          distance: Math.hypot(sx + sw / 2 - size.w / 2, sy + sh / 2 - size.h / 2),
        };
      })
      .filter((c) => c.visible)
      .sort((a, b) => a.distance - b.distance);
    let large = 0;
    for (const c of near) {
      const tier = c.px <= SNAPSHOT_EDGE.s ? 's' : c.px <= SNAPSHOT_EDGE.m ? 'm' : 'l';
      out.set(c.key, tier !== 's' && ++large > MAX_LARGE ? 's' : tier);
    }
    return out;
  }, [named, cam, size]);
  useEffect(() => {
    if (tiers.size) setVisible(named.flatMap(({ key, name }) => (name && tiers.has(key) ? [name] : [])));
  }, [tiers, named, setVisible]);
  const base = review.captureKey ? `/api/snapshots/${review.id}/${review.captureKey}/` : null;
  const total = useMemo(() => new Set(named.map((c) => c.name)).size, [named]);

  const handlers = useRef({ onSelect, onFullscreen, selKey });
  handlers.current = { onSelect, onFullscreen, selKey };
  const clickFrame = useCallback((p: Placed) => {
    if (handlers.current.selKey !== cellKey(p)) handlers.current.onSelect(p);
  }, []);
  const openFrame = useCallback((p: Placed) => handlers.current.onFullscreen(p), []);

  const sel = selected ? cellOf(selected) : undefined;
  // Children of the label layer: anchored at a world point, drawn at screen size.
  const anchored = (x: number, y: number) =>
    ({ position: 'absolute', left: x, top: y, transform: 'scale(var(--iz))', transformOrigin: '0 0' }) as const;

  return (
    <Box
      ref={hostRef}
      data-review-canvas
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={hideSpot}
      sx={{
        position: 'absolute',
        inset: 0,
        overflow: 'clip',
        contain: 'strict',
        bgcolor: tokens.canvas,
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
        // The canvas owns every touch gesture (no browser pan or zoom).
        touchAction: 'none',
      }}
    >
      {/* Dot grid + pointer spotlight */}
      <Box ref={dotsRef} sx={dotsSx}>
        <DotLayers spotRef={spotRef} />
      </Box>
      <Box
        ref={worldRef}
        data-world
        sx={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0' }}
        style={{ width: layout.width, height: layout.height }}
      >
        {mounted.map(({ p, key, name }) => (
          <Frame
            key={key}
            p={p}
            base={base && name ? `${base}${encodeURIComponent(name)}` : null}
            tier={tiers.get(key) ?? 's'}
            status={name ? status.get(name) : undefined}
            selected={key === selKey}
            onClick={clickFrame}
            onOpen={openFrame}
          />
        ))}
      </Box>

      {/* Labels and the selection toolbar: moved with the world, sized for the screen */}
      <Box
        ref={labelsRef}
        sx={{
          position: 'absolute',
          left: 0,
          top: 0,
          transformOrigin: '0 0',
          pointerEvents: 'none',
          '&[data-detail="none"] [data-row], &:not([data-detail="all"]) [data-label], &:not([data-detail="all"]) [data-question]':
            { display: 'none' },
          '&[data-detail="rows"] [data-row-title]': { fontSize: 12 },
        }}
      >
        {layout.rows.map((r) => {
          const first = layout.cells.find((c) => c.boardKey === r.boardKey);
          if (!first) return null;
          return (
            <Box key={r.boardKey} data-row style={anchored(r.x, first.y)}>
              <Box sx={{ position: 'absolute', left: 0, bottom: LABEL_PX + 10, whiteSpace: 'nowrap' }}>
                <Typography data-row-title sx={{ fontSize: 15, fontWeight: 600, color: tokens.text, lineHeight: 1.3 }}>
                  {r.title.replace(/^Drafts\//, '')}
                </Typography>
                {r.question && (
                  <Typography data-question sx={{ fontSize: 12.5, color: tokens.textMuted, lineHeight: 1.4 }}>
                    {r.question}
                  </Typography>
                )}
              </Box>
            </Box>
          );
        })}
        {mounted.map(({ p, key }) => (
          <Box key={key} data-label style={anchored(p.x, p.y)}>
            <Box
              sx={{
                position: 'absolute',
                left: 0,
                bottom: 6,
                display: 'flex',
                alignItems: 'center',
                gap: 0.75,
                height: LABEL_PX,
                overflow: 'hidden',
              }}
              style={{ width: `calc(var(--z) * ${p.w}px)` }}
            >
              <DeviceIcon kind={p.dev.kind} />
              <Typography noWrap sx={{ fontSize: 12.5, color: tokens.textSecondary, minWidth: 0 }}>
                {p.variantName}
              </Typography>
            </Box>
          </Box>
        ))}
        {sel && (
          <Box style={anchored(sel.x + sel.w, sel.y)}>
            <Box data-chrome sx={{ position: 'absolute', right: 0, bottom: LABEL_PX + 10, pointerEvents: 'auto' }}>
              <FrameToolbar onFullscreen={() => onFullscreen(sel)} onNewTab={() => onNewTab(sel)} />
            </Box>
          </Box>
        )}
      </Box>
      {base && status.size < total && (
        <Typography
          role="status"
          sx={{
            position: 'absolute',
            left: '50%',
            bottom: 'calc(24px + var(--sab))',
            transform: 'translateX(-50%)',
            px: 1.5,
            py: 0.5,
            borderRadius: 999,
            fontSize: 12.5,
            bgcolor: tokens.frameBg,
            color: tokens.textSecondary,
            border: `1px solid ${tokens.divider}`,
            pointerEvents: 'none',
          }}
        >
          {`Preparing previews: ${status.size} of ${total}`}
        </Typography>
      )}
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
