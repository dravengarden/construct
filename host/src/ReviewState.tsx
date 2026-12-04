import { Alert, Box, Button, Typography } from '@mui/material';
import type { ReviewDetail } from '../../shared/types';
import { tokens } from './tokens';

/** A paste-ready instruction for the agent that owns the review file. */
export function agentPrompt(r: ReviewDetail): string {
  const lines = [`Storybook Review "${r.id}" needs attention: ${r.message ?? r.state}.`, `Review file: ${r.path}`];
  if (r.errors.length) {
    lines.push('Errors:');
    for (const e of r.errors) lines.push(`- ${e.path}: ${e.message}${e.hint ? ` (hint: ${e.hint})` : ''}`);
  }
  if (r.state === 'missing') {
    lines.push(
      `Recreate the file (or write a new one) and run \`storybook-review register <file>\`, or run \`storybook-review unregister ${r.id}\` if the review is finished.`,
    );
  } else if (r.state === 'unreachable') {
    lines.push(
      'Republish the Storybook (storybook-preview publish), update "storybook" if the URL changed, then `storybook-review check <file>`.',
    );
  } else {
    lines.push(`Fix the file, then run \`storybook-review check ${r.path}\`; the service reloads it automatically.`);
  }
  return lines.join('\n');
}

const TITLES: Record<string, string> = {
  missing: 'The review file is gone',
  invalid: 'The review file has errors',
  unreachable: 'The Storybook is unreachable',
  loading: 'Loading the review…',
};

function Actions({
  review,
  onCopyPrompt,
  onExport,
  onHide,
}: {
  review: ReviewDetail;
  onCopyPrompt: () => void;
  onExport: () => void;
  onHide: () => void;
}) {
  return (
    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
      <Button size="small" variant="contained" onClick={onCopyPrompt}>
        Copy note for the agent
      </Button>
      {review.openComments > 0 && (
        <Button size="small" variant="outlined" onClick={onExport}>
          Copy {review.openComments} open comment{review.openComments === 1 ? '' : 's'}
        </Button>
      )}
      {review.state === 'missing' && (
        <Button size="small" onClick={onHide}>
          Hide from list
        </Button>
      )}
    </Box>
  );
}

function ErrorList({ review }: { review: ReviewDetail }) {
  if (!review.errors.length) return null;
  return (
    <Box component="ul" sx={{ m: 0, pl: 2.5, fontFamily: tokens.mono, fontSize: 12 }}>
      {review.errors.slice(0, 8).map((e) => (
        <li key={`${e.path}:${e.message}`}>
          <b>{e.path}</b>: {e.message}
          {e.hint && <span style={{ color: tokens.textMuted }}> — {e.hint}</span>}
        </li>
      ))}
      {review.errors.length > 8 && <li>…and {review.errors.length - 8} more</li>}
    </Box>
  );
}

/** Banner over a still-rendering review (last good version). */
export function ReviewStateBanner(props: {
  review: ReviewDetail;
  onCopyPrompt: () => void;
  onExport: () => void;
  onHide: () => void;
}) {
  const r = props.review;
  if (r.state === 'ok' || r.state === 'loading') return null;
  return (
    <Alert
      severity={r.state === 'missing' ? 'info' : 'warning'}
      sx={{ position: 'absolute', top: 12, left: 12, right: 12, zIndex: 11, alignItems: 'flex-start' }}
    >
      <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
        {TITLES[r.state]} — showing the last good version
        {r.missingSince ? ` (missing since ${new Date(r.missingSince).toLocaleString()})` : ''}
      </Typography>
      <Typography sx={{ fontSize: 12, mb: 0.5 }}>{r.message}</Typography>
      <Typography sx={{ fontSize: 11, color: tokens.textMuted, fontFamily: tokens.mono, mb: 0.5 }}>{r.path}</Typography>
      <ErrorList review={r} />
      <Box sx={{ mt: 1 }}>
        <Actions {...props} />
      </Box>
    </Alert>
  );
}

/** Full-stage state when nothing can be rendered. */
export function ReviewStatePanel(props: {
  review: ReviewDetail;
  onCopyPrompt: () => void;
  onExport: () => void;
  onHide: () => void;
}) {
  const r = props.review;
  return (
    <Box sx={{ flex: 1, display: 'grid', placeItems: 'center', bgcolor: tokens.stage, p: 4 }}>
      <Box sx={{ maxWidth: 560, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Typography variant="h6">{TITLES[r.state] ?? r.title}</Typography>
        <Typography sx={{ fontSize: 14, color: tokens.textSecondary }}>{r.message}</Typography>
        <Typography sx={{ fontSize: 12, color: tokens.textMuted, fontFamily: tokens.mono, wordBreak: 'break-all' }}>
          {r.path}
        </Typography>
        <ErrorList review={r} />
        {r.openComments > 0 && (
          <Typography sx={{ fontSize: 13 }}>
            Your {r.openComments} open comment{r.openComments === 1 ? ' is' : 's are'} kept.
          </Typography>
        )}
        <Actions {...props} />
      </Box>
    </Box>
  );
}
