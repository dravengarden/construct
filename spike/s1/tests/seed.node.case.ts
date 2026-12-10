import { describe, expect, it } from 'vitest';
import { generatedFile } from '../src/matrix/review.fixtures';

describe('per-entity fixture seed', () => {
  it('keeps generated data stable under reordering and differentiates fixture and Story ids', () => {
    const a = [1, 2, 3].map((i) => generatedFile('story', 'fixture', i));
    expect([3, 1, 2].map((i) => generatedFile('story', 'fixture', i))).toEqual([a[2], a[0], a[1]]);
    expect(generatedFile('other', 'fixture', 1)).not.toEqual(a[0]);
    expect(generatedFile('story', 'other', 1)).not.toEqual(a[0]);
  });
});
