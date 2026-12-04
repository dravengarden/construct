/**
 * Touch input controls for phone and tablet frames.
 *
 * The emulation itself runs inside the story document (addon review mode):
 * the mouse becomes a finger, drags scroll with iOS / Android physics, and
 * Option adds a second finger like the iOS Simulator. The Host only stores
 * the reviewer's preferences, forwards them over the bridge, and renders
 * haptic feedback (Android `navigator.vibrate`) as a short frame buzz.
 */
import TouchIcon from '@mui/icons-material/TouchAppOutlined';
import { Box, Divider, MenuItem, Switch, Typography } from '@mui/material';
import { useCallback, useState } from 'react';
import { FloatingMenu, Pill } from './Chrome';
import { DockButton } from './Dock';
import { tokens } from './tokens';

export interface TouchSettings {
  enabled: boolean;
  show: boolean;
}

const KEY = 'sbr-touch';
const DEFAULTS: TouchSettings = { enabled: true, show: true };

function load(): TouchSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<TouchSettings> | null;
    return {
      enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULTS.enabled,
      show: typeof raw?.show === 'boolean' ? raw.show : DEFAULTS.show,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function useTouchSettings(): [TouchSettings, (patch: Partial<TouchSettings>) => void] {
  const [s, setS] = useState<TouchSettings>(load);
  const patch = useCallback((p: Partial<TouchSettings>) => {
    setS((prev) => {
      const next = { ...prev, ...p };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* private mode */
      }
      return next;
    });
  }, []);
  return [s, patch];
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const OPT = isMac ? '⌥' : 'Alt';
const OPT_SHIFT = isMac ? '⌥⇧' : 'Alt + Shift';

function legend(platform: 'ios' | 'android'): Array<[string, string]> {
  return [
    ['Tap', 'Click'],
    ['Scroll, swipe', 'Drag · flick to fling'],
    ['Long press', 'Hold ½ s'],
    ['Pinch, rotate', `${OPT} + drag`],
    ['Two-finger pan', `${OPT_SHIFT} + drag`],
    ['Pinch at cursor', 'Trackpad pinch'],
    ['Back', platform === 'ios' ? 'Drag from left edge (Safari)' : 'Drag from either edge'],
  ];
}

/**
 * Brief vibration of the device frame (Web Animations; reduced motion gets
 * a single nudge).
 */
export function buzz(el: HTMLElement | null, ms: number): void {
  if (!el?.animate) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const period = 50;
  el.animate(
    [
      { transform: 'translate(0, 0)' },
      { transform: 'translate(-1.5px, 0.5px)' },
      { transform: 'translate(1.5px, -0.5px)' },
      { transform: 'translate(0, 0)' },
    ],
    { duration: period, iterations: reduce ? 1 : Math.max(1, Math.min(20, Math.round(ms / period))) },
  );
}

export function TouchControl({
  settings,
  onChange,
  supported,
  platform,
  dock,
}: {
  settings: TouchSettings;
  onChange: (patch: Partial<TouchSettings>) => void;
  /** null = not known yet (story not connected). */
  supported: boolean | null;
  platform: 'ios' | 'android';
  dock?: boolean;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const active = settings.enabled && supported !== false;
  const icon = <TouchIcon sx={{ fontSize: 18 }} />;
  const row = (label: string, hint: string, value: boolean, set: (v: boolean) => void, disabled = false) => (
    <MenuItem
      disabled={disabled}
      onClick={() => set(!value)}
      sx={{ gap: 1.5, fontSize: 13, py: 0.5, justifyContent: 'space-between' }}
    >
      <Box>
        <Box>{label}</Box>
        <Box sx={{ fontSize: 11.5, color: tokens.textSecondary }}>{hint}</Box>
      </Box>
      <Switch size="small" checked={value} tabIndex={-1} inputProps={{ 'aria-label': label }} />
    </MenuItem>
  );
  return (
    <>
      {dock ? (
        <DockButton label="Touch input" active={active} onClick={(e) => setAnchor(e.currentTarget)}>
          {icon}
        </DockButton>
      ) : (
        <Pill title="Touch input" active={active} onClick={(e) => setAnchor(e.currentTarget)} sx={{ px: 1 }}>
          {icon}
        </Pill>
      )}
      <FloatingMenu anchor={anchor} onClose={() => setAnchor(null)} up={dock}>
        {row(
          'Touch input',
          'The pointer acts as a finger',
          settings.enabled,
          (v) => onChange({ enabled: v }),
          supported === false,
        )}
        {row(
          'Show touches',
          'Draw fingertips while touching',
          settings.show,
          (v) => onChange({ show: v }),
          supported === false || !settings.enabled,
        )}
        <Divider sx={{ my: 0.5 }} />
        {supported === false ? (
          <Typography sx={{ px: 2, py: 1, fontSize: 12, color: tokens.textSecondary, maxWidth: 260 }}>
            This Storybook was built with an older addon. Republish it to enable touch input; until then the pointer
            behaves like a mouse.
          </Typography>
        ) : (
          <Box
            component="dl"
            sx={{
              m: 0,
              px: 2,
              py: 0.75,
              display: 'grid',
              gridTemplateColumns: 'auto auto',
              columnGap: 2,
              rowGap: 0.5,
              fontSize: 12,
              opacity: settings.enabled ? 1 : 0.5,
            }}
          >
            {legend(platform).map(([g, how]) => (
              <Box key={g} sx={{ display: 'contents' }}>
                <Box component="dt" sx={{ color: tokens.textSecondary }}>
                  {g}
                </Box>
                <Box component="dd" sx={{ m: 0, color: tokens.text, fontVariantNumeric: 'tabular-nums' }}>
                  {how}
                </Box>
              </Box>
            ))}
          </Box>
        )}
      </FloatingMenu>
    </>
  );
}
