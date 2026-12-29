/** Service limits. */
export const LIMITS = {
  requestBodyBytes: 64 * 1024,
  maxConnections: 64,
  maxSseClients: 8,
  manifestBytes: 5 * 1024 * 1024,
  sitesRegistryBytes: 32 * 1024 * 1024,
  /** Registered review files are stat'ed this often. */
  filePollMs: 2000,
  /** Manifests of the sites are re-read this often. */
  sitePollMs: 5000,
} as const;

export function utf8Bytes(s: string): number {
  return new TextEncoder().encode(s).length;
}
