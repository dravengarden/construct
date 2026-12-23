import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkAuthoring } from '@construct/core/authoring';
import { describe, expect, it } from 'vitest';

function check(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'construct-frame-rules-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), content);
    }
    return checkAuthoring({ root });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const messages = (files: Record<string, string>) => check(files).map((d) => `${d.path} ${d.message}`);

const base = {
  'sheet.domain.ts': 'export type Detent = "half" | "full"; export const first = "half";',
  'sheet.service.ts': 'export const Sheets = {};',
  'app-runtime.ts': "import {defineAppRuntime} from '@construct/runtime';export const app = defineAppRuntime();",
  'sheet.model.ts': 'export const open = {};',
  // A plain module that a Frame and its descendants share.
  'sheet-context.ts':
    "import {createContext,useContext} from 'react';export const SheetContext = createContext({close(){}});export const useSheet = () => useContext(SheetContext);",
  'title.view.tsx': 'export const TitleView = () => <h1>Title</h1>;',
  'handle.frame.tsx':
    "import {useSheet} from './sheet-context';export const Handle = () => <button onClick={useSheet().close} />;",
  'sheet.frame.tsx': `
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Handle } from './handle.frame';
import type { Detent } from './sheet.domain';
import { SheetContext } from './sheet-context';
import { TitleView } from './title.view';
export function Sheet({ open, detent, onClose, children, ref }: { open: boolean; detent: Detent; onClose(): void; children: React.ReactNode; ref: React.Ref<unknown> }) {
  const root = useRef<HTMLDivElement>(null);
  const [dragOffset, setDragOffset] = useState(0);
  const [height, measure] = useReducer((_: number, next: number) => next, 0);
  const viewportHeight = useSyncExternalStore((f) => { visualViewport?.addEventListener('resize', f); return () => visualViewport?.removeEventListener('resize', f); }, () => innerHeight);
  useImperativeHandle(ref, () => ({ focus: () => root.current?.focus() }));
  useLayoutEffect(() => measure(root.current?.clientHeight ?? 0));
  useEffect(() => {
    const previous = document.activeElement;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', key);
    void root.current?.animate([], 100).finished.then(() => setDragOffset(0));
    return () => { removeEventListener('keydown', key); if (previous instanceof HTMLElement) previous.focus(); };
  }, [onClose]);
  const close = useCallback(onClose, [onClose]);
  return open ? createPortal(<SheetContext.Provider value={{ close }}><div ref={root} data-detent={detent} style={{ height, top: dragOffset, maxHeight: viewportHeight }}><Handle /><TitleView />{children}</div></SheetContext.Provider>, document.body) : null;
}`,
  'sheet.connector.tsx':
    "import {Sheet} from './sheet.frame';import {open} from './sheet.model';export const Settings = () => <Sheet open={!!open} />;",
  'app-shell.tsx': "import {Sheet} from './sheet.frame';export const App = () => <Sheet open />;",
};

