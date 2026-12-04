/**
 * Single-page mode (`mode=page`, opened in a new tab): just the app.
 * Desktop devices fill the tab with the plain story (no review shims at all);
 * phones and tablets render at device size, centred on the canvas, with the
 * review shims so the app sees the emulated device. The app is never changed.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { Box, Typography } from '@mui/material';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { canvasShell } from '../../shared/canvas';
import type { ManifestDevice, ReviewDetail } from '../../shared/types';
import { Pill, ThemePill } from './Chrome';
import { geometryFor, resolveDevice } from './devices';
import { tokens } from './tokens';
import { serializeView, standaloneUrl, storyFrameUrl, type ViewState } from './viewState';

export function PageView({
  review,
  view,
  devices,
}: {
  review: ReviewDetail | null;
  view: ViewState;
  devices: ManifestDevice[];
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1200, h: 800 });
  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const story = review?.boards.flatMap((b) => b.stories).find((s) => s.id === view.story) ?? null;
  useEffect(() => {
    document.title = story && review ? `${story.name} · ${review.title}` : 'Storybook Review';
  }, [story, review]);
  if (!review?.storybook || !view.story) {
    return (
      <Box
        ref={hostRef}
        sx={{
          position: 'fixed',
          inset: 0,
          display: 'grid',
          placeItems: 'center',
          bgcolor: tokens.canvas,
          color: tokens.textMuted,
        }}
      >
        Loading…
      </Box>
    );
  }
  const device = resolveDevice(view.device, devices);
  const canvasUrl = serializeView({ ...view, mode: 'canvas' });
  const desktop = !device || device.kind === 'desktop';
  if (desktop) {
    return (
      <Box ref={hostRef} sx={{ position: 'fixed', inset: 0, bgcolor: tokens.canvas }}>
        <iframe
          title={story?.name ?? view.story}
          src={standaloneUrl(review.storybook, view.story)}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }}
          allow="clipboard-read; clipboard-write"
        />
      </Box>
    );
  }
  const shell = canvasShell(device.kind);
  const g = geometryFor(device, view.orientation, shell);
  const z = Math.min(1, (size.w - 48) / g.screen.width, (size.h - 120) / g.screen.height);
  return (
    <Box
      ref={hostRef}
      sx={{
        position: 'fixed',
        inset: 0,
        bgcolor: tokens.canvas,
        backgroundImage: `radial-gradient(${tokens.dot} 1.2px, transparent 1.4px)`,
        backgroundSize: '24px 24px',
        display: 'grid',
        placeItems: 'center',
      }}
    >
      <Box sx={{ position: 'absolute', top: 16, left: 16, display: 'flex', gap: 1, alignItems: 'center' }}>
        <Pill title="Open the canvas" onClick={() => window.location.assign(`/${canvasUrl}`)}>
          <ArrowBackIcon sx={{ fontSize: 18 }} />
          <Typography noWrap sx={{ fontSize: 13, fontWeight: 500, maxWidth: 360 }}>
            {story?.name ?? view.story}
          </Typography>
        </Pill>
      </Box>
      <Box sx={{ position: 'absolute', top: 16, right: 16 }}>
        <ThemePill />
      </Box>
      <Box sx={{ width: g.screen.width * z, height: g.screen.height * z }}>
        <Box
          sx={{
            width: g.screen.width,
            height: g.screen.height,
            transform: `scale(${z})`,
            transformOrigin: '0 0',
            position: 'relative',
            borderRadius: '24px',
            overflow: 'hidden',
            bgcolor: tokens.frameBg,
            boxShadow: '0 30px 80px rgba(0,0,0,0.35)',
            outline: `1px solid ${tokens.divider}`,
          }}
        >
          <iframe
            title={story?.name ?? view.story}
            src={storyFrameUrl(review.storybook, view.story, { ...view, shell }, review.bridge)}
            sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-pointer-lock allow-popups"
            allow="clipboard-read; clipboard-write"
            style={{
              position: 'absolute',
              left: g.offset.left,
              top: g.offset.top,
              width: g.viewport.width,
              height: g.viewport.height,
              border: 0,
            }}
          />
        </Box>
      </Box>
      <Typography sx={{ position: 'absolute', bottom: 16, fontSize: 12, color: tokens.textMuted }}>
        {device.name}
      </Typography>
    </Box>
  );
}
