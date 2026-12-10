// Port of Matrix DocumentLoadErrorView.tsx @ 0261ae9a5 (pure view).

import { Refresh } from '@mui/icons-material';
import { Box, Button, Stack, Typography } from '@mui/material';

import type { DocumentError, DocumentTargetKind } from '../review.domain';

export function DocumentLoadErrorView({
  error,
  targetKind,
  onRetry,
}: {
  error: DocumentError;
  targetKind: DocumentTargetKind;
  onRetry: () => void;
}): React.JSX.Element {
  const missing = error === 404;
  const unsupported = error === 415;
  const invalid = error === 400;
  const retryable = !missing && !unsupported && !invalid;
  return (
    <Box
      role="alert"
      sx={{
        flex: 1,
        minHeight: 0,
        display: 'grid',
        placeItems: 'center',
        px: 3,
        py: 6,
      }}
    >
      <Stack alignItems="center" spacing={1.25} sx={{ width: 'min(100%, 420px)', textAlign: 'center' }}>
        <Box
          sx={{
            width: 48,
            height: 48,
            display: 'grid',
            placeItems: 'center',
            borderRadius: '50%',
            color: 'error.main',
            bgcolor: 'color-mix(in srgb, var(--cb-status-error-solid) 10%, transparent)',
          }}
        >
          <Refresh />
        </Box>
        <Typography variant="subtitle1" fontWeight={750}>
          {missing
            ? 'This file is no longer available'
            : unsupported
              ? 'This is a binary file'
              : invalid
                ? 'This file can’t be opened'
                : targetKind === 'diff'
                  ? 'Couldn’t load this diff'
                  : 'Couldn’t load this file'}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {missing
            ? 'It may have been moved or deleted in the worktree.'
            : unsupported
              ? 'Matrix can preview text, images, SVG, and Mermaid files, but not compiled programs or other binary data.'
              : invalid
                ? 'The saved path or file snapshot is no longer valid.'
                : 'The connection may have been interrupted. Your tabs and reading position are preserved.'}
        </Typography>
        {retryable && (
          <Button
            variant="contained"
            startIcon={<Refresh />}
            onClick={onRetry}
            sx={{ mt: 0.75, textTransform: 'none', borderRadius: 2 }}
          >
            Try again
          </Button>
        )}
      </Stack>
    </Box>
  );
}
