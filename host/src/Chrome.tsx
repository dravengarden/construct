/**
 * Floating chrome in the style of Google Stitch: frosted pills and panels that
 * hover over a full-bleed canvas.
 */
import ContrastIcon from '@mui/icons-material/Contrast';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import FullscreenIcon from '@mui/icons-material/Fullscreen';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { Box, ButtonBase, Menu, MenuItem, Tooltip, Typography } from '@mui/material';
import { type ReactNode, useState } from 'react';
import { DockButton } from './Dock';
import { type ThemeChoice, useThemeControls } from './theme';
import { glassSx, tokens } from './tokens';

export function Glass({ children, sx }: { children: ReactNode; sx?: object }) {
  return <Box sx={{ ...glassSx, borderRadius: '20px', ...sx }}>{children}</Box>;
}

export function Pill({
  children,
  onClick,
  title,
  active,
  sx,
}: {
  children: ReactNode;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  title?: string;
  active?: boolean;
  sx?: object;
}) {
  const btn = (
    <ButtonBase
      onClick={onClick}
      sx={{
        ...glassSx,
        height: 36,
        minWidth: 36,
        px: 1.5,
        gap: 0.75,
        borderRadius: 999,
        color: active ? tokens.primary : tokens.text,
        fontSize: 13,
        fontWeight: 500,
        transition: 'background-color 120ms ease',
        '&:hover': { bgcolor: tokens.raised },
        ...sx,
      }}
    >
      {children}
    </ButtonBase>
  );
  return title ? (
    <Tooltip title={title} placement="bottom">
      {btn}
    </Tooltip>
  ) : (
    btn
  );
}

export const THEMES: Array<{ id: ThemeChoice; label: string; icon: ReactNode }> = [
  { id: 'light', label: 'Light', icon: <LightModeOutlinedIcon sx={{ fontSize: 18 }} /> },
  { id: 'dark', label: 'Dark', icon: <DarkModeOutlinedIcon sx={{ fontSize: 18 }} /> },
  { id: 'auto', label: 'Match system', icon: <ContrastIcon sx={{ fontSize: 18 }} /> },
];

export function ThemePill({ dock }: { dock?: boolean } = {}) {
  const { choice, setChoice } = useThemeControls();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const current = THEMES.find((t) => t.id === choice) ?? THEMES[2]!;
  return (
    <>
      {dock ? (
        <DockButton label="Appearance" onClick={(e) => setAnchor(e.currentTarget)}>
          {current.icon}
        </DockButton>
      ) : (
        <Pill title="Appearance" onClick={(e) => setAnchor(e.currentTarget)} sx={{ px: 1 }}>
          {current.icon}
        </Pill>
      )}
      <FloatingMenu anchor={anchor} onClose={() => setAnchor(null)}>
        {THEMES.map((t) => (
          <MenuItem
            key={t.id}
            selected={t.id === choice}
            onClick={() => {
              setChoice(t.id);
              setAnchor(null);
            }}
            sx={{ gap: 1.5, fontSize: 13 }}
          >
            {t.icon}
            {t.label}
          </MenuItem>
        ))}
      </FloatingMenu>
    </>
  );
}

export function FloatingMenu({
  anchor,
  onClose,
  children,
  up,
  align = 'right',
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
  children: ReactNode;
  up?: boolean;
  align?: 'left' | 'right';
}) {
  return (
    <Menu
      anchorEl={anchor}
      open={Boolean(anchor)}
      onClose={onClose}
      anchorOrigin={{ vertical: up ? 'top' : 'bottom', horizontal: align }}
      transformOrigin={{ vertical: up ? 'bottom' : 'top', horizontal: align }}
      slotProps={{
        paper: {
          sx: { ...glassSx, borderRadius: '16px', mt: up ? -1 : 1, minWidth: 200, py: 0.5 },
        },
      }}
    >
      {children}
    </Menu>
  );
}

export function ZoomPill({
  zoom,
  onZoomIn,
  onZoomOut,
  onActual,
  onFit,
  onSelection,
}: {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onActual: () => void;
  onFit: () => void;
  onSelection: (() => void) | null;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const item = (label: string, fn: () => void, disabled = false) => (
    <MenuItem
      disabled={disabled}
      onClick={() => {
        fn();
        setAnchor(null);
      }}
      sx={{ fontSize: 13, py: 1 }}
    >
      {label}
    </MenuItem>
  );
  return (
    <>
      <Pill onClick={(e) => setAnchor(e.currentTarget)} sx={{ minWidth: 64 }}>
        {Math.round(zoom * 100)}%
      </Pill>
      <FloatingMenu anchor={anchor} onClose={() => setAnchor(null)} up>
        {item('Zoom in', onZoomIn)}
        {item('Zoom out', onZoomOut)}
        {item('Zoom to 100%', onActual)}
        {item('Zoom to fit', onFit)}
        {item('Zoom to selection', () => onSelection?.(), !onSelection)}
      </FloatingMenu>
    </>
  );
}

/** Actions for the selected frame, floating above it. */
export function FrameToolbar({ onFullscreen, onNewTab }: { onFullscreen: () => void; onNewTab: () => void }) {
  const action = (label: string, icon: ReactNode, fn: () => void) => (
    <Tooltip title={label} placement="top">
      <ButtonBase
        onClick={(e) => {
          e.stopPropagation();
          fn();
        }}
        aria-label={label}
        sx={{ width: 32, height: 32, borderRadius: 999, color: tokens.text, '&:hover': { bgcolor: tokens.hover } }}
      >
        {icon}
      </ButtonBase>
    </Tooltip>
  );
  return (
    <Box
      onPointerDown={(e) => e.stopPropagation()}
      sx={{ ...glassSx, display: 'flex', alignItems: 'center', gap: 0.25, p: 0.5, borderRadius: 999 }}
    >
      {action('Full screen', <FullscreenIcon sx={{ fontSize: 20 }} />, onFullscreen)}
      {action('Open in a new tab', <OpenInNewIcon sx={{ fontSize: 18 }} />, onNewTab)}
    </Box>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <Typography
      sx={{ px: 1.5, pt: 1.5, pb: 0.5, fontSize: 11, fontWeight: 600, color: tokens.textMuted, letterSpacing: 0.4 }}
    >
      {children}
    </Typography>
  );
}
