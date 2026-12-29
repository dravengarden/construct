import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { EXAMPLE } from '../cli/main';
import { readReviewConfig } from '../shared/reviewConfig';

describe('documented artifacts', () => {
  test('the printed example is a valid review file', () => {
    const r = readReviewConfig(EXAMPLE);
    expect('config' in r).toBe(true);
    expect(EXAMPLE).toContain('/run/current-system/sw/share/construct/review.schema.json');
  });

  test('the JSON schema parses and lists the same top-level keys', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(import.meta.dir, '../schema/review.schema.json'), 'utf8')) as {
      $id: string;
      title: string;
      properties: Record<string, unknown>;
    };
    expect(schema.$id).toBe('construct/review.schema.json');
    expect(schema.title).toBe('Construct file');
    expect(Object.keys(schema.properties).sort()).toEqual([
      '$schema',
      'boards',
      'description',
      'id',
      'site',
      'storybook',
      'title',
    ]);
  });
});
