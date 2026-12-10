import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CanvasSyntaxError, indexCanvas } from '../scripts/index-canvas';

const example = `import { canvas as c, section, frame, variants } from './construct/canvas';
import { Overview as Initial } from './stories/review.stories';
export default c({ title: 'Review', sections: [section('States', [
  frame('Commit', Initial, { device: 'phone', fixture: 'clean' }),
  variants(Initial, './drafts/commit/*.variant.tsx')
])] });`;

describe('static canvas subset', () => {
  it('indexes named aliases, hierarchy, metadata and source positions', () => {
    const result = indexCanvas('review.canvas.ts', example);
    expect(result).toEqual({
      title: 'Review',
      sections: [
        {
          title: 'States',
          entries: [
            {
              kind: 'frame',
              title: 'Commit',
              story: { module: './stories/review.stories', exported: 'Overview' },
              device: 'phone',
              fixture: 'clean',
              at: { line: 4, column: 3 },
            },
            {
              kind: 'variants',
              story: { module: './stories/review.stories', exported: 'Overview' },
              glob: './drafts/commit/*.variant.tsx',
              at: { line: 5, column: 3 },
            },
          ],
          at: { line: 3, column: 48 },
        },
      ],
    });
  });

  it('never executes an imported story, even one with a side effect and a throw', () => {
    const dir = mkdtempSync(join(tmpdir(), 'construct-index-'));
    try {
      const sentinel = join(dir, 'written');
      writeFileSync(
        join(dir, 'trap.stories.ts'),
        `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(sentinel)}, 'bad'); throw new Error('executed'); export const Overview = {};`,
      );
      const path = join(dir, 'review.canvas.ts');
      writeFileSync(path, example.replace('./stories/review.stories', './trap.stories'));
      expect(indexCanvas(path, readFileSync(path, 'utf8')).sections[0]?.entries).toHaveLength(2);
      expect(existsSync(sentinel)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    example.replace("'Review'", 'getTitle()'),
    example.replace("device: 'phone'", "['device']: 'phone'"),
    example.replace('Initial, {', 'getStory(), {'),
    example.replace("'./drafts/commit/*.variant.tsx'", 'glob'),
    example.replace("fixture: 'clean'", '...options'),
    example.replace("device: 'phone'", "device: 'watch'"),
    example.replace('export default c', 'run(); export default c'),
    example.replace('export default c', 'const another = c({}); export default c'),
    example.replace('import { Overview as Initial }', 'import Initial'),
    example.replace("device: 'phone'", "device: 'phone', device: 'tablet'"),
    example.replace('])] });', '])] }'),
  ])('rejects unsupported syntax with a line/column', (input) => {
    expect(() => indexCanvas('invalid.canvas.ts', input)).toThrow(CanvasSyntaxError);
    expect(() => indexCanvas('invalid.canvas.ts', input)).toThrow(/invalid\.canvas\.ts:\d+:\d+:/);
  });
});
