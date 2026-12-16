import { Schema } from 'effect';

// Projections of Matrix's web/src/review/codeApi.ts at 0261ae9a5.
// Keep wire/schema and presentation types below the service boundary.
export const CommitSummary = Schema.Struct({
  oid: Schema.String,
  parents: Schema.Array(Schema.String),
  author: Schema.String,
  authoredAt: Schema.String,
  subject: Schema.String,
  decorations: Schema.Array(Schema.String),
});
export type CommitSummary = typeof CommitSummary.Type;

export const CommitFile = Schema.Struct({
  path: Schema.String,
  oldPath: Schema.optional(Schema.String),
  status: Schema.Literals(['modified', 'added', 'deleted', 'renamed']),
});
export const CommitDetail = Schema.Struct({
  apiVersion: Schema.Literal(1),
  oid: Schema.String,
  parents: Schema.Array(Schema.String),
  author: Schema.String,
  authorEmail: Schema.String,
  authoredAt: Schema.String,
  message: Schema.String,
  files: Schema.Array(CommitFile),
  filesTruncated: Schema.Boolean,
});
export type CommitDetail = typeof CommitDetail.Type;
export const CommitPatch = Schema.Struct({
  text: Schema.String,
  truncated: Schema.Boolean,
  added: Schema.Number,
  removed: Schema.Number,
});
export type CommitPatch = typeof CommitPatch.Type;

export const ContentMatch = Schema.Struct({
  path: Schema.String,
  line: Schema.Number,
  column: Schema.Number,
  text: Schema.String,
  textTruncated: Schema.Boolean,
});
export const SearchMode = Schema.Literals(['files', 'text']);
export type SearchMode = typeof SearchMode.Type;
export const SearchState = Schema.Struct({
  files: Schema.Array(Schema.String),
  matches: Schema.Array(ContentMatch),
  stopped: Schema.NullOr(Schema.Literals(['limit', 'files', 'bytes', 'deadline'])),
  searching: Schema.Boolean,
  failed: Schema.Boolean,
});
export type SearchState = typeof SearchState.Type;
export const EMPTY_SEARCH: SearchState = {
  files: [],
  matches: [],
  stopped: null,
  searching: false,
  failed: false,
};

export class ReviewUnavailable extends Schema.TaggedError<ReviewUnavailable>()('ReviewUnavailable', {
  operation: Schema.String,
  message: Schema.String,
}) {}

export const DocumentError = Schema.Union([Schema.Number, Schema.Literal('network')]);
export type DocumentError = typeof DocumentError.Type;
export type DocumentTargetKind = 'diff' | 'source';

export function shortOid(oid: string): string {
  return oid.slice(0, 8);
}

export function commitBody(message: string, subject: string): string {
  const normalized = message.replaceAll('\r\n', '\n').trim();
  const [firstLine = '', ...remainingLines] = normalized.split('\n');
  if (firstLine.trim() !== subject.trim()) return normalized;
  return remainingLines.join('\n').trim();
}

export function firstReviewSearchResult(
  state: SearchState,
  mode: SearchMode,
): { path: string; line?: number } | undefined {
  if (mode === 'text') {
    const match = state.matches[0];
    return match ? { path: match.path, line: match.line } : undefined;
  }
  const path = state.files[0];
  return path ? { path } : undefined;
}
