import { CssBaseline, createTheme, type PaletteOptions, ThemeProvider } from '@mui/material';
import type { CSSProperties, ReactNode } from 'react';
import palette from './matrix-palette.json';
import '@fontsource/roboto/latin-400.css';
import '@fontsource/roboto/latin-500.css';
import '@fontsource/roboto/latin-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';

// Resolved Matrix Operator palettes exported from Cowboy's pure theme
// resolver at 0261ae9a5. Use bundled fonts and a narrow subset of the mobile
// factory's overrides; this is not a full Matrix shell visual conformance run.
const makeTheme = (mode: 'dark' | 'light') =>
  createTheme({
    palette: { ...palette[mode].palette, mode } as PaletteOptions,
    shape: { borderRadius: 10 },
    typography: { fontFamily: 'Roboto, sans-serif', fontSize: 14 },
    components: {
      MuiButtonBase: { defaultProps: { disableRipple: true } },
      MuiAlert: { styleOverrides: { icon: { fontSize: '1.375rem' } } },
      MuiChip: { styleOverrides: { root: { borderRadius: '1rem' } } },
    },
  });
const themes = { dark: makeTheme('dark'), light: makeTheme('light') };

export function MatrixTheme({ mode, children }: { mode: 'dark' | 'light'; children: ReactNode }) {
  return (
    <ThemeProvider theme={themes[mode]}>
      <CssBaseline />
      <div
        style={
          {
            ...palette[mode].tokens,
            '--cowboy-font-mono': 'JetBrains Mono, monospace',
            width: '100%',
            height: '100%',
            minHeight: 0,
            background: themes[mode].palette.background.default,
          } as CSSProperties & Record<`--${string}`, string>
        }
        data-theme={mode}
      >
        {children}
      </div>
    </ThemeProvider>
  );
}
