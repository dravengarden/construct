import fs from 'node:fs';
import path from 'node:path';
import { CanvasInputError } from '../../shared/canvasPaths';

export function formatDirectory(explicit?: string) {
  const executable = path.dirname(process.execPath);
  const candidates = explicit
    ? [explicit]
    : [
        path.resolve(import.meta.dir, '../../packages'),
        path.resolve(executable, '../packages'),
        path.resolve(executable, '../share/construct/packages'),
      ];
  for (const candidate of candidates) {
    const root = path.resolve(candidate);
    if (
      fs.existsSync(path.join(root, 'scripts/dev-vite.ts')) &&
      fs.existsSync(path.join(root, 'node_modules/vite/package.json'))
    ) {
      const pinned = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/vite/package.json'), 'utf8')) as {
        version?: string;
      };
      if (pinned.version !== '8.4.2')
        throw new CanvasInputError('DevDependency', root, 'Pinned Vite 8.4.2 required', true);
      return root;
    }
  }
  throw new CanvasInputError(
    'DevDependency',
    '.',
    'Pinned format workspace is not installed; no automatic dependency installation',
    true,
  );
}
export function hostDirectory() {
  const candidates = [
    path.resolve(import.meta.dir, '../../host/dist'),
    path.resolve(path.dirname(process.execPath), '../share/construct/host'),
  ];
  const found = candidates.find((root) => fs.existsSync(path.join(root, 'canvas-job.html')));
  if (!found) throw new CanvasInputError('DevDependency', '.', 'Built Construct Host parent unavailable', true);
  return found;
}
