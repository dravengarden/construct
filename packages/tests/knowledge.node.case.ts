import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { checkLinks, markdownLinks } from '../scripts/knowledge-links';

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
