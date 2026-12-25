// Semantic positions are in world coordinates. Camera gestures never write
// the sidecar; only a finished explicit layout drag submits one mutation.
import { Box, Typography } from '@mui/material';
import {
  forwardRef,
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { BootEnvironment } from '../../../packages/construct-core/src/identity';
import { canonicalJson } from '../../../packages/construct-core/src/identity';
import type { LayoutKey } from '../../../packages/construct-core/src/layout-contract';
import { layoutPositions } from '../../../packages/construct-core/src/layout-view';
import type { IndexedMember, PublicCanvas } from '../../../packages/construct-core/src/registry-contract';
import { frameGeometry } from '../../../packages/device-catalogue/src';
import { DotLayers, useSpotlight } from '../Backdrop';
import { DeviceIcon } from '../Canvas';
import { FrameToolbar } from '../Chrome';
import { notePan } from '../capability';
import { DockButton } from '../Dock';
import { tokens } from '../tokens';
import { comparisonKey } from './comparison';

type Point = { x: number; y: number };
type Camera = Point & { z: number };
type Position = Point & { key: LayoutKey };
export interface VisibleMember {
  id: string;
  distance: number;
  visible: boolean;
  screenWidth: number;
}
export interface SurfaceHandle {
  fit(): void;
  zoomBy(factor: number): void;
  actual(): void;
  selection(): void;
}
export interface LayoutDrag {
  key: LayoutKey;
  x: number;
  y: number;
  semanticRevision: string;
  layoutRevision: string;
}
interface Props {
  gesture: RefObject<boolean>;
  poolRoot: RefObject<HTMLDivElement | null>;
  previewKey(member: IndexedMember): string;
  previewEntry(member: IndexedMember): unknown;
  connecting(member: IndexedMember): boolean;
  liveGroup: string | null;
  liveIds: Set<string>;
  compare(member: IndexedMember | null): void;
  canvas: PublicCanvas;
  selected: string | null;
  writable: boolean;
  boot(member: IndexedMember): BootEnvironment;
  render(member: IndexedMember, zoom: number): ReactNode;
  placeholder(member: IndexedMember): boolean;
  select(id: string): void;
  focus(id: string): void;
  page(id: string): void;
  moveLayout(edit: LayoutDrag): Promise<void>;
  onZoom(z: number): void;
  onGesture(active: boolean): void;
  onVisible(members: VisibleMember[]): void;
  onGeometry?(): void;
  comparisonStatus?(member: IndexedMember): string | undefined;
  scrollStatus?(member: IndexedMember): string;
}
const empty = { version: 1 as const, positions: [] };
const clamp = (z: number) => Math.min(2, Math.max(0.02, z));
const Member = memo(
  function Member({ draw }: { signature: string; entry: unknown; draw(): ReactNode }) {
    return draw();
  },
  (a, b) => a.signature === b.signature && a.entry === b.entry,
);

const Surface = forwardRef<SurfaceHandle, Props>(function CanvasSurface(
  {
    poolRoot,
    previewKey,
    previewEntry,
    connecting,
    liveGroup,
    liveIds,
    compare,
    canvas,
    selected,
    writable,
    boot,
    render,
    placeholder,
    select,
    focus,
    page,
    moveLayout,
    onZoom,
    onGesture,
    onVisible,
    onGeometry,
    comparisonStatus,
    scrollStatus,
  },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const camKey = `construct-camera:${canvas.id}`;
  const [camera, setCamera] = useState<Camera>(() => {
    try {
      const c = JSON.parse(localStorage.getItem(camKey) ?? 'null') as Camera;
      if (c && [c.x, c.y, c.z].every(Number.isFinite) && c.z > 0) return { ...c, z: clamp(c.z) };
    } catch {}
    return { x: 80, y: 140, z: 0.45 };
  });
  const cameraRef = useRef(camera);
  const world = useRef<HTMLDivElement>(null),
    dots = useRef<HTMLDivElement>(null);
  const [region, setRegion] = useState(camera);
  const lastRegion = useRef(camera);
  const viewport = useRef({ w: 1200, h: 800 });
  const gridStep = useRef(0);
  const paint = useCallback(
    (c: Camera, settled = false) => {
      const transform = `translate3d(${c.x}px,${c.y}px,0) scale(${c.z})`;
      if (world.current) world.current.style.transform = transform;
      if (poolRoot.current) poolRoot.current.style.transform = transform;
      const step = Math.max(10, 24 * c.z);
      if (dots.current) {
        // Keep the rasterized tile through small zoom increments. Scale up
        // from a smaller grid so the layer always covers the viewport.
        if (settled || step < gridStep.current || step > gridStep.current * 1.25) {
          gridStep.current = settled ? step : Math.max(10, step / 1.12);
          dots.current.style.setProperty('--grid', `${gridStep.current}px`);
        }
        dots.current.style.transform = `translate3d(${c.x % step}px,${c.y % step}px,0) scale(${step / gridStep.current})`;
      }
    },
    [poolRoot],
  );
  useLayoutEffect(() => {
    paint(cameraRef.current, true);
    const root = poolRoot.current;
    return () => {
      if (root) root.style.transform = '';
    };
  }, [paint, poolRoot]);
  const [size, setSize] = useState(viewport.current);
  const [dragPosition, setDragPosition] = useState<Position | null>(null);
  const positions = useMemo(
    () =>
      layoutPositions(
        canvas,
        canvas.layout.state === 'invalid' ? (canvas.lastGoodLayout ?? empty) : canvas.layout.document,
        (member) => {
          const b = boot(member);
          return frameGeometry(b.device, b.orientation, b.shell, b.viewport.dpr).geometry.screen;
        },
      ),
    [canvas, boot],
  );
  const positionMap = useMemo(() => new Map(positions.map((p) => [canonicalJson(p.key), p])), [positions]);
  const position = (key: LayoutKey): Position => {
    if (dragPosition && canonicalJson(dragPosition.key) === canonicalJson(key)) return dragPosition;
    return positionMap.get(canonicalJson(key)) ?? { key, x: 0, y: 0 };
  };
  const cells = canvas.members.map((member) => {
    const b = boot(member),
      g = frameGeometry(b.device, b.orientation, b.shell, b.viewport.dpr),
      section = position(['section', member.key[1]]),
      p = position(member.key);
    return {
      member,
      boot: b,
      geometry: g,
      world: { x: section.x + p.x, y: section.y + p.y },
      local: p,
      w: g.geometry.screen.width,
      h: g.geometry.screen.height,
    };
  });
  const bounds = useMemo(() => {
    const all = cells;
    return all.length
      ? {
          x: Math.min(...all.map((c) => c.world.x)),
          y: Math.min(...all.map((c) => c.world.y)),
          right: Math.max(...all.map((c) => c.world.x + c.w)),
          bottom: Math.max(...all.map((c) => c.world.y + c.h)),
        }
      : { x: 0, y: 0, right: 800, bottom: 600 };
  }, [cells]);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => {
      viewport.current = { w: el.clientWidth, h: el.clientHeight };
      setSize(viewport.current);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const raf = useRef(0),
    active = useRef(false);
  const scheduleCamera = useCallback(
    (c: Camera) => {
      cameraRef.current = c;
      if (raf.current) return;
      raf.current = requestAnimationFrame(() => {
        raf.current = 0;
        const next = cameraRef.current;
        paint(next, !active.current);
        const { w, h } = viewport.current;
        const prior = lastRegion.current;
        const k = next.z / prior.z;
        const dx = next.x - prior.x * k,
          dy = next.y - prior.y * k;
        if (
          !active.current ||
          Math.max(Math.abs(dx), Math.abs(dx + w * (k - 1))) > w / 2 ||
          Math.max(Math.abs(dy), Math.abs(dy + h * (k - 1))) > h / 2
        ) {
          lastRegion.current = next;
          setRegion(next);
        }
        if (!active.current) setCamera(next);
      });
    },
    [paint],
  );
  const fitBox = (x: number, y: number, w: number, h: number) => {
    const z = clamp(Math.min(1, (size.w - 96) / Math.max(1, w), (size.h - 160) / Math.max(1, h)));
    scheduleCamera({ z, x: (size.w - w * z) / 2 - x * z, y: (size.h - h * z) / 2 - y * z + 20 });
  };
  const zoomAt = useCallback(
    (factor: number, x: number, y: number) => {
      const c = cameraRef.current;
      const z = clamp(c.z * factor),
        k = z / c.z;
      scheduleCamera({ z, x: x - (x - c.x) * k, y: y - (y - c.y) * k });
    },
    [scheduleCamera],
  );
  useImperativeHandle(ref, () => ({
    fit: () => fitBox(bounds.x, bounds.y, bounds.right - bounds.x, bounds.bottom - bounds.y),
    zoomBy: (factor) => zoomAt(factor, size.w / 2, size.h / 2),
    actual: () => zoomAt(1 / cameraRef.current.z, size.w / 2, size.h / 2),
    selection: () => {
      const c = cells.find((c) => c.member.id === selected);
      if (c) fitBox(c.world.x, c.world.y, c.w, c.h);
    },
  }));
  const points = useRef(new Map<number, Point>()),
    gesture = useRef<{
      base: Camera;
      start: Point;
      moved: boolean;
      tap?: string;
      pinch?: { distance: number; mid: Point };
    } | null>(null);
  const noClickUntil = useRef(0),
    lastTap = useRef<{ id: string; at: number } | null>(null);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const meter = useRef<{ raf: number; last: number; gaps: number[] } | null>(null);
  const startGesture = useCallback(() => {
    if (active.current) return;
    active.current = true;
    onGesture(true);
    const m = { raf: 0, last: performance.now(), gaps: [] as number[] };
    const tick = (time: number) => {
      if (m.gaps.length < 6000) m.gaps.push(time - m.last);
      m.last = time;
      m.raf = requestAnimationFrame(tick);
    };
    m.raf = requestAnimationFrame(tick);
    meter.current = m;
  }, [onGesture]);
  const endGesture = useCallback(() => {
    if (!active.current) return;
    active.current = false;
    paint(cameraRef.current, true);
    setCamera(cameraRef.current);
    setRegion(cameraRef.current);
    lastRegion.current = cameraRef.current;
    onGesture(false);
    const m = meter.current;
    meter.current = null;
    if (m) {
      cancelAnimationFrame(m.raf);
      if (m.gaps.length >= 10) {
        const gaps = [...m.gaps].sort((a, b) => a - b);
        notePan(gaps[Math.floor(gaps.length * 0.95)]!, gaps.filter((g) => g > 50).length);
      }
    }
  }, [onGesture, paint]);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest('[data-chrome]')) return;
      event.preventDefault();
      startGesture();
      if (event.ctrlKey || event.metaKey) zoomAt(Math.exp(-event.deltaY * 0.01), event.clientX, event.clientY);
      else {
        const c = cameraRef.current;
        scheduleCamera({ ...c, x: c.x - event.deltaX, y: c.y - event.deltaY });
      }
      if (wheelTimer.current) clearTimeout(wheelTimer.current);
      wheelTimer.current = setTimeout(() => {
        wheelTimer.current = undefined;
        if (!points.current.size) endGesture();
      }, 160);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [startGesture, endGesture, zoomAt, scheduleCamera]);
  useEffect(
    () => () => {
      if (wheelTimer.current) clearTimeout(wheelTimer.current);
      if (raf.current) cancelAnimationFrame(raf.current);
      if (meter.current) cancelAnimationFrame(meter.current.raf);
      if (active.current) onGesture(false);
    },
    [onGesture],
  );
  useEffect(() => {
    if (active.current) return;
    onZoom(camera.z);
    try {
      localStorage.setItem(camKey, JSON.stringify(camera));
    } catch {}
  }, [camera, camKey, onZoom]);
  // The pool only receives settled priorities; the gesture flag itself
  // changes synchronously at pointer/wheel admission.
  const visible = cells.map((c) => {
    const x = c.world.x * camera.z + camera.x,
      y = c.world.y * camera.z + camera.y,
      w = c.w * camera.z,
      h = c.h * camera.z;
    return {
      id: c.member.id,
      distance: Math.hypot(x + w / 2 - size.w / 2, y + h / 2 - size.h / 2),
      visible: x + w > 0 && y + h > 0 && x < size.w && y < size.h,
      screenWidth: w,
    };
  });
  const visibleJson = JSON.stringify(visible);
  useLayoutEffect(() => {
    if (!active.current) onGeometry?.();
  });
  useEffect(() => {
    if (!active.current) onVisible(JSON.parse(visibleJson));
  }, [visibleJson, onVisible]);
  // The surface fills the fixed, inset-zero document. Pointer and wheel
  // coordinates are already local, even while the world is transformed.
  const local = (e: React.PointerEvent) => {
    return { x: e.clientX, y: e.clientY };
  };
  const pinch = () => {
    const [a, b] = [...points.current.values()];
    return {
      distance: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)),
      mid: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 },
    };
  };
  const down = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement;
    if (
      target.closest('[data-chrome]') ||
      target.closest('[data-layout-handle]') ||
      (e.pointerType === 'mouse' && target.closest('[data-canvas-member]'))
    )
      return;
    points.current.set(e.pointerId, local(e));
    e.currentTarget.setPointerCapture(e.pointerId);
    startGesture();
    if (points.current.size === 1)
      gesture.current = {
        base: cameraRef.current,
        start: local(e),
        moved: false,
        ...(e.pointerType !== 'mouse'
          ? { tap: target.closest<HTMLElement>('[data-canvas-member]')?.dataset.canvasMember }
          : {}),
      };
    else if (points.current.size === 2)
      gesture.current = { base: cameraRef.current, start: local(e), moved: true, pinch: pinch() };
  };
  const pan = (e: React.PointerEvent) => {
    if (!points.current.has(e.pointerId) || !gesture.current) return;
    const p = local(e);
    points.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g.moved && Math.hypot(p.x - g.start.x, p.y - g.start.y) > 4) g.moved = true;
    if (!g.moved) return;
    if (g.pinch && points.current.size >= 2) {
      const q = pinch(),
        z = clamp((g.base.z * q.distance) / g.pinch.distance),
        k = z / g.base.z;
      scheduleCamera({ z, x: q.mid.x - (g.pinch.mid.x - g.base.x) * k, y: q.mid.y - (g.pinch.mid.y - g.base.y) * k });
    } else scheduleCamera({ ...g.base, x: g.base.x + p.x - g.start.x, y: g.base.y + p.y - g.start.y });
  };
  const up = (e: React.PointerEvent, cancel = false) => {
    if (!points.current.delete(e.pointerId)) return;
    if (points.current.size === 1)
      gesture.current = {
        base: cameraRef.current,
        start: [...points.current.values()][0]!,
        moved: true,
      };
    else if (!points.current.size) {
      const g = gesture.current;
      gesture.current = null;
      if (g?.moved) noClickUntil.current = performance.now() + 250;
      else if (!cancel && g?.tap) {
        const last = lastTap.current;
        if (last?.id === g.tap && performance.now() - last.at < 350) focus(g.tap);
        else select(g.tap);
        lastTap.current = { id: g.tap, at: performance.now() };
      } else if (!cancel && liveGroup) compare(null);
      if (!wheelTimer.current) endGesture();
    }
  };
  const drag = useRef<{
    id: number;
    start: Point;
    position: Position;
    z: number;
    revision: string;
    semantic: string;
    moved: boolean;
  } | null>(null);
  const handleDown = (e: React.PointerEvent, p: Position, id?: string) => {
    e.stopPropagation();
    if (id) select(id);
    if (!writable) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      id: e.pointerId,
      start: { x: e.clientX, y: e.clientY },
      position: p,
      z: cameraRef.current.z,
      revision: canvas.layout.revision,
      semantic: canvas.semanticRevision,
      moved: false,
    };
    startGesture();
  };
  const handleMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    e.stopPropagation();
    if (Math.hypot(e.clientX - d.start.x, e.clientY - d.start.y) > 2) d.moved = true;
    if (d.moved)
      setDragPosition({
        ...d.position,
        x: d.position.x + (e.clientX - d.start.x) / d.z,
        y: d.position.y + (e.clientY - d.start.y) / d.z,
      });
  };
  const handleEnd = (e: React.PointerEvent, cancel = false) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    e.stopPropagation();
    endGesture();
    if (cancel || !d.moved) {
      setDragPosition(null);
      return;
    }
    const x = Math.max(-1000000, Math.min(1000000, d.position.x + (e.clientX - d.start.x) / d.z)),
      y = Math.max(-1000000, Math.min(1000000, d.position.y + (e.clientY - d.start.y) / d.z));
    void moveLayout({ key: d.position.key, x, y, semanticRevision: d.semantic, layoutRevision: d.revision }).finally(
      () => setDragPosition(null),
    );
  };
  const handlers = useRef({ select, focus, page, handleDown, handleEnd });
  handlers.current = { select, focus, page, handleDown, handleEnd };
  const spotlight = useSpotlight(host);
  return (
    <Box
      ref={host}
      data-canvas-surface
      data-testid="construct-canvas-surface"
      data-zoom={camera.z}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' && selected) focus(selected);
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) && cells.length) {
          e.preventDefault();
          const index = cells.findIndex((c) => c.member.id === selected);
          const delta = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
          select(cells[index < 0 ? 0 : (index + delta + cells.length) % cells.length]!.member.id);
        }
      }}
      onPointerDown={down}
      onPointerMove={(e) => {
        if (!active.current) spotlight.move(e);
        pan(e);
      }}
      onPointerUp={up}
      onPointerCancel={(e) => up(e, true)}
      onPointerLeave={spotlight.hide}
      sx={{
        position: 'absolute',
        inset: 0,
        // The camera alone moves the world. Avoid maintaining scrollable
        // overflow for the entire transformed Canvas on each zoom tick.
        overflow: 'clip',
        contain: 'strict',
        touchAction: 'none',
        bgcolor: tokens.stage,
        userSelect: 'none',
      }}
    >
      <Box
        ref={dots}
        sx={{
          position: 'absolute',
          inset: -48,
          transformOrigin: '0 0',
          willChange: 'transform',
          pointerEvents: 'none',
          '& [style*="background-size"]': { backgroundSize: 'var(--grid) var(--grid) !important' },
        }}
      >
        <DotLayers spotRef={spotlight.spotRef} />
      </Box>
      <Box
        sx={{
          position: 'absolute',
          left: 0,
          top: 0,
          transformOrigin: '0 0',
          willChange: 'transform',
        }}
        ref={world}
      >
        {canvas.sections.map((section) => {
          const p = position(['section', section.title]);
          return (
            <Box
              key={section.id}
              data-section-id={section.id}
              data-layout-handle
              data-testid={`layout-handle-${section.id}`}
              aria-disabled={!writable}
              onPointerDown={(e) => handleDown(e, p)}
              onPointerMove={handleMove}
              onPointerUp={(e) => handlers.current.handleEnd(e)}
              onPointerCancel={(e) => handlers.current.handleEnd(e, true)}
              sx={{
                position: 'absolute',
                left: p.x,
                top: p.y - 120,
                minWidth: 240,
                fontSize: 28,
                fontWeight: 600,
                color: tokens.text,
                cursor: writable ? 'grab' : 'default',
                whiteSpace: 'nowrap',
              }}
            >
              {section.title}
            </Box>
          );
        })}
        {cells
          .filter((c) => c.member.key[0] === 'comparison' && c.member.variant === null)
          .map((c) => (
            <Typography
              key={`group-${c.member.id}`}
              data-testid={`comparison-group-${c.member.id}`}
              sx={{
                position: 'absolute',
                left: c.world.x,
                top: c.world.y - 78,
                fontSize: 18,
                color: tokens.textSecondary,
                whiteSpace: 'nowrap',
              }}
            >
              {c.member.story.exported} · Alternatives
              <span data-chrome>
                <DockButton
                  label={liveGroup === comparisonKey(c.member) ? 'Stop comparing' : 'Compare live'}
                  disabled={canvas.status !== 'live'}
                  onClick={() => compare(c.member)}
                >
                  {liveGroup === comparisonKey(c.member) ? 'Stop comparing' : 'Compare live'}
                </DockButton>
              </span>
            </Typography>
          ))}
        {cells.map((c) => {
          const x = c.world.x * region.z + region.x,
            y = c.world.y * region.z + region.y;
          const included =
            x + c.w * region.z >= -size.w && y + c.h * region.z >= -size.h && x <= 2 * size.w && y <= 2 * size.h;
          const overflow = !!liveGroup && comparisonKey(c.member) === liveGroup && !liveIds.has(c.member.id);
          return (
            <Member
              key={c.member.id}
              entry={previewEntry(c.member)}
              signature={JSON.stringify([
                c.member,
                c.world,
                c.local,
                c.boot,
                included,
                writable,
                selected === c.member.id,
                comparisonStatus?.(c.member) ?? null,
                scrollStatus?.(c.member) ?? null,
                overflow,
                previewKey(c.member),
                connecting(c.member),
                placeholder(c.member),
                camera.z,
              ])}
              draw={() => (
                <Box
                  data-world-x={c.world.x + c.geometry.geometry.offset.left}
                  data-world-y={c.world.y + c.geometry.geometry.offset.top}
                  data-canvas-member={c.member.id}
                  data-fixture-sync-status={comparisonStatus?.(c.member)}
                  data-scroll-sync-status={c.member.key[0] === 'comparison' ? scrollStatus?.(c.member) : undefined}
                  data-comparison-group={
                    c.member.key[0] === 'comparison' ? canonicalJson(c.member.key.slice(0, -1)) : undefined
                  }
                  data-testid={`canvas-member-${c.member.id}`}
                  sx={{ position: 'absolute', left: c.world.x, top: c.world.y, width: c.w, height: c.h }}
                  onClick={() => {
                    if (performance.now() > noClickUntil.current) {
                      host.current?.focus({ preventScroll: true });
                      handlers.current.select(c.member.id);
                    }
                  }}
                  onDoubleClick={() => {
                    if (performance.now() > noClickUntil.current) handlers.current.focus(c.member.id);
                  }}
                >
                  {included && (
                    <>
                      {' '}
                      <Box
                        data-layout-handle
                        data-testid={`layout-handle-${c.member.id}`}
                        aria-disabled={!writable}
                        onPointerDown={(e) => handlers.current.handleDown(e, c.local, c.member.id)}
                        onPointerMove={handleMove}
                        onPointerUp={(e) => handlers.current.handleEnd(e)}
                        onPointerCancel={(e) => handlers.current.handleEnd(e, true)}
                        sx={{
                          position: 'absolute',
                          bottom: '100%',
                          left: 0,
                          right: 0,
                          display: 'flex',
                          gap: 1,
                          alignItems: 'center',
                          fontSize: 22,
                          color: tokens.textSecondary,
                          cursor: writable ? 'grab' : 'pointer',
                          py: 1,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <DeviceIcon kind={c.geometry.device.kind} />
                        <span>{c.member.title}</span>
                        {overflow && <span>Not live</span>}
                        {c.member.key[0] === 'comparison' && comparisonStatus && (
                          <Typography sx={{ color: tokens.textMuted, fontSize: 15 }}>
                            {comparisonStatus(c.member)} · scroll {scrollStatus?.(c.member)}
                          </Typography>
                        )}
                        {c.member.status !== 'static-only' && (
                          <Typography sx={{ color: tokens.textMuted, fontSize: 15 }}>{c.member.status}</Typography>
                        )}
                      </Box>
                      <Box
                        data-canvas-screen
                        sx={{
                          position: 'absolute',
                          inset: 0,
                          overflow: 'hidden',
                          borderRadius: `${c.geometry.device.cornerRadius}px`,
                          bgcolor: placeholder(c.member)
                            ? tokens.frameBg
                            : c.boot.theme === 'dark'
                              ? '#1c1c1e'
                              : '#f2f2f7',
                          outline:
                            selected === c.member.id ? `3px solid ${tokens.primary}` : `1px solid ${tokens.divider}`,
                          boxShadow: '0 15px 45px rgba(0,0,0,0.32)',
                        }}
                      >
                        <Box
                          sx={{
                            position: 'absolute',
                            left: c.geometry.geometry.offset.left,
                            top: c.geometry.geometry.offset.top,
                            width: c.boot.viewport.width,
                            height: c.boot.viewport.height,
                            overflow: 'hidden',
                          }}
                        >
                          {render(c.member, camera.z)}
                        </Box>
                      </Box>
                      {selected === c.member.id && (
                        <Box data-chrome sx={{ position: 'absolute', right: 0, top: -60 }}>
                          <FrameToolbar
                            onFullscreen={() => handlers.current.focus(c.member.id)}
                            onNewTab={() => handlers.current.page(c.member.id)}
                          />
                        </Box>
                      )}
                    </>
                  )}
                </Box>
              )}
            />
          );
        })}
      </Box>
    </Box>
  );
});

// Hold incoming preview, HMR and pool reports until settle. Local region
// updates can still reveal the next viewport using the settled data.
export const CanvasSurface = memo(Surface, (_prior, next) => next.gesture.current);
