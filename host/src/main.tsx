import { CssBaseline, createTheme, ThemeProvider } from '@mui/material';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { tokens } from './tokens';

const theme = createTheme({
  palette: {
    mode: 'dark',
    background: { default: tokens.canvas, paper: tokens.paper },
    primary: { main: tokens.primary },
    text: { primary: tokens.text, secondary: tokens.textSecondary },
    divider: tokens.divider,
    success: { main: tokens.up },
    error: { main: tokens.down },
    warning: { main: tokens.warn },
  },
  shape: { borderRadius: tokens.radius },
  typography: { fontFamily: tokens.font, fontSize: 13 },
  components: {
    MuiButtonBase: { defaultProps: { disableRipple: true } },
    MuiTooltip: { defaultProps: { disableInteractive: true } },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <App />
    </ThemeProvider>
  </StrictMode>,
);
