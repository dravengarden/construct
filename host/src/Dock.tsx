/**
 * Floating control dock for the standalone page: a frosted bar that hovers
 * over the app, can be dragged anywhere, and collapses into a small handle.
 * Opacity and shadow are adjustable from the bar and apply to the handle too.
 * Position (as fractions of the free space), collapsed state, opacity, and
 * shadow persist.
 */
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import OpacityIcon from '@mui/icons-material/Opacity';
import { Box, ButtonBase, Popover, Slider, Tooltip, Typography } from '@mui/material';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { profile, safeArea } from './capability';
import { glassSx, tokens } from './tokens';

const DEFAULT_OPACITY = 0.7;
const DEFAULT_SHADOW = 0.5;

const KEY = 'construct-dock';
const MARGIN = 12;
// 44 px touch targets on touch screens (Apple HIG), 36 px for a mouse.
const HANDLE = typeof window !== 'undefined' && profile().touch ? 44 : 36;
const PAD = 4;
const ROW_HEIGHT = HANDLE + PAD * 2;
const SECONDARY_HEIGHT = HANDLE + PAD;
const EASE = '260ms cubic-bezier(0.2, 0.8, 0.2, 1)';

interface DockState {
  fx: number;
  fy: number;
  collapsed: boolean;
  /** Surface opacity, 0.15–1. */
  opacity: number;
  /** Shadow strength, 0–1. */
  shadow: number;
}

function load(): DockState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<DockState> | null;
    if (v && typeof v.fx === 'number' && typeof v.fy === 'number')
      return {
        fx: clamp01(v.fx),
        fy: clamp01(v.fy),
        collapsed: v.collapsed === true,
        opacity: typeof v.opacity === 'number' ? Math.max(0.15, Math.min(1, v.opacity)) : DEFAULT_OPACITY,
        shadow: typeof v.shadow === 'number' ? clamp01(v.shadow) : DEFAULT_SHADOW,
      };
  } catch {
    /* default */
  }
  return { fx: 0.5, fy: 0, collapsed: false, opacity: DEFAULT_OPACITY, shadow: DEFAULT_SHADOW };
}

/**
 * Folded handle on phones: snap to the nearer side edge, away from the top
 * bar and bottom controls apps usually put there.
 */
