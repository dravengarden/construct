// Port of Matrix ReviewSearchResults.tsx @ 0261ae9a5; the async hook is now a Model.
import { DescriptionOutlined } from '@mui/icons-material';
import {
  Alert,
  Box,
  CircularProgress,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Typography,
} from '@mui/material';
import type { SearchMode as ReviewSearchMode, SearchState as ReviewSearchState } from '../review.domain';

const STOPPED: Record<NonNullable<ReviewSearchState['stopped']>, string> = {
  limit: 'Showing the first 100 matches. Refine the search to see more.',
  files: 'Stopped after scanning the file limit; some files were not searched.',
  bytes: 'Stopped after scanning the size limit; some files were not searched.',
  deadline: 'Stopped at the time limit; some files were not searched.',
};

function splitPath(path: string): [string, string | undefined] {
  const split = path.lastIndexOf('/');
  return split >= 0 ? [path.slice(split + 1), path.slice(0, split)] : [path, undefined];
}

const mono = {
  noWrap: true,
  fontFamily: 'var(--cowboy-font-mono)',
  fontSize: '0.875rem',
};

export function ReviewSearchResults({
  state,
  mode,
  onOpen,
}: {
  state: ReviewSearchState;
  mode: ReviewSearchMode;
  onOpen: (path: string, line?: number) => void;
}): React.JSX.Element {
  const count = mode === 'text' ? state.matches.length : state.files.length;
  if (state.searching && count === 0) {
    return (
      <Box sx={{ display: 'grid', placeItems: 'center', pt: 6 }}>
        <CircularProgress size={24} />
      </Box>
    );
  }
  if (state.failed) {
    return (
      <Alert severity="error">{mode === 'text' ? 'Text search is unavailable' : 'File search is unavailable'}</Alert>
    );
  }
  if (count === 0) {
    return (
      <Typography color="text.secondary" textAlign="center" sx={{ pt: 6 }}>
        {mode === 'text' ? (state.stopped ? STOPPED[state.stopped] : 'No matching text') : 'No matching files'}
      </Typography>
    );
  }
  if (mode === 'files') {
    return (
      <List disablePadding>
        {state.files.map((path) => {
          const [name, directory] = splitPath(path);
          return (
            <ListItemButton key={path} onClick={() => onOpen(path)} sx={{ minHeight: 48, borderRadius: 2 }}>
              <ListItemIcon sx={{ minWidth: 34, color: 'text.secondary' }}>
                <DescriptionOutlined fontSize="small" />
              </ListItemIcon>
              <ListItemText
                primary={name}
                secondary={directory}
                slotProps={{ primary: mono, secondary: { noWrap: true } }}
              />
            </ListItemButton>
          );
        })}
      </List>
    );
  }
  return (
    <>
      {state.stopped && (
        <Typography variant="caption" color="text.secondary" component="div" sx={{ px: 1.5, pb: 0.5 }}>
          {STOPPED[state.stopped]}
        </Typography>
      )}
      <List disablePadding data-review-text-results>
        {state.matches.map((match) => (
          <ListItemButton
            key={`${match.path}:${match.line}`}
            onClick={() => onOpen(match.path, match.line)}
            sx={{ minHeight: 48, borderRadius: 2 }}
          >
            <ListItemText
              primary={match.text.trim() || ' '}
              secondary={`${match.path}:${match.line}`}
              slotProps={{ primary: mono, secondary: { noWrap: true } }}
            />
          </ListItemButton>
        ))}
      </List>
    </>
  );
}
