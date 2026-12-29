import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseSite } from '../construct-core/src/site';
import { BuildInputError, buildSite, serveSite } from '../construct-react/src/build';

const scratch = mkdtempSync(join(tmpdir(), 'construct-site-'));
const root = resolve('conformance');
const files = join(scratch, 'files');
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('the site of a repository', () => {
  it('has a page, a manifest entry and the declared devices of every Story, and equal bytes for equal input', async () => {
    const out = join(scratch, 'one');
    const site = await buildSite({ root, stories: ['example'], out, public: [{ from: 'example', at: '/sources' }] });
    expect(parseSite(readFileSync(join(out, 'construct.json'), 'utf8'))).toEqual(site);
    const overview = site.stories.find(({ id }) => id === 'construct-task--overview');
    expect(overview).toMatchObject({ file: 'example/task.stories.tsx', exported: 'Overview' });
    expect(overview!.devices.length).toBeGreaterThan(0);
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain('./iframe.html?id=construct-task--overview');
    expect(readFileSync(join(out, 'sources/task.stories.tsx'), 'utf8')).toContain('Overview');
    const again = { root, stories: ['example'], out: join(scratch, 'two') };
    const plain = await buildSite(again);
    // Another served file is another build; the same input is the same one.
    expect(plain.buildId).not.toBe(site.buildId);
    expect((await buildSite(again)).buildId).toBe(plain.buildId);
  }, 60_000);

  it('never empties a directory that holds the project', async () => {
    for (const out of ['.', '..', 'example', '../conformance'])
      await expect(buildSite({ root, stories: ['example'], out }), out).rejects.toBeInstanceOf(BuildInputError);
    const leaves = { root, stories: ['example'], out: join(scratch, 'one'), public: [{ from: 'example', at: '../x' }] };
    await expect(buildSite(leaves)).rejects.toThrow(/leaves the site/);
  });

  it('names the place of an invalid Canvas instead of failing with a stack', async () => {
    const project = join(scratch, 'broken');
    mkdirSync(join(project, '.construct'), { recursive: true });
    writeFileSync(join(project, '.construct/preview.ts'), '');
    writeFileSync(
      join(project, 'a.stories.tsx'),
      "import preview from './.construct/preview';\nexport default preview.meta({ title: 'A' });\nconst meta = preview.meta({ title: 'A' });\n",
    );
    writeFileSync(join(project, 'a.canvas.ts'), 'export default 1;\n');
    await expect(buildSite({ root: project, stories: ['.'], out: 'site' })).rejects.toBeInstanceOf(BuildInputError);
  });

  it('is served from its sources, with the public files and nothing beside them', async () => {
    writeFileSync(files, 'a file');
    const { url, close } = await serveSite({
      root,
      stories: ['example'],
      port: 0,
      public: [{ from: files, at: '/x' }],
    });
    try {
      const read = async (path: string) => {
        const answer = await fetch(new URL(path, url));
        return answer.ok ? answer.text() : answer.status;
      };
      expect(await read('/')).toContain('construct-task--overview');
      expect(await read('/iframe.html?id=construct-task--overview')).toContain('virtual:construct-site');
      expect(await read('/@id/__x00__virtual:construct-site')).toContain('construct-task--overview');
      expect(await read('/x')).toBe('a file');
      expect(await read('/x/..%2fone/index.html')).toBe(404);
    } finally {
      await close();
    }
  }, 60_000);
});