function edgeDock(s: DockState): DockState {
  return { ...s, fx: s.fx < 0.5 ? 0 : 1, fy: Math.min(0.8, Math.max(0.22, s.fy)) };
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

/** Surface styles for an opacity and shadow strength. */
function surface(opacity: number, shadow: number) {
  // Blur fades out with opacity so a nearly clear dock really shows the app.
  const blur = profile().blur ? Math.round(22 * Math.max(0, (opacity - 0.15) / 0.85)) : 0;
  return {
    // Without blur (lite tier) a see-through dock is unreadable over the app.
    bgcolor: `color-mix(in srgb, ${tokens.paper} ${Math.round((blur || profile().blur ? opacity : Math.max(opacity, 0.94)) * 100)}%, transparent)`,
    backdropFilter: blur ? `blur(${blur}px) saturate(150%)` : 'none',
    WebkitBackdropFilter: blur ? `blur(${blur}px) saturate(150%)` : 'none',
    border: `1px solid ${tokens.glassBorder}`,
    boxShadow:
      shadow > 0
        ? `0 ${Math.round(2 + 10 * shadow)}px ${Math.round(6 + 34 * shadow)}px rgba(0,0,0,${(0.06 + 0.34 * shadow).toFixed(2)})`
        : 'none',
  };
}

/**
 * `styleControl: false` drops the opacity/shadow button (phones: width).
 * `autoCollapse` (ms, phones): the dock opens when shown, then folds into its
 * handle after that long without interaction so it does not cover the app;
 * 0 pauses it (e.g. while one of its menus is open).
 */
export function Dock({
  children,
  secondary,
  secondaryWidth = 0,
  styleControl = true,
  autoCollapse = 0,
}: {
  children: ReactNode;
  /** Optional second row integrated inside the same floating dock capsule (e.g. Story Bar). */
  secondary?: ReactNode;
  /** Natural uncompacted width of the secondary row so the dock can fit it when space permits. */
  secondaryWidth?: number;
  styleControl?: boolean;
  autoCollapse?: number;
}) {
  const [state, setState] = useState<DockState>(load);
  const [contentW, setContentW] = useState(0);
  const [win, setWin] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [dragging, setDragging] = useState(false);
  const [styleAnchor, setStyleAnchor] = useState<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);

  useEffect(() => localStorage.setItem(KEY, JSON.stringify(state)), [state]);
  // Auto-collapse: open on first show, fold after idle.
  const [touched, setTouched] = useState(0);
  const autoOn = autoCollapse > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: open once per mount.
  useEffect(() => {
    if (autoOn) setState((s) => (s.collapsed ? { ...s, collapsed: false } : s));
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-arm on every interaction.
  useEffect(() => {
    if (!autoOn || state.collapsed) return;
    const t = setTimeout(() => setState((s) => edgeDock({ ...s, collapsed: true })), autoCollapse);
    return () => clearTimeout(t);
  }, [autoOn, autoCollapse, state.collapsed, touched]);
  useEffect(() => {
    const on = () => setWin({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContentW(el.scrollWidth));
    ro.observe(el);
    setContentW(el.scrollWidth);
    return () => ro.disconnect();
  }, []);

  const hasSecondary = Boolean(secondary);
  const collapsedSize = ROW_HEIGHT;
  const openHeight = hasSecondary ? ROW_HEIGHT + SECONDARY_HEIGHT + 1 : ROW_HEIGHT;
  const height = state.collapsed ? collapsedSize : openHeight;
  // Keep clear of the notch / Dynamic Island / home indicator (installed PWA).
  // biome-ignore lint/correctness/useExhaustiveDependencies: insets change with the window.
  const safe = useMemo(() => safeArea(), [win]);
  const maxW = Math.max(collapsedSize, win.w - MARGIN * 2 - safe.left - safe.right);
  const row1W = HANDLE + PAD * 2 + contentW;
  const desiredW = hasSecondary ? Math.max(row1W, secondaryWidth + PAD * 2) : row1W;
  const openW = Math.min(desiredW, maxW);
  const width = state.collapsed ? collapsedSize : openW;
  const freeX = Math.max(0, win.w - width - MARGIN * 2 - safe.left - safe.right);
  const freeY = Math.max(0, win.h - height - MARGIN * 2 - safe.top - safe.bottom);
  const left = MARGIN + safe.left + state.fx * freeX;
  const top = MARGIN + safe.top + state.fy * freeY;

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, left, top, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) {
      d.moved = true;
      setDragging(true);
    }
    setState((s) => ({
      ...s,
      fx: freeX ? clamp01((d.left + dx - MARGIN - safe.left) / freeX) : 0.5,
      fy: freeY ? clamp01((d.top + dy - MARGIN - safe.top) / freeY) : 0,
    }));
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (d && !d.moved) setState((s) => ({ ...s, collapsed: !s.collapsed }));
    // Phones: a folded handle rests on the nearest side edge (AssistiveTouch).
    else if (d && autoOn) setState((s) => (s.collapsed ? edgeDock(s) : s));
  };

  const transition = dragging
    ? `width ${EASE}, height ${EASE}`
    : `width ${EASE}, height ${EASE}, left ${EASE}, top ${EASE}`;
  const contentOpacitySx = {
    opacity: state.collapsed ? 0 : 1,
    pointerEvents: state.collapsed ? 'none' : 'auto',
    transition: `opacity ${state.collapsed ? '120ms' : '220ms 60ms'} ease`,
  } as const;
  return (
    <Box
      data-dock={state.collapsed ? 'collapsed' : 'open'}
      data-dock-rows={hasSecondary ? 2 : 1}
      onPointerDownCapture={() => setTouched((n) => n + 1)}
      // An idle folded handle on a phone stays out of the way.
      style={autoOn && state.collapsed && !dragging ? { opacity: 0.6 } : undefined}
      sx={{
        ...surface(state.opacity, state.shadow),
        position: 'fixed',
        zIndex: 20,
        left,
        top,
        width,
        height,
        borderRadius: `${collapsedSize / 2}px`,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        transition: `${transition}, background-color 160ms ease, box-shadow 160ms ease`,
        userSelect: 'none',
      }}
    >
      <Box
        sx={{
          height: ROW_HEIGHT,
          width: '100%',
          minWidth: 0,
          p: `${PAD}px`,
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
        }}
      >
        <Tooltip
          title={state.collapsed ? 'Show controls · drag to move' : 'Drag to move · click to collapse'}
          placement="bottom"
        >
          <ButtonBase
            aria-label={state.collapsed ? 'Show controls' : 'Collapse controls'}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            sx={{
              width: HANDLE,
              height: HANDLE,
              flex: 'none',
              borderRadius: 999,
              color: tokens.textSecondary,
              cursor: dragging ? 'grabbing' : 'grab',
              touchAction: 'none',
              '&:hover': { bgcolor: tokens.hover, color: tokens.text },
            }}
          >
            {state.collapsed ? <MoreHorizIcon sx={{ fontSize: 20 }} /> : <DragIndicatorIcon sx={{ fontSize: 18 }} />}
          </ButtonBase>
        </Tooltip>
        <Box
          sx={{
            flex: '1 1 auto',
            minWidth: 0,
            overflowX: 'auto',
            overflowY: 'hidden',
            scrollbarWidth: 'none',
            '&::-webkit-scrollbar': { display: 'none' },
            display: 'flex',
            alignItems: 'center',
            ...contentOpacitySx,
          }}
        >
          <Box
            ref={contentRef}
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.25,
              pr: 0.5,
              flex: 'none',
              whiteSpace: 'nowrap',
            }}
          >
            {children}
            {styleControl && (
              <>
                <DockDivider />
                <DockButton label="Dock opacity and shadow" onClick={(e) => setStyleAnchor(e.currentTarget)}>
                  <OpacityIcon sx={{ fontSize: 18 }} />
                </DockButton>
              </>
            )}
          </Box>
        </Box>
      </Box>
      {hasSecondary && (
        <Box
          data-dock-story=""
          sx={{
            height: SECONDARY_HEIGHT + 1,
            width: openW,
            flex: 'none',
            borderTop: `1px solid ${tokens.divider}`,
            px: `${PAD}px`,
            display: 'flex',
            alignItems: 'center',
            ...contentOpacitySx,
          }}
        >
          {secondary}
        </Box>
      )}
      <Popover
        open={Boolean(styleAnchor)}
        anchorEl={styleAnchor}
        onClose={() => setStyleAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        transformOrigin={{ vertical: 'top', horizontal: 'center' }}
        slotProps={{ paper: { sx: { ...glassSx, borderRadius: '16px', mt: 1, p: 2, width: 260 } } }}
      >
        <StyleSlider
          label="Opacity"
          value={state.opacity}
          min={0.15}
          onChange={(opacity) => setState((s) => ({ ...s, opacity }))}
        />
        <StyleSlider
          label="Shadow"
          value={state.shadow}
          min={0}
          onChange={(shadow) => setState((s) => ({ ...s, shadow }))}
        />
        <ButtonBase
          onClick={() => setState((s) => ({ ...s, opacity: DEFAULT_OPACITY, shadow: DEFAULT_SHADOW }))}
          sx={{
            mt: 0.5,
            px: 1,
            py: 0.5,
            borderRadius: 999,
            fontSize: 12,
            color: tokens.textSecondary,
            '&:hover': { bgcolor: tokens.hover },
          }}
        >
          Reset
        </ButtonBase>
      </Popover>
    </Box>
  );
}

