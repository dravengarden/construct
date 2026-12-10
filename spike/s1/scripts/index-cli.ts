import { readFileSync } from 'node:fs';
import { indexCanvas } from './index-canvas';

const path = process.argv[2];
if (!path) throw new Error('Usage: index-cli.ts <file.canvas.ts>');
console.log(JSON.stringify(indexCanvas(path, readFileSync(path, 'utf8')), null, 2));
