import { Stack, TextField, ToggleButton, Typography } from '@mui/material';
import type { SearchMode, SearchState } from '../review.domain';
import { ReviewSearchResults } from './ReviewSearchResults.view';

export function ReviewSearchPanelView({
  query,
  mode,
  state,
  onQuery,
  onMode,
  onOpen,
  onEnter,
}: {
  query: string;
  mode: SearchMode;
  state: SearchState;
  onQuery: (query: string) => void;
  onMode: () => void;
  onOpen: (path: string, line?: number) => void;
  onEnter: () => void;
}) {
  return (
    <Stack sx={{ height: '100%', minHeight: 0, overflow: 'auto', p: 1 }} spacing={1}>
      <Typography variant="subtitle2">Review · Search</Typography>
      <Stack direction="row" spacing={0.5}>
        <TextField
          size="small"
          fullWidth
          label={mode === 'text' ? 'Find text' : 'Find a file'}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) onEnter();
          }}
        />
        <ToggleButton value="text" size="small" selected={mode === 'text'} onChange={onMode}>
          Text
        </ToggleButton>
      </Stack>
      <ReviewSearchResults state={state} mode={mode} onOpen={onOpen} />
    </Stack>
  );
}
