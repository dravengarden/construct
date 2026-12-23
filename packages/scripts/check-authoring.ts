import { resolve } from 'node:path';
import { authoringFiles, checkAuthoring } from '@construct/core/authoring';

const root = resolve('conformance');
const diagnostics = checkAuthoring({
  root,
  entries: [...authoringFiles(resolve(root, 'example')), resolve(root, '.storybook/preview.tsx')],
  tsconfig: resolve('tsconfig.json'),
});
for (const d of diagnostics) console.error(`${d.path}:${d.line}:${d.column}: ${d.message}`);
if (diagnostics.length) process.exitCode = 1;
else console.log('Construct authoring graph: layered examples, verified Fixtures and Connector/Frame Scenes pass.');
