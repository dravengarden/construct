/**
 * The dotted backdrop shared by the canvas, full screen, and standalone
 * phone pages: a dot grid, a spotlight that brightens dots near the pointer
 * and fades when it rests, and an optional ambient glow tinted by the story.
 */
import { Box } from '@mui/material';
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { profile } from './capability';
import { tokens } from './tokens';

const SPOT_MASK = 'radial-gradient(circle 110px at var(--mx, -999px) var(--my, -999px), #000 0%, transparent 100%)';

/** Pointer spotlight: call `move` from pointer events on the backdrop's host. */
export function useSpotlight(hostRef: RefObject<HTMLElement | null>) {
  const spotRef = useRef<HTMLDivElement>(null);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const move = useCallback(
    (e: { clientX: number; clientY: number }) => {
      const el = spotRef.current;
      const host = hostRef.current;
      if (!el || !host) return;
      const r = host.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - r.left}px`);
      el.style.setProperty('--my', `${e.clientY - r.top}px`);
      el.style.opacity = '1';
      if (idle.current) clearTimeout(idle.current);
      idle.current = setTimeout(() => {
        el.style.opacity = '0';
      }, 450);
    },
    [hostRef],
  );
  const hide = useCallback(() => {
    if (spotRef.current) spotRef.current.style.opacity = '0';
  }, []);
  return { spotRef, move, hide };
}

/**
 * Dot grid moved outside React: put `dotsRef` and `dotsSx` on a box around
 * `DotLayers` and call `paint` for every camera frame.
 */
export function useDotGrid() {
  const dotsRef = useRef<HTMLDivElement>(null);
  const raster = useRef(0);
  const paint = useCallback((x: number, y: number, step: number, settled: boolean) => {
    const el = dotsRef.current;
    if (!el) return;
    // Keep the rasterized tile through small zoom increments. Scale up
    // from a smaller grid so the layer always covers the viewport.
    if (settled || step < raster.current || step > raster.current * 1.25) {
      raster.current = settled ? step : Math.max(10, step / 1.12);
      el.style.setProperty('--grid', `${raster.current}px`);
    }
    el.style.transform = `translate3d(${x % step}px,${y % step}px,0) scale(${step / raster.current})`;
  }, []);
  return { dotsRef, paint };
}
export const dotsSx = {
  position: 'absolute',
  inset: -48,
  transformOrigin: '0 0',
  willChange: 'transform',
  pointerEvents: 'none',
  '& [style*="background-size"]': { backgroundSize: 'var(--grid) var(--grid) !important' },
} as const;

export function DotLayers({
  size = 24,
  x = 0,
  y = 0,
  spotRef,
}: {
  size?: number;
  x?: number;
  y?: number;
  spotRef: RefObject<HTMLDivElement | null>;
}) {
  // Panning moves an oversized tile layer with a transform (composited, no
  // repaint); only a zoom that changes the dot size repaints the pattern.
  // Moving background-position instead repainted the whole screen per frame,
  // which phones could not keep up with.
  const ox = (((x % size) + size) % size) - size;
  const oy = (((y % size) + size) % size) - size;
  const layer = { position: 'absolute', left: 0, top: 0, pointerEvents: 'none' } as const;
  // Inline: changes every frame while panning (no emotion rule per frame).
  const moving = {
    width: `calc(100% + ${2 * size}px)`,
    height: `calc(100% + ${2 * size}px)`,
    backgroundSize: `${size}px ${size}px`,
    transform: `translate3d(${ox}px, ${oy}px, 0)`,
  };
  const hover = !profile().touch;
  return (
    <Box sx={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
      <Box
        style={moving}
        sx={{ ...layer, backgroundImage: `radial-gradient(${tokens.dot} 1.2px, transparent 1.4px)` }}
      />
      {hover && (
        <Box
          ref={spotRef}
          sx={{
            position: 'absolute',
            inset: 0,
            opacity: 0,
            transition: 'opacity 500ms ease',
            WebkitMaskImage: SPOT_MASK,
            maskImage: SPOT_MASK,
            overflow: 'hidden',
          }}
        >
          <Box
            style={moving}
            sx={{ ...layer, backgroundImage: `radial-gradient(${tokens.dotHot} 1.4px, transparent 1.6px)` }}
          />
        </Box>
      )}
    </Box>
  );
}

/**
 * The story's accent colour from its (same-origin) snapshot: an average
 * weighted towards saturated mid-tone pixels, so a dark UI with a purple
 * accent glows purple. Null when the snapshot is missing or colourless.
 */
export function useAmbientColor(src: string | null): [number, number, number] | null {
  const [rgb, setRgb] = useState<[number, number, number] | null>(null);
  useEffect(() => {
    setRgb(null);
    if (!src) return;
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (!alive) return;
      try {
        const n = 32;
        const c = document.createElement('canvas');
        c.width = n;
        c.height = n;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, n, n);
        const d = ctx.getImageData(0, 0, n, n).data;
        let r = 0;
        let g = 0;
        let b = 0;
        let w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const pr = d[i]! / 255;
          const pg = d[i + 1]! / 255;
          const pb = d[i + 2]! / 255;
          const max = Math.max(pr, pg, pb);
          const min = Math.min(pr, pg, pb);
          const l = (max + min) / 2;
          const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
          const weight = s * s * (1 - Math.abs(2 * l - 1));
          r += pr * weight;
          g += pg * weight;
          b += pb * weight;
          w += weight;
        }
        if (w < 2) return; // essentially greyscale: keep the theme glow
        setRgb(asLight(r / w, g / w, b / w));
      } catch {
        /* tainted or undecodable: keep the theme glow */
      }
    };
    img.src = src;
    return () => {
      alive = false;
    };
  }, [src]);
  return rgb;
}

/** Keep the hue, but lift it to a visible mid-tone so a dark UI still glows. */
function asLight(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  h = (h * 60 + 360) % 360;
  const l0 = (max + min) / 2;
  const s0 = d === 0 ? 0 : d / (1 - Math.abs(2 * l0 - 1));
  const sat = Math.max(0.45, Math.min(0.85, s0));
  const l = 0.6;
  const c = (1 - Math.abs(2 * l - 1)) * sat;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r1, g1, b1] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return [Math.round((r1 + m) * 255), Math.round((g1 + m) * 255), Math.round((b1 + m) * 255)];
}

/** On an installed Host, moving content fades out below the status bar instead of meeting its text or a hard edge. */
export function StatusBarFade({ zIndex }: { zIndex: number }) {
  return (
    <Box
      aria-hidden
      sx={{
        display: 'none',
        '@media (display-mode: standalone)': { display: 'block' },
        position: 'absolute',
        inset: '0 0 auto',
        height: 'calc(var(--sat, 0px) + 16px)',
        zIndex,
        pointerEvents: 'none',
        background: `linear-gradient(${tokens.canvas} var(--sat, 0px), transparent)`,
      }}
    />
  );
}

/** CSS colour for an ambient glow (the theme's when the story has none). */
export function glowColor(glow: [number, number, number] | null, alpha = 0.42): string {
  return glow ? `rgba(${glow[0]}, ${glow[1]}, ${glow[2]}, ${alpha})` : 'var(--construct-glow)';
}

/** Full-bleed dotted backdrop with a soft glow behind its centred content. */
export function Backdrop({ glow, children }: { glow: [number, number, number] | null; children: ReactNode }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const { spotRef, move, hide } = useSpotlight(hostRef);
  const color = glowColor(glow, 0.3);
  return (
    <Box
      ref={hostRef}
      onPointerMove={move}
      onPointerLeave={hide}
      sx={{ position: 'absolute', inset: 0, overflow: 'hidden', bgcolor: tokens.canvas, display: 'flex' }}
    >
      <Box
        sx={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          background: `radial-gradient(ellipse 72% 78% at 50% 52%, ${color} 0%, transparent 70%)`,
          transition: 'background 600ms ease',
        }}
      />
      <DotLayers spotRef={spotRef} />
      {children}
    </Box>
  );
}
