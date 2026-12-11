import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

export interface Link {
  readonly file: string;
  readonly target: string;
}
export interface LinkReceipt {
  readonly target: string;
  readonly sources: readonly string[];
  readonly status: number | 'local' | 'error';
  readonly finalUrl?: string;
  readonly error?: string;
}
export function markdownLinks(file: string, source: string): Link[] {
  // Knowledge uses ordinary Markdown links. Also check reference
  // definitions and autolinks; examples inside code fences are not links.
  const codeFree = source.replace(/^\s*```[^\n]*\n[\s\S]*?^\s*```\s*$/gm, '');
  const targets = new Set<string>();
  for (const match of codeFree.matchAll(/!?\[[^\]\n]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["'][^\n]*?["'])?\s*\)/g))
    targets.add(match[1] ?? match[2]!);
  for (const match of codeFree.matchAll(/^\s*\[[^\]\n]+\]:\s*(?:<([^>]+)>|([^\s]+))/gm))
    targets.add(match[1] ?? match[2]!);
  for (const match of codeFree.matchAll(/<(https?:\/\/[^>]+)>/g)) targets.add(match[1]!);
  return [...targets].map((target) => ({ file, target }));
}
export function markdownFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? markdownFiles(path) : path.endsWith('.md') ? [path] : [];
  });
}
function slug(heading: string) {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}
function localLink(file: string, target: string) {
  const hash = target.indexOf('#');
  const path = hash === -1 ? target : target.slice(0, hash);
  const anchor = hash === -1 ? undefined : decodeURIComponent(target.slice(hash + 1));
  const resolved = path ? resolve(dirname(file), decodeURIComponent(path)) : file;
  if (!existsSync(resolved)) throw new Error(`Missing local link: ${resolved}`);
  if (anchor && statSync(resolved).isFile() && resolved.endsWith('.md')) {
    const text = readFileSync(resolved, 'utf8');
    const headings = [...text.matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => slug(m[1]!));
    if (!headings.includes(anchor) && !text.includes(`id="${anchor}"`))
      throw new Error(`Missing Markdown anchor: ${anchor}`);
  }
  return resolved;
}
async function remoteLink(url: string, fetcher: typeof fetch) {
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      let response = await fetcher(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(15000) });
      if (response.status === 405 || response.status === 403) {
        response = await fetcher(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(15000) });
        await response.body?.cancel();
      }
      if (response.ok) return { status: response.status, finalUrl: response.url || url };
      last = new Error(`HTTP ${response.status}`);
      if (response.status === 404 || response.status === 410) break;
    } catch (error) {
      last = error;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
export async function checkLinks(
  root: string,
  files: readonly string[],
  fetcher: typeof fetch = fetch,
): Promise<LinkReceipt[]> {
  const grouped = new Map<string, Link[]>();
  for (const file of files)
    for (const link of markdownLinks(file, readFileSync(file, 'utf8'))) {
      // Relative links in different documents are independently resolved.
      const key = /^https?:\/\//.test(link.target) ? link.target : `${file}\0${link.target}`;
      const group = grouped.get(key) ?? [];
      group.push(link);
      grouped.set(key, group);
    }
  const results: LinkReceipt[] = [];
  const queue = [...grouped.values()];
  async function worker() {
    for (;;) {
      const group = queue.shift();
      if (!group) return;
      const { file, target } = group[0]!;
      const sources = group.map((link) => relative(root, link.file));
      try {
        if (/^https?:\/\//.test(target)) results.push({ target, sources, ...(await remoteLink(target, fetcher)) });
        else if (/^\w+:/.test(target)) throw new Error('Unsupported knowledge link scheme');
        else {
          localLink(file, target);
          results.push({ target, sources, status: 'local' });
        }
      } catch (error) {
        results.push({
          target,
          sources,
          status: 'error',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, () => worker()));
  return results.sort((a, b) => a.target.localeCompare(b.target) || a.sources.join().localeCompare(b.sources.join()));
}
