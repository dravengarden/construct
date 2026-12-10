// Port of Matrix ReviewCommit.tsx @ 0261ae9a5. Domain/model state is supplied as props.
import { CommitOutlined, DescriptionOutlined } from '@mui/icons-material';
import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  List,
  ListItemButton,
  ListItemText,
  Stack,
  Typography,
} from '@mui/material';
import { useLayoutEffect, useRef } from 'react';
import type { CommitDetail, CommitSummary } from '../review.domain';

export interface CommitOverviewProps {
  commit: CommitSummary;
  detail: CommitDetail | undefined;
  error: boolean;
  body: string;
  authoredLabel: string;
  oidLabel: string;
  scrollTop: number;
  onSelectPath: (path: string) => void;
  onScroll: (top: number) => void;
}

export function CommitOverviewView({
  commit,
  detail,
  error,
  body,
  authoredLabel,
  oidLabel,
  scrollTop,
  onSelectPath,
  onScroll,
}: CommitOverviewProps): React.JSX.Element {
  const overviewScrollRef = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!detail || restored.current) return;
    const frame = requestAnimationFrame(() => {
      const el = overviewScrollRef.current;
      if (!el) return;
      el.scrollTop = Math.min(scrollTop, Math.max(0, el.scrollHeight - el.clientHeight));
      restored.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [detail, scrollTop]);
  return (
    <Box
      ref={overviewScrollRef}
      component="main"
      data-review-commit
      data-mobile-overflow-layer="true"
      onScroll={(event) => {
        if (restored.current) onScroll(event.currentTarget.scrollTop);
      }}
      sx={{
        flex: 1,
        minHeight: 0,
        px: 2,
        py: 2,
        overflowY: 'auto',
        overscrollBehaviorY: 'contain',
        touchAction: 'pan-y pinch-zoom',
        WebkitOverflowScrolling: 'touch',
      }}
    >
      {error ? (
        <Alert severity="error">Couldn’t load this commit</Alert>
      ) : !detail ? (
        <Box sx={{ display: 'grid', placeItems: 'center', pt: 8 }}>
          <CircularProgress size={24} />
        </Box>
      ) : (
        <Stack spacing={2.5}>
          <Box
            sx={{
              p: 2,
              border: 1,
              borderColor: 'divider',
              borderRadius: 3,
              bgcolor: 'action.hover',
            }}
          >
            <Stack direction="row" spacing={1.25} alignItems="flex-start">
              <CommitOutlined color="primary" sx={{ mt: 0.25 }} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="subtitle1" fontWeight={700}>
                  {commit.subject}
                </Typography>
                {body && (
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{
                      mt: 1,
                      whiteSpace: 'pre-wrap',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {body}
                  </Typography>
                )}
                <Typography variant="caption" color="text.secondary" sx={{ mt: 1.5, display: 'block' }}>
                  {detail.author} · {authoredLabel}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {oidLabel} · {detail.parents.length > 1 ? 'Merge' : 'Commit'}
                </Typography>
              </Box>
            </Stack>
          </Box>

          <Box>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
              <DescriptionOutlined color="action" fontSize="small" />
              <Typography variant="overline" color="text.secondary">
                {detail.files.length} changed files
              </Typography>
            </Stack>
            <List
              disablePadding
              sx={{
                border: 1,
                borderColor: 'divider',
                borderRadius: 3,
                overflow: 'hidden',
              }}
            >
              {detail.files.map((file) => (
                <ListItemButton
                  key={`${file.oldPath ?? ''}:${file.path}`}
                  onClick={() => onSelectPath(file.path)}
                  sx={{
                    minHeight: 56,
                    gap: 1,
                    borderBottom: 1,
                    borderColor: 'divider',
                    '&:last-child': { borderBottom: 0 },
                  }}
                >
                  <Chip size="small" label={file.status.slice(0, 1).toUpperCase()} sx={{ minWidth: 28 }} />
                  <ListItemText
                    primary={file.path}
                    secondary={file.oldPath ? `from ${file.oldPath}` : undefined}
                    slotProps={{ primary: { variant: 'body2', sx: { overflowWrap: 'anywhere' } } }}
                  />
                </ListItemButton>
              ))}
            </List>
            {detail.filesTruncated && (
              <Alert severity="info" sx={{ mt: 1 }}>
                Showing the first 1,000 files
              </Alert>
            )}
          </Box>
        </Stack>
      )}
    </Box>
  );
}
