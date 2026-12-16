// Port of the CommitPatch presentation in Matrix ReviewCommit.tsx @ 0261ae9a5.
// Scroll callbacks are props; request ownership is in the Model.
import { Alert, Box, CircularProgress, Stack } from '@mui/material';
import { useLayoutEffect, useRef } from 'react';
import type { CommitPatchProps } from '../../src/matrix/commit/CommitPatch.view';

export function DraftPatchView({
  patch,
  error,
  scrollTop,
  onScroll,
  variant,
  accent,
}: CommitPatchProps & { variant: string; accent: string }): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!patch || restored.current) return;
    const frame = requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (!el) return;
      el.scrollTop = Math.min(scrollTop, Math.max(0, el.scrollHeight - el.clientHeight));
      restored.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [patch, scrollTop]);

  const allLines = patch?.text.split('\n') ?? [];
  const lines = allLines.slice(0, 5_000);
  return (
    <Stack component="main" sx={{ height: 1, minHeight: 0 }}>
      <Box sx={{ px: 1.5, py: 1, color: accent, fontWeight: 700 }}>{variant} patch reader</Box>
      <Box
        ref={scrollRef}
        data-review-commit-patch
        data-variant={variant}
        data-mobile-overflow-layer="true"
        onScroll={(event) => {
          if (restored.current) onScroll(event.currentTarget.scrollTop);
        }}
        sx={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          fontFamily: 'var(--matrix-font-mono)',
          fontSize: '0.8rem',
          borderLeft: `4px solid ${accent}`,
          bgcolor: 'action.hover',
          lineHeight: 1.55,
        }}
      >
        {error ? (
          <Alert severity="error">Couldn’t load this patch</Alert>
        ) : !patch ? (
          <Box sx={{ display: 'grid', placeItems: 'center', pt: 8 }}>
            <CircularProgress size={24} />
          </Box>
        ) : (
          lines.map((line, index) => (
            <Box
              // biome-ignore lint/suspicious/noArrayIndexKey: a patch line is identified by its immutable position; identical text can repeat.
              key={`${index}:${line}`}
              component="div"
              sx={{
                minWidth: 'max-content',
                px: 1.5,
                whiteSpace: 'pre',
                color:
                  line.startsWith('+') && !line.startsWith('+++')
                    ? 'success.main'
                    : line.startsWith('-') && !line.startsWith('---')
                      ? 'error.main'
                      : line.startsWith('@@')
                        ? 'primary.main'
                        : 'text.secondary',
              }}
            >
              {line || ' '}
            </Box>
          ))
        )}
        {patch && (patch.truncated || allLines.length > lines.length) && (
          <Alert severity="info">Large patch preview truncated</Alert>
        )}
      </Box>
    </Stack>
  );
}
