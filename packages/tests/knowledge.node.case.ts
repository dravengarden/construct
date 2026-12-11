import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { checkLinks, type LinkReceipt, markdownLinks } from '../scripts/knowledge-links';

it('reads inline, reference and autolinks, not fenced examples', () => {
  expect(
    markdownLinks(
      'guide.md',
      '[one](./one.md)\n[two][ref]\n[ref]: https://example.test/two\n<https://example.test/three>\n```md\n[x](./ignored.md)\n```',
    ).map((x) => x.target),
  ).toEqual(['./one.md', 'https://example.test/two', 'https://example.test/three']);
});
it('reports broken local and HTTP links as errors; valid local anchor and HTTP link pass', async () => {
  const root = mkdtempSync(join(tmpdir(), 'construct-links-'));
  try {
    const file = join(root, 'guide.md');
    writeFileSync(join(root, 'target.md'), '# Target heading\n');
    writeFileSync(
      file,
      '[ok](target.md#target-heading)\n[missing](missing.md)\n[bad anchor](target.md#missing)\n[remote](https://example.test/ok)\n[remote bad](https://example.test/missing)',
    );
    const receipts = await checkLinks(
      root,
      [file],
      async (input) => new Response(null, { status: String(input).endsWith('/missing') ? 404 : 200 }),
    );
    expect(
      receipts
        .filter((r) => r.status === 'error')
        .map((r) => r.target)
        .sort(),
    ).toEqual(['https://example.test/missing', 'missing.md', 'target.md#missing'].sort());
    expect(receipts.filter((r) => r.status !== 'error')).toHaveLength(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('the actual knowledge gate fails on a broken construct-design skill link and checks every skill', () => {
  const root = mkdtempSync(join(tmpdir(), 'construct-skill-links-'));
  const workspace = join(root, 'packages');
  const gate = resolve('scripts/check-knowledge.ts');
  try {
    mkdirSync(workspace);
    mkdirSync(join(root, 'knowledge'));
    writeFileSync(join(root, 'knowledge', 'README.md'), '# Knowledge\n');
    for (const name of ['construct', 'construct-author', 'construct-design']) {
      const directory = join(root, 'skills', name);
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        join(directory, 'SKILL.md'),
        name === 'construct-design' ? '[Layout](references/layout.md)\n' : '[Knowledge](../../knowledge/README.md)\n',
      );
    }
    const run = () => spawnSync('bun', [gate], { cwd: workspace, encoding: 'utf8', timeout: 5000 });
    const receipts = () =>
      JSON.parse(readFileSync(join(workspace, 'artifacts', 'knowledge-links.json'), 'utf8')) as LinkReceipt[];

    const failed = run();
    expect(failed.status, failed.stdout + failed.stderr).toBe(1);
    expect(failed.stderr).toContain('skills/construct-design/SKILL.md: references/layout.md: Missing local link');
    expect(receipts().filter((receipt) => receipt.status === 'error')).toMatchObject([
      { sources: ['skills/construct-design/SKILL.md'], target: 'references/layout.md', status: 'error' },
    ]);

    const references = join(root, 'skills', 'construct-design', 'references');
    mkdirSync(references);
    writeFileSync(join(references, 'layout.md'), '[Knowledge](../../../knowledge/README.md)\n');
    const passed = run();
    expect(passed.status, passed.stdout + passed.stderr).toBe(0);
    expect(
      receipts()
        .flatMap((receipt) => receipt.sources)
        .sort(),
    ).toEqual(
      [
        'skills/construct-author/SKILL.md',
        'skills/construct-design/SKILL.md',
        'skills/construct-design/references/layout.md',
        'skills/construct/SKILL.md',
      ].sort(),
    );
    expect(receipts().every((receipt) => receipt.status === 'local')).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
