import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';
import { tracked } from '../../construct/work';
import { AppRuntime } from '../app-runtime';
import { type CommitDetail, commitBody, shortOid } from '../review.domain';
import { ReviewData } from '../review.service';

export const selectedPath = Atom.keepAlive(Atom.make<string | undefined>(undefined));
export const scrollPositions = Atom.keepAlive(Atom.make<Readonly<Record<string, number>>>({}));

// Family keys are stable strings, not fresh object identities on each render.
export function commitKey(sessionId: string, oid: string): string {
  return JSON.stringify([sessionId, oid]);
}
function decodeKey(key: string): readonly [string, string] {
  const [session, oid] = JSON.parse(key) as [string, string];
  return [session, oid];
}

export const commitDetail = Atom.family((key: string) =>
  AppRuntime.atom(
    tracked(
      'commit detail',
      Effect.gen(function* () {
        const [session, oid] = decodeKey(key);
        const data = yield* ReviewData;
        return yield* data.commit(session, oid);
      }),
    ),
  ).pipe(Atom.withLabel('commit detail')),
);

// Key the asynchronous patch by path too; a newly selected file must
// never display a previous file's patch while its own request is pending.
export function patchKey(modelKey: string, path: string): string {
  return JSON.stringify([modelKey, path]);
}
export const commitPatch = Atom.family((key: string) =>
  AppRuntime.atom(
    tracked(
      'commit patch',
      Effect.gen(function* () {
        const [modelKey, path] = decodeKey(key);
        const [session, oid] = decodeKey(modelKey);
        const data = yield* ReviewData;
        return yield* data.patch(session, oid, path);
      }),
    ),
  ).pipe(Atom.withLabel('commit patch')),
);

export function overviewText(detail: CommitDetail | undefined, subject: string) {
  return {
    body: detail ? commitBody(detail.message, subject) : '',
    authoredLabel: detail
      ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(
          new Date(detail.authoredAt),
        )
      : '',
    oidLabel: detail ? shortOid(detail.oid) : '',
  };
}
