// The manifest of a built site. The build writes it; the story check and the
// review service read it, so neither has to run the site to know its content.
import { z } from 'zod';

export const SITE_MANIFEST = 'construct.json';
export const SITE_VERSION = 1;
const text = z.string().min(1).max(512);
export const siteStorySchema = z.object({
  id: z.string().regex(/^[^\s/?#&]{1,256}$/),
  title: text,
  name: text,
  // The source file, relative to the directory of the build, and its export.
  file: z.string().min(1).max(1024),
  exported: text,
  tags: z.array(z.string().max(128)).max(64),
  // Devices on which Canvas documents show the Story, in their order.
  devices: z.array(z.string().max(64)).max(32),
});
export const siteSchema = z.object({
  version: z.literal(SITE_VERSION),
  // Changes exactly when a served byte changes.
  buildId: z.string().regex(/^[0-9a-f]{64}$/),
  stories: z.array(siteStorySchema).max(5000),
});
export type SiteStory = z.infer<typeof siteStorySchema>;
export type Site = z.infer<typeof siteSchema>;
export class SiteError extends Error {}
export function parseSite(source: string): Site {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new SiteError(`${SITE_MANIFEST} is not JSON`);
  }
  return readSite(value);
}
export function readSite(value: unknown): Site {
  const parsed = siteSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  const [issue] = parsed.error.issues;
  throw new SiteError(`unsupported ${SITE_MANIFEST}: ${issue?.path.join('.')} ${issue?.message}`);
}
