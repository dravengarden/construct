import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkLinks, markdownFiles } from './knowledge-links';

const root = resolve('..');
const files = [...markdownFiles(resolve(root, 'knowledge')), ...markdownFiles(resolve(root, 'skills'))];
const receipts = await checkLinks(root, files);
mkdirSync('artifacts', { recursive: true });
writeFileSync('artifacts/knowledge-links.json', `${JSON.stringify(receipts, null, 2)}\n`);
const errors = receipts.filter((r) => r.status === 'error');
for (const error of errors) console.error(`${error.sources.join(', ')}: ${error.target}: ${error.error}`);
if (errors.length) process.exitCode = 1;
else console.log(`Knowledge link gate: ${receipts.length} links verified (local and official HTTP references).`);
