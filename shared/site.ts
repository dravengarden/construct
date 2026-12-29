/** A site of `construct-build` at its published origin. */
import { readSite, SITE_MANIFEST, SiteError, type SiteStory } from '../packages/construct-core/src/site';
import { FetchError, fetchSiteJson } from './siteFetch';

export type SiteFetcher = (origin: string, pathname: string) => Promise<unknown | null>;
export interface PublishedSite {
  buildId: string;
  stories: readonly SiteStory[];
}

/**
 * The page of a story. A frame inside another page cannot emulate a device's
 * scheme or pointer, so the page is told both; a preview may read them.
 */
export function sitePage(
  origin: string,
  storyId: string,
  view: { theme?: 'light' | 'dark'; kind?: 'phone' | 'tablet' | 'desktop' } = {},
): URL {
  const url = new URL('/iframe.html', origin);
  url.searchParams.set('id', storyId);
  if (view.theme) url.searchParams.set('theme', view.theme);
  if (view.kind) url.searchParams.set('kind', view.kind);
  return url;
}

/** The manifest of a site, or null when the origin has none. One request, and nothing of the site runs. */
export async function fetchSite(origin: string, fetcher: SiteFetcher = fetchSiteJson): Promise<PublishedSite | null> {
  const raw = await fetcher(origin, `/${SITE_MANIFEST}`);
  if (raw === null) return null;
  try {
    const { buildId, stories } = readSite(raw);
    return { buildId, stories };
  } catch (error) {
    if (error instanceof SiteError) throw new FetchError(`${origin}: ${error.message}`);
    throw error;
  }
}