function StyleSlider({
  label,
  value,
  min,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  onChange: (v: number) => void;
}) {
  return (
    <Box sx={{ mb: 1 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
        <Typography sx={{ fontSize: 12.5, color: tokens.text }}>{label}</Typography>
        <Typography sx={{ fontSize: 12, color: tokens.textMuted }}>{Math.round(value * 100)}%</Typography>
      </Box>
      <Slider
        size="small"
        aria-label={label}
        value={value}
        min={min}
        max={1}
        step={0.01}
        onChange={(_, v) => onChange(v as number)}
      />
    </Box>
  );
}

/** Icon or text button inside the dock. */
export function DockButton({
  label,
  onClick,
  active,
  disabled,
  children,
}: {
  label: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  active?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  const button = (
    <ButtonBase
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      sx={{
        height: HANDLE,
        minWidth: HANDLE,
        px: 1,
        gap: 0.5,
        borderRadius: 999,
        fontSize: 13,
        color: active ? tokens.primary : tokens.text,
        '&:hover': { bgcolor: tokens.hover },
        '&.Mui-disabled': { color: tokens.textMuted },
      }}
    >
      {children}
    </ButtonBase>
  );
  // A disabled button fires no events, so its tooltip needs a wrapper.
  return disabled ? (
    button
  ) : (
    <Tooltip title={label} placement="bottom" describeChild>
      {button}
    </Tooltip>
  );
}

export function DockDivider() {
  return <Box sx={{ width: '1px', height: 20, bgcolor: tokens.divider, mx: 0.5, flex: 'none' }} />;
}
