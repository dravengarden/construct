import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';
import { tracked } from '../../construct/work';
import { AppRuntime } from '../app-runtime';
import { EMPTY_SEARCH, type SearchMode } from '../review.domain';
import { ReviewData } from '../review.service';

export const queryAtom = Atom.keepAlive(Atom.make(''));
export const modeAtom = Atom.keepAlive(Atom.make<SearchMode>('files'));
export const revisionAtom = Atom.keepAlive(Atom.make(0));

export const reviewSearch = Atom.family((session: string) =>
  AppRuntime.atom((get) => {
    const query = get(queryAtom).trim();
    const mode = get(modeAtom);
    get(revisionAtom);
    if (!query) return Effect.succeed(EMPTY_SEARCH);
    return tracked(
      'review search',
      Effect.gen(function* () {
        // Dropping/re-evaluating the atom interrupts the old debounce/request.
        const data = yield* ReviewData;
        yield* Effect.sleep(mode === 'text' ? 300 : 180);
        return yield* data.search(session, query, mode);
      }),
    );
  }).pipe(Atom.withLabel('review search')),
);
