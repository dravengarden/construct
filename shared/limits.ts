/** Service limits (plan §7.2). */
export const LIMITS = {
  commentBodyBytes: 8 * 1024,
  contextBytes: 16 * 1024,
  targetBytes: 16 * 1024,
  commentsPerReview: 5000,
  requestBodyBytes: 64 * 1024,
  maxConnections: 64,
  maxSseClients: 8,
  manifestBytes: 5 * 1024 * 1024,
  sitesRegistryBytes: 32 * 1024 * 1024,
  noteBytes: 4 * 1024,
  /** Registered review files are stat'ed this often. */
  filePollMs: 2000,
  /** Storybook build manifests are re-read this often. */
  storybookPollMs: 5000,
  retentionDays: 180,
} as const;

export function utf8Bytes(s: string): number {
  return new TextEncoder().encode(s).length;
}
