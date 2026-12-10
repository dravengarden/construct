import { composeStory, type Meta, type ReactRenderer } from '@storybook/react';
import { Clock, Effect, Layer } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { createElement } from 'react';
import { storyNameFromExport, toId } from 'storybook/internal/csf';
import type { Args, StoryAnnotationsOrFn } from 'storybook/internal/types';
import { composeStory as composeCoreStory } from 'storybook/preview-api';
import preview from '../.storybook/preview';
import canvas from '../review.canvas';
import type { FixtureAnnotation } from './construct/annotations';
import type { FrameClock } from './construct/clock';
import type { FrameApi, FrameRequest } from './construct/frame-protocol';
import { configurePortable, currentFrame, diagnostics } from './construct/lifecycle';
import { tracked } from './construct/work';
import { AppRuntime, seed } from './matrix/app-runtime';
import { selectedPath } from './matrix/commit/review-commit.model';
import { fixtureAudit, marker, reviewFixture } from './matrix/review.fixtures';
import {
  DocumentError,
  FailedRead,
  ManyFiles,
  Missing,
  Overview,
  PlayedPatch,
  RawAnnotation,
  SearchAndCommit,
  SeededPatch,
} from './stories/review.stories';

const stories = {
  Overview,
  PlayedPatch,
  SearchAndCommit,
  SeededPatch,
  FailedRead,
  Missing,
  DocumentError,
  ManyFiles,
  RawAnnotation,
};

function override(request: FrameRequest): FixtureAnnotation | undefined {
  switch (request.fixture) {
    case 'marker':
      return { fixtureName: 'frame', fixtures: marker('frame'), atoms: [seed(selectedPath, undefined)] };
    case 'large':
      return {
        fixtureName: 'frame-large',
        fixtures: Layer.merge(
          marker('frame-large'),
          reviewFixture('frame-large', {
            files: 80,
            storyId: toId('Matrix/Review', storyNameFromExport(request.story)),
            audit: fixtureAudit,
          }),
        ),
      };
    case 'slow':
      return {
        fixtureName: 'frame-slow',
        fixtures: reviewFixture('frame-slow', { latency: 2000, audit: fixtureAudit }),
      };
    case 'failure':
      return {
        fixtureName: 'frame-failure',
        fixtures: reviewFixture('frame-failure', { fail: true, audit: fixtureAudit }),
      };
    default:
      return undefined;
  }
}

// 11.0.4's portable run() registers cleanups in a module-wide list, but
// returns void and exposes no disposal handle. load() of an empty story
// drains the previous list without adding hooks or mounting React. This is
// a measured upstream API gap, not a second implementation of lifecycle.
const empty = composeCoreStory<ReactRenderer>({ render: () => createElement('div') }, { title: 'S1 disposal' }, {}, {});
const busyAtom = AppRuntime.atom(tracked('stuck test request', Effect.never));
const clockReading = AppRuntime.atom(
  Effect.gen(function* () {
    return { date: yield* Clock.currentTimeMillis, monotonicMs: Number(yield* Clock.monotonicTimeNanos) / 1_000_000 };
  }),
);

export async function createSession(root: HTMLElement, clock: FrameClock): Promise<FrameApi> {
  const beforeAllRelease = await clock.drive(
    Promise.resolve(preview.composed.beforeAll?.()),
    root,
    () => undefined,
    'beforeAll',
  );
  let stopBusy: (() => void) | undefined;
  let closed = false;

  async function dispose() {
    stopBusy?.();
    stopBusy = undefined;
    await clock.drive(empty.load(), root, currentFrame, 'portable cleanup');
    return diagnostics();
  }

  return {
    async mount(request) {
      if (closed) throw new Error('Frame document already closed');
      if (!Object.hasOwn(stories, request.story)) throw new Error('Unknown story');
      const story = stories[request.story];
      if (currentFrame()) await dispose();
      clock.resetCanvasEpoch();
      configurePortable({ clock, override: override(request) });
      // CSF4 factories carry annotations in .input / .meta.input. The
      // definePreview call has already installed preview.composed for this
      // realm; passing it again duplicates hooks/decorators.
      const composed = composeStory(
        story.input as unknown as StoryAnnotationsOrFn<ReactRenderer, Args>,
        story.meta.input as unknown as Meta<Args>,
        undefined,
        request.story,
      );
      await clock.drive(
        composed.run({ canvasElement: root, args: { ...composed.args, ...request.args } }),
        root,
        currentFrame,
        'portable run',
      );
      return diagnostics();
    },
    awaitIdle: (limit) => clock.awaitIdle(root, currentFrame, () => [], limit),
    dispose,
    async shutdown() {
      if (closed) return;
      await dispose();
      await clock.drive(Promise.resolve(beforeAllRelease?.()), root, () => undefined, 'beforeAll cleanup');
      closed = true;
      clock.uninstall();
    },
    diagnostics,
    audit: () => ({ ...fixtureAudit, times: [...fixtureAudit.times] }),
    time: clock.time,
    effectTime() {
      const frame = currentFrame();
      if (!frame) throw new Error('No active frame');
      frame.registry.refresh(clockReading);
      return AsyncResult.getOrThrow(frame.registry.get(clockReading));
    },
    startBusy() {
      const frame = currentFrame();
      if (!frame) throw new Error('No active frame');
      stopBusy ??= frame.registry.mount(busyAtom);
    },
    stopBusy() {
      stopBusy?.();
      stopBusy = undefined;
    },
    canvasInfo: () => ({
      title: canvas.title,
      sections: canvas.sections.length,
      variants: canvas.sections.flatMap((s) => s.children).filter((s) => s.kind === 'variants').length,
    }),
  };
}
