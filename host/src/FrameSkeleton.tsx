/**
 * Loading state for a frame: the frame's own surface with a slow light sweep
 * and a small spinner that keeps its on-screen size at any canvas zoom.
 * No text, so it never wraps or scales with the camera.
 */
import { Box, keyframes } from '@mui/material';
import { tokens } from './tokens';

const sweep = keyframes`
  from { transform: translateX(-100%); }
  to { transform: translateX(100%); }
`;
const spin = keyframes`
  to { transform: rotate(360deg); }
`;

export function FrameSkeleton({ zoom = 1, fade = false }: { zoom?: number; fade?: boolean }) {
  const size = 22 / Math.max(zoom, 0.05);
  return (
    <Box
      aria-label="Loading preview"
      role="progressbar"
      sx={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        bgcolor: tokens.frameBg,
        opacity: fade ? 0 : 1,
        transition: 'opacity 240ms ease',
        pointerEvents: fade ? 'none' : 'auto',
        '@media (prefers-reduced-motion: reduce)': { '& *': { animation: 'none !important' } },
      }}
    >
      <Box
        sx={{
          position: 'absolute',
          inset: 0,
          background: `linear-gradient(100deg, transparent 20%, ${tokens.hover} 45%, ${tokens.selected} 50%, ${tokens.hover} 55%, transparent 80%)`,
          animation: `${sweep} 1.6s ease-in-out infinite`,
        }}
      />
      <Box
        // Zoom-dependent sizes inline: they change every frame while zooming.
        style={{
          width: size,
          height: size,
          marginLeft: -size / 2,
          marginTop: -size / 2,
          borderWidth: 2 / Math.max(zoom, 0.05),
        }}
        sx={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          borderRadius: '50%',
          borderStyle: 'solid',
          borderColor: tokens.divider,
          borderTopColor: tokens.primary,
          animation: `${spin} 0.9s linear infinite`,
        }}
      />
    </Box>
  );
}
