import { createTheme, type Theme } from '@mui/material';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type ThemeChoice = 'light' | 'dark' | 'auto';
export type Scheme = 'light' | 'dark';

const KEY = 'construct-theme';

const PALETTES: Record<Scheme, Record<string, string>> = {
  dark: {
    canvas: '#1e1f22',
    dot: 'rgba(255,255,255,0.10)',
    'dot-hot': 'rgba(255,255,255,0.55)',
    glow: 'rgba(138,180,248,0.22)',
    paper: '#26272b',
    raised: '#2c2d31',
    glass: 'rgba(38,39,43,0.62)',
    'glass-solid': 'rgba(38,39,43,0.95)',
    'glass-border': 'rgba(255,255,255,0.08)',
    text: '#ececf1',
    'text-2': '#b4b5bd',
    'text-3': '#86878f',
    divider: 'rgba(255,255,255,0.10)',
    hover: 'rgba(255,255,255,0.06)',
    selected: 'rgba(255,255,255,0.10)',
    primary: '#a8c7fa',
    'frame-bg': '#2a2b2f',
    shadow: '0 10px 40px rgba(0,0,0,0.35), 0 1px 0 rgba(255,255,255,0.04) inset',
  },
  light: {
    canvas: '#eceef1',
    dot: 'rgba(0,0,0,0.12)',
    'dot-hot': 'rgba(0,0,0,0.45)',
    glow: 'rgba(26,115,232,0.16)',
    paper: '#ffffff',
    raised: '#f6f7f9',
    glass: 'rgba(255,255,255,0.68)',
    'glass-solid': 'rgba(255,255,255,0.95)',
    'glass-border': 'rgba(0,0,0,0.08)',
    text: '#1f1f22',
    'text-2': '#4a4b52',
    'text-3': '#7a7b83',
    divider: 'rgba(0,0,0,0.10)',
    hover: 'rgba(0,0,0,0.05)',
    selected: 'rgba(0,0,0,0.08)',
    primary: '#0b57d0',
    'frame-bg': '#ffffff',
    shadow: '0 10px 40px rgba(0,0,0,0.10), 0 1px 2px rgba(0,0,0,0.06)',
  },
};

function systemScheme(): Scheme {
  return globalThis.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function loadChoice(): ThemeChoice {
  const v = globalThis.localStorage?.getItem(KEY);
  return v === 'light' || v === 'dark' || v === 'auto' ? v : 'auto';
}

/** Theme choice (persisted), the resolved scheme, CSS variables, and the MUI theme. */
export function useThemeChoice(): {
  choice: ThemeChoice;
  scheme: Scheme;
  setChoice: (c: ThemeChoice) => void;
  muiTheme: Theme;
} {
  const [choice, setChoiceState] = useState<ThemeChoice>(loadChoice);
  const [system, setSystem] = useState<Scheme>(systemScheme);
  useEffect(() => {
    const mq = globalThis.matchMedia?.('(prefers-color-scheme: light)');
    const on = () => setSystem(systemScheme());
    mq?.addEventListener('change', on);
    return () => mq?.removeEventListener('change', on);
  }, []);
  const scheme: Scheme = choice === 'auto' ? system : choice;
  useEffect(() => {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(PALETTES[scheme])) root.style.setProperty(`--construct-${k}`, v);
    root.style.colorScheme = scheme;
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', scheme);
  }, [scheme]);
  const setChoice = (c: ThemeChoice) => {
    localStorage.setItem(KEY, c);
    setChoiceState(c);
  };
  const muiTheme = useMemo(() => {
    const p = PALETTES[scheme];
    return createTheme({
      palette: {
        mode: scheme,
        background: { default: p.canvas!, paper: p.paper! },
        primary: { main: p.primary! },
        text: { primary: p.text!, secondary: p['text-2']! },
        divider: p.divider!,
        warning: { main: '#f5a524' },
      },
      shape: { borderRadius: 12 },
      typography: {
        fontFamily: '"Google Sans Text", "Google Sans", system-ui, -apple-system, "Segoe UI", sans-serif',
        fontSize: 13,
      },
      components: {
        MuiButtonBase: { defaultProps: { disableRipple: true } },
        MuiButton: { styleOverrides: { root: { textTransform: 'none', borderRadius: 999 } } },
        MuiTooltip: { defaultProps: { disableInteractive: true } },
        MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      },
    });
  }, [scheme]);
  return { choice, scheme, setChoice, muiTheme };
}

export const ThemeChoiceContext = createContext<{
  choice: ThemeChoice;
  scheme: Scheme;
  setChoice: (c: ThemeChoice) => void;
}>({
  choice: 'auto',
  scheme: 'dark',
  setChoice: () => undefined,
});

export const useThemeControls = () => useContext(ThemeChoiceContext);
