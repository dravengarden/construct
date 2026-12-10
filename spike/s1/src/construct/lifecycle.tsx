import { RegistryContext } from '@effect/atom-react';
import type { Decorator, StoryContext } from '@storybook/react';
import { SubscriptionRef } from 'effect';
import { Component, type ReactNode } from 'react';
import { FixtureMarker, ReviewData } from '../matrix/review.service';
import { MatrixTheme } from '../matrix/theme/MatrixTheme';
import { collectFixtures, type FixtureAnnotation } from './annotations';
import { type FrameClock, installClock } from './clock';
import { createFrame, type Frame } from './frame';
import { MissingService, UnseededFrame } from './work';
import './page.css';

const trace: string[] = [];
export function record(event: string) {
  trace.push(event);
}

interface PortableOptions {
  clock: FrameClock;
  override?: FixtureAnnotation;
}
let portable: PortableOptions | undefined;
let current: Frame | undefined;
let lastDisposed = false;
const FRAME = Symbol('construct/frame');

export function configurePortable(options: PortableOptions) {
  portable = options;
}
export function currentFrame() {
  return current;
}
export function diagnostics() {
  const data = current?.disposed ? undefined : current?.service(ReviewData);
  return {
    trace: [...trace],
    disposed: lastDisposed,
    busy: current?.work.busy(true) ?? [],
    marker: current?.disposed ? undefined : current?.service(FixtureMarker)?.name,
    dataLabel: data?.label,
    calls: data ? SubscriptionRef.getUnsafe(data.calls) : undefined,
    wrappers: document.querySelectorAll('[data-runtime-wrapper]').length,
  };
}

export function tracedLoader(level: string) {
  return () => {
    record(`loader:${level}`);
    return { [level]: level };
  };
}
export function tracedBefore(level: string) {
  return () => {
    record(`beforeEach:${level}`);
    return () => {
      record(`cleanup:${level}`);
    };
  };
}
export function tracedAfter(level: string) {
  return () => {
    record(`afterEach:${level}`);
  };
}

export function frameBeforeEach(context: StoryContext) {
  record('beforeEach:preview');
  const clock = portable?.clock ?? installClock('canvas');
  const annotations = [...collectFixtures(context.loaded), ...(portable?.override ? [portable.override] : [])];
  const frame = createFrame(
    annotations.map((a) => a.fixtures),
    annotations.flatMap((a) => a.atoms ?? []),
    clock.effectClock,
  );
  current = frame;
  lastDisposed = false;
  Reflect.set(context.loaded, FRAME, frame);
  return async () => {
    await frame.dispose();
    lastDisposed = true;
    if (current === frame) current = undefined;
    if (!portable) clock.uninstall();
    record('cleanup:preview');
  };
}

class RenderBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: undefined };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    const error = this.state.error;
    if (error !== undefined) {
      const code =
        error instanceof MissingService ? error._tag : error instanceof UnseededFrame ? error._tag : 'RenderError';
      return (
        <div
          role="alert"
          data-frame-error={code}
          data-service={error instanceof MissingService ? error.service : undefined}
        >
          {code}: {error instanceof MissingService ? error.service : String(error)}
        </div>
      );
    }
    return this.props.children;
  }
}

// Native Storybook and Vite both use this single decorator; no adapter-side
// provider, no module-global Registry, no default atom-react registry.
export const frameDecorator: Decorator = (Story, context) => {
  record('decorator:preview');
  const frame = Reflect.get(context.loaded, FRAME) as Frame | undefined;
  if (!frame) throw new Error('Construct fixture loader/beforeEach did not run');
  return (
    <div
      data-runtime-wrapper
      data-marker={frame.service(FixtureMarker)?.name}
      style={{ width: '100%', height: '100%' }}
    >
      <RegistryContext.Provider value={frame.registry}>
        <MatrixTheme mode={context.globals.theme === 'light' ? 'light' : 'dark'}>
          <RenderBoundary>
            <Story />
          </RenderBoundary>
        </MatrixTheme>
      </RegistryContext.Provider>
    </div>
  );
};

export function tracedDecorator(level: string): Decorator {
  return (Story) => {
    record(`decorator:${level}`);
    return (
      <div data-lifecycle-decorator={level} style={{ height: '100%' }}>
        <Story />
      </div>
    );
  };
}

// Only the native/portable comparison runner reads this observer. No app state
// is routed through this global.
declare global {
  interface Window {
    __s1Diagnostics?: typeof diagnostics;
  }
}
if (typeof window !== 'undefined') window.__s1Diagnostics = diagnostics;
