import CloseIcon from '@mui/icons-material/Close';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import RefreshIcon from '@mui/icons-material/Refresh';
import { Box, ButtonBase, Collapse, Tooltip, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import type { FrameErrorToastState } from './frameResilience';
import { glassSx, tokens } from './tokens';

/**
 * Compact bottom-right error toast for persistent story errors (never covers
 * the stage centre). Shows the story title, the first error line, and an
 * expandable details section for the stack trace. Auto-dismisses when the
 * frame renders successfully again.
 */
export function FrameErrorToast({
  toast,
  onRetry,
  onDismiss,
}: {
  toast: FrameErrorToastState | null;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const key = toast ? `${toast.frameId}:${toast.at}` : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: collapse details when a new frame error replaces the toast.
  useEffect(() => {
    setExpanded(false);
  }, [key]);

  if (!toast) return null;

  return (
    <Box
      role="alert"
      data-testid="frame-error-toast"
      data-frame-id={toast.frameId}
      sx={{
        ...glassSx,
        position: 'fixed',
        right: 'calc(16px + var(--sar))',
        bottom: 'calc(16px + var(--sab) - var(--screen-gap, 0px))',
        zIndex: 25,
        width: 'min(380px, calc(100vw - 32px - var(--sal) - var(--sar)))',
        maxHeight: 'min(45vh, 340px)',
        display: 'flex',
        flexDirection: 'column',
        borderRadius: '14px',
        borderColor: `color-mix(in srgb, ${tokens.down} 45%, ${tokens.glassBorder})`,
        overflow: 'hidden',
      }}
    >
      <Box sx={{ px: 1.5, py: 1.25, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
          <ErrorOutlineIcon sx={{ fontSize: 16, color: tokens.down, flex: 'none' }} />
          <Typography
            noWrap
            data-testid="frame-error-title"
            sx={{ fontSize: 12.5, fontWeight: 600, color: tokens.text, flex: 1, minWidth: 0 }}
          >
            {toast.storyTitle}
          </Typography>
          <Tooltip title="Reload story" placement="top">
            <ButtonBase
              aria-label="Reload story"
              onClick={onRetry}
              sx={{
                width: 26,
                height: 26,
                borderRadius: 999,
                color: tokens.textSecondary,
                flex: 'none',
                '&:hover': { bgcolor: tokens.hover, color: tokens.text },
              }}
            >
              <RefreshIcon sx={{ fontSize: 15 }} />
            </ButtonBase>
          </Tooltip>
          <Tooltip title="Dismiss error" placement="top">
            <ButtonBase
              aria-label="Dismiss error"
              onClick={onDismiss}
              sx={{
                width: 26,
                height: 26,
                borderRadius: 999,
                color: tokens.textSecondary,
                flex: 'none',
                '&:hover': { bgcolor: tokens.hover, color: tokens.text },
              }}
            >
              <CloseIcon sx={{ fontSize: 15 }} />
            </ButtonBase>
          </Tooltip>
        </Box>
        <Typography
          data-testid="frame-error-summary"
          sx={{
            fontSize: 12,
            lineHeight: 1.4,
            fontFamily: tokens.mono,
            color: tokens.textSecondary,
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
            wordBreak: 'break-word',
          }}
        >
          {toast.firstLine}
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, pt: 0.25 }}>
          {toast.details ? (
            <ButtonBase
              aria-expanded={expanded}
              data-testid="frame-error-details-toggle"
              onClick={() => setExpanded((e) => !e)}
              sx={{
                px: 0.75,
                py: 0.25,
                ml: -0.75,
                borderRadius: '8px',
                fontSize: 11.5,
                fontWeight: 500,
                color: tokens.primary,
                gap: 0.25,
                '&:hover': { bgcolor: tokens.hover },
              }}
            >
              {expanded ? 'Hide details' : 'Details'}
              {expanded ? <ExpandLessIcon sx={{ fontSize: 15 }} /> : <ExpandMoreIcon sx={{ fontSize: 15 }} />}
            </ButtonBase>
          ) : (
            <Box />
          )}
          {toast.capped && (
            <Typography sx={{ fontSize: 11, color: tokens.textMuted }}>Auto-retry limit reached</Typography>
          )}
        </Box>
        {toast.details && (
          <Collapse in={expanded} unmountOnExit>
            <Box
              component="pre"
              data-testid="frame-error-details"
              sx={{
                m: 0,
                mt: 0.5,
                p: 1,
                maxHeight: 160,
                overflow: 'auto',
                borderRadius: '8px',
                bgcolor: tokens.raised,
                border: `1px solid ${tokens.divider}`,
                fontFamily: tokens.mono,
                fontSize: 11,
                lineHeight: 1.45,
                color: tokens.textSecondary,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {toast.details}
            </Box>
          </Collapse>
        )}
      </Box>
    </Box>
  );
}
