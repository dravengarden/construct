import { CssBaseline, ThemeProvider } from '@mui/material';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ThemeChoiceContext, useThemeChoice } from './theme';

function Root() {
  const { choice, scheme, setChoice, muiTheme } = useThemeChoice();
  return (
    <ThemeChoiceContext.Provider value={{ choice, scheme, setChoice }}>
      <ThemeProvider theme={muiTheme}>
        <CssBaseline />
        <App />
      </ThemeProvider>
    </ThemeChoiceContext.Provider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