describe('Frame components', () => {
  it('own DOM behavior and context, and are used by Connectors, Frames and the composition root', () => {
    expect(messages(base)).toEqual([]);
  });

  it.each([
    ['a Model', "import {open} from './sheet.model';void open;", 'frame cannot import model'],
    ['a Service', "import type {Sheets} from './sheet.service';", 'frame cannot import service'],
    ['the runtime module', "import {app} from './app-runtime';void app;", 'frame cannot import runtime'],
    ['a Connector', "import {Settings} from './other.connector';void Settings;", 'frame cannot import connector'],
    ['Domain values', "import {first} from './sheet.domain';void first;", 'frame cannot import domain values'],
    ['Effect', "import {Effect} from 'effect';void Effect;", 'Frame cannot import runtime/data/state library: effect'],
    [
      'an atom hook',
      "import {useAtomValue} from '@effect/atom-react';void useAtomValue;",
      'Frame cannot import runtime',
    ],
    ['the runtime binding', "import {useConstructResult as u} from '@construct/runtime/react';void u;", 'Frame cannot'],
    ['a data library', "import {useQuery} from '@tanstack/react-query';void useQuery;", 'Frame cannot import runtime'],
    ['fetch', "void fetch('/x');", 'Frame network or storage global: fetch'],
    ['storage', "void globalThis['localStorage'];", 'Frame network or storage global: localStorage'],
    ['a beacon', "navigator.sendBeacon('/x');", 'Frame network or storage global: sendBeacon'],
    ['cookies', "document.cookie = 'a=b';", 'Frame network or storage global: document.cookie'],
    ['cached responses', "void caches.open('x');", 'Frame network or storage global: caches.open'],
    [
      'a promise read',
      "import {use} from 'react';export const x = () => use(p);",
      'Frame reads context with useContext; use() can also read a data promise',
    ],
    [
      'an action hook',
      "import {useOptimistic} from 'react';export const x = () => useOptimistic(1);",
      'Frame cannot use application action hook: useOptimistic',
    ],
  ])('cannot reach %s, also through a plain module', (_name, source, message) => {
    const extra = { 'other.connector.tsx': 'export const Settings = () => null;' };
    expect(messages({ ...base, ...extra, 'bad.frame.tsx': source }).join('\n')).toContain(`bad.frame.tsx ${message}`);
    const indirect = { 'helper.ts': source, 'bad.frame.tsx': "import './helper';" };
    expect(messages({ ...base, ...extra, ...indirect }).join('\n')).toContain(`helper.ts ${message}`);
  });

  it.each([
    'const [selectedTab, setSelectedTab] = React.useState(0);',
    'const [playbackTime] = React.useState(0);',
    'const [items, dispatch] = React.useReducer(r, []);',
    'const user = React.useSyncExternalStore(s, g);',
  ])('names the Model for application state: %s', (line) => {
    const [diagnostic] = check({
      ...base,
      'bad.frame.tsx': `import * as React from 'react';export function F() { ${line} return null; }`,
    });
    expect(diagnostic?.message).toMatch(/must be named after the DOM state it holds$/);
    // One example of each side.
    expect(diagnostic?.hint).toMatch(/which sheet is open.*Model.*as props.*drag offset/);
  });

  it('is not available to a View, which stays a pure function of its props', () => {
    const [diagnostic, ...rest] = check({
      ...base,
      'bad.view.tsx': "import {Sheet} from './sheet.frame';export const V = () => <Sheet open />;",
    });
    expect(rest).toEqual([]);
    expect(diagnostic?.message).toContain('view cannot import frame');
    expect(diagnostic?.hint).toContain('slot of the Frame');
    expect(messages({ ...base, 'bad.model.ts': "import './sheet.frame';" }).join()).toContain(
      'model cannot import frame',
    );
  });
});

describe('Scenes of a Frame', () => {
  const story = (render: string, component = 'Sheet') => ({
    ...base,
    'sheet.stories.tsx': `import {scene} from '@construct/core';import {Sheet} from './sheet.frame';import {Settings} from './sheet.connector';import {TitleView} from './title.view';
const Local = () => null;const meta = preview.meta({component: ${component}});export default meta;
export const Open = meta.story({...scene({fixtureName: 'none', fixtures: F}), ${render}});`,
  });
  it.each([
    'args: {open: true}',
    'render: (args) => <Sheet {...args}><p>Text</p></Sheet>',
    'render: () => <Sheet open header={<TitleView />}><div><TitleView /></div></Sheet>',
    'render: () => <Sheet open><Settings /></Sheet>',
  ])('mount it directly: %s', (render) => {
    expect(messages(story(render))).toEqual([]);
  });
  it.each([
    'render: () => <TitleView />',
    'render: () => <><Sheet open /><TitleView /></>',
    'render: () => <Sheet open><Local /></Sheet>',
    'render: () => <Sheet open><Settings><TitleView /></Settings></Sheet>',
  ])('still reject a View or local component outside a Frame slot: %s', (render) => {
    expect(messages(story(render))).toEqual(['sheet.stories.tsx Scene render must mount imported Connectors only']);
  });
});

it.each([
  'export const V = () => <Theme.Consumer>{(t) => t}</Theme.Consumer>;',
  'const { Consumer } = Theme;export const V = () => <Consumer>{(t) => t}</Consumer>;',
  'const { Consumer: C } = Theme;export const V = () => <C>{(t) => t}</C>;',
  "import {createElement} from 'react';export const V = () => createElement(Theme['Consumer'], null, String);",
  "import {Component} from 'react';export class V extends Component { static contextType = Theme; }",
  "import {Component} from 'react';export class V extends Component {} V.contextType = Theme;",
])('a View cannot read context without useContext: %s', (source) => {
  const found = check({
    'theme.ts': 'export const Theme = {};',
    'a.view.tsx': `import {Theme} from './theme';${source}`,
  });
  expect(found.map((d) => d.message)).toEqual([expect.stringMatching(/^View cannot read React context: /)]);
  expect(found[0]?.hint).toContain('*.frame.tsx');
  // Providing a value is not reading one.
  expect(messages({ 'a.view.tsx': 'export const V = () => <Theme.Provider value={1} />;' })).toEqual([]);
});
