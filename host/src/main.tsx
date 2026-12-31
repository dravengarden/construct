import { CssBaseline, ThemeProvider } from '@mui/material';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installProfile } from './capability';
import { ErrorBoundary } from './ErrorBoundary';
import { installPerf } from './perf';
import { installTelemetry } from './telemetry';
import { ThemeChoiceContext, useThemeChoice } from './theme';

function Root() {
  const { choice, scheme, setChoice, muiTheme } = useThemeChoice();
  return (
    <ThemeChoiceContext.Provider value={{ choice, scheme, setChoice }}>
      <ThemeProvider theme={muiTheme}>
        <CssBaseline />
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </ThemeProvider>
    </ThemeChoiceContext.Provider>
  );
}

installTelemetry();
installProfile();
installPerf();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
