import { Clock, Effect, Layer, Schema, SubscriptionRef } from 'effect';
import { entitySeed } from '../construct/seed';
import {
  CommitDetail,
  CommitFile,
  CommitPatch,
  CommitSummary,
  EMPTY_SEARCH,
  ReviewUnavailable,
  type SearchState,
} from './review.domain';
import { FixtureMarker, ReviewData } from './review.service';

export const sampleCommit = Schema.decodeUnknownSync(CommitSummary)({
  oid: 'a31fdc807abc0012',
  parents: ['907cc1c5'],
  author: 'Sample Author',
  authoredAt: '2026-06-01T10:15:00Z',
  subject: 'Keep review navigation stable',
  decorations: ['main'],
});

const sampleDetail = Schema.decodeUnknownSync(CommitDetail)({
  apiVersion: 1,
  oid: sampleCommit.oid,
  parents: sampleCommit.parents,
  author: sampleCommit.author,
  authorEmail: 'fixture@example.invalid',
  authoredAt: sampleCommit.authoredAt,
  message: `${sampleCommit.subject}\n\nPreserve selection during a worktree refresh.\nKeep the previous scroll position when returning to the commit overview.`,
  files: [
    { path: 'web/src/review/reader.ts', status: 'modified' },
    { path: 'web/src/review/reader.test.ts', status: 'added' },
    { path: 'docs/review-navigation.md', oldPath: 'docs/old-review.md', status: 'renamed' },
  ],
  filesTruncated: false,
});

export interface FixtureAudit {
  acquired: number;
  released: number;
  started: number;
  finished: number;
  interrupted: number;
  times: number[];
}
export function makeAudit(): FixtureAudit {
  return { acquired: 0, released: 0, started: 0, finished: 0, interrupted: 0, times: [] };
}

export function marker(name: string) {
  return Layer.succeed(FixtureMarker, { name });
}

// A fresh service and in-memory request counter are allocated per Layer scope,
// never at module evaluation. FixtureAudit is an optional test observer only.
export function reviewFixture(
  name: string,
  options: { latency?: number; fail?: boolean; audit?: FixtureAudit } & (
    | { files?: undefined; storyId?: never }
    | { files: number; storyId: string }
  ) = {},
) {
  const audit = options.audit;
  const latency = options.latency ?? 70;
  const detail: CommitDetail =
    options.files === undefined
      ? sampleDetail
      : {
          ...sampleDetail,
          files: Array.from({ length: options.files }, (_, i) => generatedFile(options.storyId, name, i)),
        };
  return Layer.effect(
    ReviewData,
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          if (audit) audit.acquired++;
        }),
        () =>
          Effect.sync(() => {
            if (audit) audit.released++;
          }),
      );
      const calls = yield* SubscriptionRef.make(0);
      function request<A>(operation: string, value: A) {
        return Effect.gen(function* () {
          yield* SubscriptionRef.update(calls, (count) => count + 1);
          if (audit) {
            audit.started++;
            audit.times.push(yield* Clock.currentTimeMillis);
          }
          yield* Effect.sleep(latency);
          if (options.fail) return yield* new ReviewUnavailable({ operation, message: 'Fixture read failed' });
          if (audit) audit.finished++;
          return value;
        }).pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (exit._tag === 'Failure' && audit)
                audit.interrupted += exit.cause.reasons.some((r) => r._tag === 'Interrupt') ? 1 : 0;
            }),
          ),
        );
      }
      return {
        label: name,
        calls,
        commit: (_sessionId, _oid) => request('commit', detail),
        patch: (_sessionId, _oid, path) =>
          request(
            'patch',
            Schema.decodeUnknownSync(CommitPatch)({
              text: `diff --git a/${path} b/${path}\n@@ -12,3 +12,3 @@\n-const selection = undefined;\n+const selection = previous.path;\n return selection;\n`,
              truncated: false,
              added: 1,
              removed: 1,
            }),
          ),
        search: (_sessionId, query, mode) => {
          const files = detail.files.filter((file) => file.path.toLowerCase().includes(query.toLowerCase()));
          const state: SearchState =
            mode === 'files'
              ? { ...EMPTY_SEARCH, files: files.map((file) => file.path) }
              : {
                  ...EMPTY_SEARCH,
                  matches: detail.files
                    .filter(() => 'selection'.includes(query.toLowerCase()))
                    .map((file) => ({
                      path: file.path,
                      line: 13,
                      column: 7,
                      text: 'const selection = previous.path;',
                      textTruncated: false,
                    })),
                };
          return request('search', state);
        },
      };
    }),
  );
}

export function generatedFile(storyId: string, fixtureName: string, index: number) {
  const entityPath = `files/${index}`;
  const seed = entitySeed(storyId, fixtureName, entityPath);
  return Schema.decodeUnknownSync(CommitFile)({
    path: `web/src/review/row-${index}-${seed.toString(16).slice(0, 5)}.ts`,
    status: (['modified', 'added', 'deleted'] as const)[seed % 3],
  });
}

export const fixtureAudit = makeAudit();
