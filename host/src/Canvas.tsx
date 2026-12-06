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
import { notePan, profile } from './capability';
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
  /** Live app frames allowed at once (capability tier). */
  maxLive: number;
  /**
   * Touch screen: the canvas is an overview (frames are view-only so fingers
   * always pan and pinch); tapping the selected frame opens it full screen,
   * where the app is interactive.
   */
  touch: boolean;
}

export function DeviceIcon({ kind }: { kind: ManifestDevice['kind'] }) {
  const sx = { fontSize: 14, color: tokens.textMuted };
  if (kind === 'desktop') return <DesktopMacOutlinedIcon sx={sx} />;
  if (kind === 'tablet') return <TabletMacOutlinedIcon sx={sx} />;
  return <PhoneIphoneOutlinedIcon sx={sx} />;
}

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas(
  { review, devices, selected, snapshotVersion, insetLeft, onSelect, onFullscreen, onNewTab, onZoom, maxLive, touch },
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

  // Pointer input. Mouse: drag the background to pan (frames take their own
  // clicks). Touch: one finger pans anywhere outside the live selected app
  // (with momentum), two fingers pinch-zoom around their midpoint, a tap
  // selects, a double tap opens full screen.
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
    const p95 = s[Math.floor(s.length * 0.95)]!;
    const longFrames = s.filter((g) => g > 50).length;
    const prof = profile();
    telemetry.duration('pan_frame', p95, {
      kind: 'p95',
      frames: s.length,
      long_frames: longFrames,
      live: live.size,
      gesture: pinched.current ? 'pinch' : 'pan',
      tier: prof.tier,
      touch: prof.touch,
    });
    pinched.current = false;
    notePan(p95, longFrames);
  };
  // Pointer events can arrive at 120 Hz+ on phones; render the camera at
  // most once per animation frame.
  const pendingCam = useRef<Camera | null>(null);
  const camRaf = useRef(0);
  const scheduleCam = (next: Camera) => {
    pendingCam.current = next;
    if (camRaf.current) return;
    camRaf.current = requestAnimationFrame(() => {
      camRaf.current = 0;
      const c = pendingCam.current;
      pendingCam.current = null;
      if (c) setCam(c);
    });
  };
  // While a gesture runs the world layer is composited (no re-raster per
  // frame); it is re-rasterized crisply when the gesture ends.
  const [moving, setMoving] = useState(false);
  // Persist the camera and report the zoom only when a gesture is over:
  // localStorage is synchronous I/O and onZoom re-renders the whole App, both
  // too expensive per frame on a phone.
  useEffect(() => {
    if (cam.z <= 0 || moving) return;
    const t = setTimeout(() => {
      localStorage.setItem(camKey, JSON.stringify(cam));
      onZoom(cam.z);
    }, 120);
    return () => clearTimeout(t);
  }, [cam, camKey, onZoom, moving]);
  const pinched = useRef(false);
  const stopInertia = () => {
    if (inertia.current) cancelAnimationFrame(inertia.current);
    inertia.current = 0;
  };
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
        cx: cam.x,
        cy: cam.y,
        moved: false,
        touch: isTouch,
        frameKey: frameEl?.dataset.key ?? null,
        pinch: null,
      };
      startFrameMeter();
      setMoving(true);
    } else if (pts.current.size === 2 && drag.current) {
      const q = pinchOf();
      drag.current.moved = true;
      drag.current.pinch = { d0: q.d, z0: cam.z, mx: q.mx, my: q.my, cx: cam.x, cy: cam.y };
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
      const z = Math.min(2, Math.max(0.02, (pz.z0 * q.d) / pz.d0));
      // Keep the canvas point under the first midpoint under the fingers.
      const wx = (pz.mx - pz.cx) / pz.z0;
      const wy = (pz.my - pz.cy) / pz.z0;
      scheduleCam({ z, x: q.mx - wx * z, y: q.my - wy * z });
      return;
    }
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > (d.touch ? 8 : 3)) d.moved = true;
    if (!d.moved) return;
    const now = performance.now();
    samples.current.push({ t: now, x: e.clientX, y: e.clientY });
    while (samples.current.length > 2 && now - samples.current[0]!.t > 100) samples.current.shift();
    scheduleCam({ ...(pendingCam.current ?? camRef.current), x: d.cx + e.clientX - d.x, y: d.cy + e.clientY - d.y });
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
      // (Computed from the last rendered camera: setState updaters run later.)
      const c = camRef.current;
      const m = 96;
      const tx = c.x + dx;
      const ty = c.y + dy;
      // Keep at least `m` px of the frames themselves on screen.
      const b = frameBounds;
      const x = Math.min(size.w - m - b.x0 * c.z, Math.max(m - b.x1 * c.z, tx));
      const y = Math.min(size.h - m - b.y0 * c.z, Math.max(m - b.y1 * c.z, ty));
      const hitEdge = x !== tx || y !== ty;
      camRef.current = { ...c, x, y };
      setCam(camRef.current);
      if (!hitEdge && Math.hypot(vx, vy) > 0.02) inertia.current = requestAnimationFrame(step);
      else {
        inertia.current = 0;
        setMoving(false);
        setDragEnded((n) => n + 1);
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
      const now = pendingCam.current ?? camRef.current;
      d.cx = now.x;
      d.cy = now.y;
      samples.current = [];
      return;
    }
    if (pts.current.size > 0) return;
    drag.current = null;
    if (pendingCam.current) {
      cancelAnimationFrame(camRaf.current);
      camRaf.current = 0;
      camRef.current = pendingCam.current;
      setCam(pendingCam.current);
      pendingCam.current = null;
    }
    stopFrameMeter(d.moved);
    if (!d.moved) {
      if (d.touch && d.frameKey) {
        const cell = layout.cells.find((x) => cellKey(x) === d.frameKey);
        if (cell && d.frameKey === selKey) onFullscreen(cell);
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
    setMoving(false);
    setDragEnded((n) => n + 1);
  };
  useEffect(
    () => () => {
      if (inertia.current) cancelAnimationFrame(inertia.current);
    },
    [],
  );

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
      if (drag.current || inertia.current) return;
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
        for (const x of eligible) if (prev.has(x.key) && next.size < maxLive) next.add(x.key);
        for (const x of eligible) if (next.size < maxLive) next.add(x.key);
        const same = next.size === prev.size && [...next].every((k) => prev.has(k));
        return same ? prev : next;
      });
    }, 150);
    return () => clearTimeout(t);
  }, [layout, cam, size, review.storybook, dragEnded, selKey, maxLive]);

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

  // Reload live canvas frames automatically whenever `/sbr-build.json` changes buildId.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset load state on build change.
  useEffect(() => {
    setLoaded(new Set());
    frameStart.current.clear();
  }, [review.buildId]);

  // Frames only re-render when something about them changes: panning moves
  // the world layer alone (the camera's x/y are not inputs here).
  // Frozen during gestures: cells (outline widths, skeleton spinner) re-render
  // once when the gesture ends instead of on every pinch frame.
  const stillZ = useRef(cam.z);
  if (!moving) stillZ.current = cam.z;
  const zoomZ = stillZ.current;
  const hideLive = moving && touch;
  const cellsView = useMemo(
    () =>
      layout.cells.map((p) => {
        const key = cellKey(p);
        const isSel = key === selKey;
        const isLive = live.has(key);
        const mobile = p.dev.kind !== 'desktop';
        const name = snapshotName(p.storyId, p.device, scheme);
        const src =
          name && review.buildId
            ? `/api/snapshots/${review.id}/${review.buildId}/${encodeURIComponent(name)}?v=${snapshotVersion[`${p.storyId}|${p.device}|${scheme}`] ?? 0}`
            : null;
        const line = 1 / zoomZ;
        return (
          <Box
            key={key}
            data-frame
            data-key={key}
            onClick={(e) => {
              e.stopPropagation();
              if (!isSel) onSelect(p);
            }}
            onDoubleClick={() => onFullscreen(p)}
            // Zoom-dependent widths inline (see the world layer note).
            style={{ outlineWidth: isSel ? 2 * line : line, outlineOffset: isSel ? 2 * line : 0 }}
            sx={{
              position: 'absolute',
              left: p.x,
              top: p.y,
              width: p.w,
              height: p.h,
              borderRadius: mobile ? '18px' : '8px',
              overflow: 'hidden',
              bgcolor: tokens.frameBg,
              outlineStyle: 'solid',
              outlineColor: isSel ? tokens.primary : tokens.divider,
              boxShadow: '0 12px 40px rgba(0,0,0,0.18)',
              transition: 'outline-color 120ms ease',
              cursor: isSel ? 'auto' : 'pointer',
              '&:hover': isSel ? undefined : { outlineColor: tokens.textMuted },
            }}
          >
            {!loaded.has(key) && !shotLoaded.has(key) && <FrameSkeleton zoom={zoomZ} />}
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
                key={`${key}:${review.buildId ?? ''}`}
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
                inert={!isSel || touch}
                tabIndex={isSel && !touch ? 0 : -1}
                style={{
                  position: 'absolute',
                  left: p.vx,
                  top: p.vy,
                  width: p.vw,
                  height: p.vh,
                  border: 0,
                  pointerEvents: isSel && !touch ? 'auto' : 'none',
                  opacity: loaded.has(key) ? 1 : 0,
                  // Touch gestures: show the snapshot instead of re-rastering a
                  // scaled live app every frame (the app stays loaded).
                  visibility: hideLive && shotLoaded.has(key) ? 'hidden' : 'visible',
                  transition: 'opacity 200ms ease',
                }}
              />
            )}
          </Box>
        );
      }),
    [
      layout,
      selKey,
      live,
      loaded,
      shotLoaded,
      scheme,
      review,
      snapshotVersion,
      zoomZ,
      touch,
      hideLive,
      onSelect,
      onFullscreen,
    ],
  );

  const sel = selected ? cellOf(selected) : undefined;
  const dotSize = 24 * Math.max(0.5, Math.min(1.5, cam.z * 2));

  return (
    <Box
      ref={hostRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={hideSpot}
      sx={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        bgcolor: tokens.canvas,
        cursor: drag.current ? 'grabbing' : 'default',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
        // The canvas owns every touch gesture (no browser pan or zoom).
        touchAction: 'none',
      }}
    >
      {/* Dot grid + pointer spotlight */}
      <DotLayers size={dotSize} x={cam.x} y={cam.y} spotRef={spotRef} />
      {/* Per-frame values go in inline style: an sx value per frame would make
          emotion insert a new CSS rule each frame (document-wide style
          recalc, ever-growing stylesheet). */}
      <Box
        sx={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0' }}
        style={{
          width: layout.width,
          height: layout.height,
          transform: `translate3d(${cam.x}px, ${cam.y}px, 0) scale(${cam.z})`,
          willChange: moving ? 'transform' : 'auto',
        }}
      >
        {cellsView}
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
                sx={{ position: 'absolute', left: 0, top: 0, whiteSpace: 'nowrap' }}
                style={{ transform: `translate3d(${cam.x + r.x * cam.z}px, ${top}px, 0) translateY(-100%)` }}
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
                style={{
                  width: w,
                  transform: `translate3d(${cam.x + p.x * cam.z}px, ${cam.y + p.y * cam.z - 6}px, 0) translateY(-100%)`,
                }}
                sx={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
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
            sx={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'auto' }}
            style={{
              transform: `translate3d(${cam.x + (sel.x + sel.w) * cam.z}px, ${cam.y + sel.y * cam.z - 10 - (cam.z >= 0.14 ? LABEL_PX : 0)}px, 0) translate(-100%, -100%)`,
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
