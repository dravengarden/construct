// Verifies that every <!-- snippet: <path>#<region> --> code block in
// knowledge/avalonia/README.md matches the exact compiled source region
// in packages/conformance/avalonia/, and checks local markdown links.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const docPath = path.join(repoRoot, 'knowledge/avalonia/README.md');
const markdown = fs.readFileSync(docPath, 'utf8');

function extractRegion(sourcePath: string, region: string): string {
  const abs = path.join(repoRoot, sourcePath);
  assert(fs.existsSync(abs), `Snippet source missing: ${sourcePath}`);
  const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
  const startRe = new RegExp(`(?://|<!--)\\s*#region\\s+${region}\\b`);
  const endRe = new RegExp(`(?://|<!--)\\s*#endregion\\s+${region}\\b`);
  const start = lines.findIndex((line) => startRe.test(line));
  assert(start >= 0, `Missing #region ${region} in ${sourcePath}`);
  const end = lines.findIndex((line, i) => i > start && endRe.test(line));
  assert(end > start, `Missing #endregion ${region} in ${sourcePath}`);
  return lines.slice(start + 1, end).join('\n');
}

const snippetRe = /<!--\s*snippet:\s*([^#\s]+)#([A-Za-z0-9_-]+)\s*-->\r?\n```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n```/g;
let count = 0;
for (const match of markdown.matchAll(snippetRe)) {
  const [, sourcePath, region, actualBlock] = match;
  const expected = extractRegion(sourcePath!, region!);
  assert.equal(
    actualBlock!.replace(/\r\n/g, '\n'),
    expected,
    `Snippet drift in knowledge/avalonia/README.md for ${sourcePath}#${region}`,
  );
  count++;
}
assert(count >= 6, `Expected at least 6 source-extracted snippets in knowledge/avalonia/README.md, found ${count}`);

// Verify local markdown links in knowledge/avalonia/README.md, knowledge/README.md, and skills/construct-author/SKILL.md.
const linkRe = /\[[^\]]+\]\(([^)]+)\)/g;
for (const relDoc of ['knowledge/avalonia/README.md', 'knowledge/README.md', 'skills/construct-author/SKILL.md']) {
  const full = path.join(repoRoot, relDoc);
  const content = fs.readFileSync(full, 'utf8');
  for (const m of content.matchAll(linkRe)) {
    const rawTarget = m[1]!.split('#')[0]!.trim();
    if (!rawTarget || /^https?:\/\//i.test(rawTarget)) continue;
    const resolved = path.resolve(path.dirname(full), rawTarget);
    assert(fs.existsSync(resolved), `Broken local markdown link in ${relDoc}: ${rawTarget}`);
  }
}

console.log(`Avalonia knowledge snippet gate passed: ${count} source-extracted snippets verified.`);
