import { Box, Typography } from '@mui/material';
import type { Board } from '../../shared/types';
import { tokens } from './tokens';

function Heading({ children }: { children: string }) {
  return (
    <Typography
      sx={{ px: 2.25, pt: 1, pb: 0.5, fontSize: 11, fontWeight: 600, color: tokens.textMuted, letterSpacing: 0.4 }}
    >
      {children}
    </Typography>
  );
}

export function BoardsPanel({
  boards,
  boardKey,
  onPick,
}: {
  boards: Board[];
  boardKey: string | null;
  onPick: (b: Board) => void;
}) {
  const drafts = boards.filter((b) => b.draft);
  const rest = boards.filter((b) => !b.draft);
  const row = (b: Board) => (
    <Box
      key={b.key}
      onClick={() => onPick(b)}
      title={b.importPath}
      sx={{
        mx: 1,
        px: 1.25,
        py: 0.85,
        borderRadius: '10px',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        bgcolor: b.key === boardKey ? tokens.selected : 'transparent',
        '&:hover': { bgcolor: b.key === boardKey ? tokens.selected : tokens.hover },
      }}
    >
      <Typography noWrap sx={{ fontSize: 13, flex: 1 }}>
        {b.title.replace(/^Drafts\//, '')}
      </Typography>
      <Typography sx={{ fontSize: 11, color: tokens.textMuted }}>{b.stories.length}</Typography>
    </Box>
  );
  return (
    <Box sx={{ py: 1 }}>
      {drafts.length > 0 && (
        <>
          <Heading>Drafts</Heading>
          {drafts.map(row)}
        </>
      )}
      {rest.length > 0 && (
        <>
          <Heading>{drafts.length ? 'All boards' : 'Boards'}</Heading>
          {rest.map(row)}
        </>
      )}
    </Box>
  );
}
