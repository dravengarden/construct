import { ArrowBack } from '@mui/icons-material';
import { Box, Button, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';

// The original ReviewCommit is the main reader. This minimal outer navigation
// replaces its Mobile review tab shell, which lives outside our port boundary.
export function CommitScreenView({
  path,
  onBack,
  children,
}: {
  path?: string;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <Stack sx={{ height: '100%', minHeight: 0, bgcolor: 'background.default' }}>
      <Box
        sx={{
          minHeight: 48,
          px: 1.5,
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        {path ? (
          <Button startIcon={<ArrowBack />} onClick={onBack}>
            Commit overview
          </Button>
        ) : (
          <Typography variant="subtitle2">Review · Commit</Typography>
        )}
        {path && (
          <Typography variant="caption" noWrap>
            {path}
          </Typography>
        )}
      </Box>
      {children}
    </Stack>
  );
}
