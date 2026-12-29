/** What a published origin offers for review: a site of `construct-build`, or still a Storybook. */
import { readSite, SITE_MANIFEST, SiteError, type SiteStory } from '../packages/construct-core/src/site';
import { FetchError, fetchStorybookJson } from './storybookFetch';

export type SiteFetcher = (origin: string, pathname: string) => Promise<unknown | null>;
export interface PublishedSite {
  buildId: string;
  /** In the shape that boards are resolved against. */
  index: { entries: Record<string, { id: string; title: string; name: string; importPath: string; type: 'story' }> };
  /** Devices on which Canvas documents show a story. */
  declared: Record<string, string[]>;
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

const entry = ({ id, title, name, file }: SiteStory) => ({ id, title, name, importPath: file, type: 'story' as const });

/** The manifest of a site, or null when the origin has none. One request, and nothing of the site runs. */
export async function fetchSite(
  origin: string,
  fetcher: SiteFetcher = fetchStorybookJson,
): Promise<PublishedSite | null> {
  const raw = await fetcher(origin, `/${SITE_MANIFEST}`);
  if (raw === null) return null;
  try {
    const { buildId, stories } = readSite(raw);
    return {
      buildId,
      index: { entries: Object.fromEntries(stories.map((story) => [story.id, entry(story)])) },
      declared: Object.fromEntries(stories.flatMap(({ id, devices }) => (devices.length ? [[id, [...devices]]] : []))),
    };
  } catch (error) {
    if (error instanceof SiteError) throw new FetchError(`${origin}: ${error.message}`);
    throw error;
  }
}
