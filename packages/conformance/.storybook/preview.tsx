// The side-effect prelude must precede every adopter import.
import '../native-prelude';

import { type ConstructParameters, fixtureAnnotation } from '@construct/core';
import { type FrameBinding, reactLifecycle } from '@construct/react';
import type { Decorator } from '@storybook/react';
import { definePreview } from '@storybook/react-vite';
import { application } from '../example/app-runtime';
import { acquisitionAudit, graphBoot, marker } from '../example/task.fixtures';
import { selection } from '../example/task.model';
import { catalogueGeometry, environment, preludeTime } from '../prelude';
import { pause, recordTrace, trace } from '../trace';
import '../example/example.css';

let frame: FrameBinding | undefined;
export const nativeErrors: unknown[] = [];
export const lifecycle = reactLifecycle(application, environment, (binding) => {
  frame = binding;
});
if (location.pathname.endsWith('/iframe.html'))
  lifecycle.nativeDriver((error) => {
    nativeErrors.push(error);
  });

export const loader = (level: string) => async () => {
  await pause(16);
  recordTrace('loader:' + level);
  return { [level]: level, [level + 'Time']: Date.now() };
};
export const before = (level: string) => async () => {
  await pause(8);
  recordTrace('before:' + level);
  return async () => {
    await pause(16);
    recordTrace('cleanup:' + level);
  };
};
export const after = (level: string) => async () => {
  await pause(8);
  recordTrace('after:' + level);
};
export const decorate =
  (level: string): Decorator =>
  (Story) => (
    <div data-decorator={level}>
      <Story />
    </div>
  );

export function diagnostics() {
  const context = frame?.context;
  const parameters = context?.parameters.construct;
  return {
    trace: [...trace],
    selectionValue: frame?.frame.registry.get(selection),
    acquired: [...acquisitionAudit.acquired],
    released: [...acquisitionAudit.released],
    preludeTime,
    catalogueGeometry,
    graphBoot,
    clock: environment.time(),
    marker: document.querySelector('[data-testid="marker"]')?.textContent,
    title: document.querySelector('.scene h1')?.textContent,
    text: document.querySelector('[data-testid="tasks"]')?.textContent,
    decorators: [...document.querySelectorAll('[data-decorator]')].map((el) => el.getAttribute('data-decorator')),
    metadata: parameters,
    args: context?.args,
    globals: context?.globals,
    loaded: context
      ? Object.fromEntries(Object.entries(context.loaded).filter(([key]) => !key.endsWith('Time')))
      : undefined,
    nativeErrors: nativeErrors.map((error) => String(error)),
  };
}
declare global {
  interface Window {
    __constructDiagnostics?: typeof diagnostics;
  }
}
window.__constructDiagnostics = diagnostics;

export default definePreview({
  addons: [],
  ...fixtureAnnotation({
    fixtureName: 'preview',
    fixtures: marker('preview'),
    parameters: { layout: 'fullscreen', construct: { bar: [{ type: 'Bar', id: 'root', children: [] }] } },
    loaders: [loader('preview')],
  }),
  globalTypes: { theme: { toolbar: { items: ['light', 'dark'] } } },
  initialGlobals: { theme: environment.options.theme },
  beforeAll: lifecycle.beforeAll(async () => {
    await pause(24);
    recordTrace('beforeAll');
    return async () => {
      recordTrace('beforeAll-release-start');
      await pause(32);
      recordTrace('beforeAll-release-end');
    };
  }),
  beforeEach: async (context) => {
    recordTrace('before:preview');
    const dispose = await lifecycle.beforeEach(context);
    return async () => {
      await dispose();
      await pause(16);
      recordTrace('cleanup:preview');
    };
  },
  afterEach: after('preview'),
  decorators: [lifecycle.decorator, decorate('preview')],
}).type<{ parameters: ConstructParameters; globals: { theme: 'light' | 'dark' } }>();
