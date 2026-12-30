import { Box, Button, Typography } from '@mui/material';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { error } from './telemetry';
import { tokens } from './tokens';

/** Reports render errors and offers a reload instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(e: Error, info: ErrorInfo) {
    error('host.render_error', e, { component_stack: (info.componentStack ?? '').slice(0, 2000) });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Box
        sx={{
          position: 'fixed',
          inset: 0,
          bottom: 'calc(-1 * var(--screen-gap, 0px))',
          display: 'grid',
          placeItems: 'center',
          bgcolor: tokens.canvas,
        }}
      >
        <Box sx={{ textAlign: 'center', color: tokens.text }}>
          <Typography sx={{ mb: 1.5 }}>Something went wrong; it was recorded.</Typography>
          <Button variant="contained" onClick={() => location.reload()}>
            Reload
          </Button>
        </Box>
      </Box>
    );
  }
}
