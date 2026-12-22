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
export function avaloniaBootstrapPath() {
  const executable = path.dirname(process.execPath);
  const candidates = [
    process.env.CONSTRUCT_AVALONIA_BOOTSTRAP,
    path.resolve(import.meta.dir, '../../packages/construct-avalonia/bootstrap/frame-bootstrap.js'),
    path.resolve(executable, '../share/construct/avalonia/frame-bootstrap.js'),
  ].filter((p): p is string => !!p);
  const found = candidates.find((file) => fs.existsSync(file));
  if (!found)
    throw new CanvasInputError('DevDependency', '.', 'Construct Avalonia frame-bootstrap.js unavailable', true);
  return fs.realpathSync(found);
}
export function avaloniaNugetDirectory(): string | undefined {
  const executable = path.dirname(process.execPath);
  const candidates = [
    process.env.CONSTRUCT_AVALONIA_NUGET,
    path.resolve(executable, '../share/construct/dotnet/nuget'),
    path.resolve(import.meta.dir, '../../packages/construct-avalonia/nupkg'),
  ].filter((p): p is string => !!p);
  for (const candidate of candidates) {
    if (
      fs.existsSync(candidate) &&
      fs.readdirSync(candidate).some((name) => /^Construct\.Avalonia\..+\.nupkg$/i.test(name))
    )
      return fs.realpathSync(candidate);
  }
  return undefined;
}
