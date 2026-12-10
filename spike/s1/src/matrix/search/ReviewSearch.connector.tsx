import { useAtom, useAtomSet } from '@effect/atom-react';
import { useRead } from '../../construct/use-result';
import { selectedPath } from '../commit/review-commit.model';
import { EMPTY_SEARCH, firstReviewSearchResult } from '../review.domain';
import { ReviewSearchPanelView } from './ReviewSearchPanel.view';
import { modeAtom, queryAtom, reviewSearch } from './review-search.model';

export function ReviewSearchConnector({ sessionId }: { sessionId: string }) {
  const [query, setQuery] = useAtom(queryAtom);
  const [mode, setMode] = useAtom(modeAtom);
  const setSelected = useAtomSet(selectedPath);
  const result = useRead(reviewSearch(sessionId));
  const state = { ...(result.value ?? EMPTY_SEARCH), searching: result.waiting, failed: result.failed };
  return (
    <ReviewSearchPanelView
      query={query}
      mode={mode}
      state={state}
      onQuery={setQuery}
      onMode={() => setMode(mode === 'files' ? 'text' : 'files')}
      onOpen={setSelected}
      onEnter={() => {
        const first = firstReviewSearchResult(state, mode);
        if (first) setSelected(first.path);
      }}
    />
  );
}
