import { CssBaseline, ThemeProvider } from '@mui/material';
import { createRoot } from 'react-dom/client';
import { canvasDocumentPolicySchema } from '../../../shared/canvasNavigation';
import { installProfile } from '../capability';
import { ErrorBoundary } from '../ErrorBoundary';
import { installPerf } from '../perf';
import { installTelemetry } from '../telemetry';
import { ThemeChoiceContext, useThemeChoice } from '../theme';
import { CanvasDocument } from './CanvasDocument';

const policy = canvasDocumentPolicySchema.parse(
  JSON.parse(document.getElementById('construct-canvas-policy')?.textContent ?? 'null'),
);
if (policy.origin === location.origin) throw new Error('Renderer must have a distinct origin');
function Root() {
  const { choice, scheme, setChoice, muiTheme } = useThemeChoice();
  return (
    <ThemeChoiceContext.Provider value={{ choice, scheme, setChoice }}>
      <ThemeProvider theme={muiTheme}>
        <CssBaseline />
        <ErrorBoundary>
          <CanvasDocument policy={policy} />
        </ErrorBoundary>
      </ThemeProvider>
    </ThemeChoiceContext.Provider>
  );
}
installTelemetry();
installProfile();
installPerf();
createRoot(document.getElementById('root')!).render(<Root />);
