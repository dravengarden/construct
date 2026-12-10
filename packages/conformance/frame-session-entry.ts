import type { FrameEnvironment, MountAssignment } from '@construct/core';
import { attachBridge, type DocumentSession, type MountedFrame } from '@construct/react';
import { Clock } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import preview, { diagnostics, lifecycle } from './.storybook/preview';
import { clockReading } from './example/task.model';
import {
  Async,
  Delayed,
  DelayedScript,
  DomainError,
  Missing,
  Overview,
  Pure,
  Second,
  Uncooperative,
} from './example/task.stories';

const stories = { Overview, Second, Delayed, DelayedScript, Missing, DomainError, Uncooperative, Pure, Async };
export function start(env: FrameEnvironment) {
  let session: DocumentSession | undefined;
  let handle: MountedFrame | undefined;
  const root = document.getElementById('root')!;
  attachBridge({ root, env, lifecycle, preview, stories, reuseInteractive: true }, location.origin, (value) => {
    session = value;
  });
  window.__constructHarness = {
    diagnostics,
    mount: async (assignment: MountAssignment) => {
      handle = await session!.mount(assignment.story, root, assignment);
      return session!.state();
    },
    updateLocal: async (args: Record<string, string>) => {
      const result = await handle!.update(args);
      if (result.kind === 'reset') handle = result.frame;
      return result.kind;
    },
    time: env.time,
    effectTime: async () => {
      const frame = lifecycle.current()?.frame;
      if (!frame) throw new Error('Missing Frame');
      frame.registry.refresh(clockReading);
      await env.awaitIdle(root, () => frame);
      return AsyncResult.getOrThrow(frame.registry.get(clockReading));
    },
    effectClockNow: () => {
      const clock = lifecycle.current()?.frame.service(Clock.Clock);
      if (!clock) throw new Error('Missing Frame Clock');
      return {
        date: clock.currentTimeMillisUnsafe(),
        performance: Number(clock.monotonicTimeNanosUnsafe()) / 1_000_000,
      };
    },
    timer: () => new Promise<void>((resolve) => setTimeout(resolve, 120)),
    state: () => session?.state(),
  };
}
declare global {
  interface Window {
    __constructHarness?: {
      diagnostics: typeof diagnostics;
      mount: (assignment: MountAssignment) => Promise<ReturnType<DocumentSession['state']>>;
      updateLocal: (args: Record<string, string>) => Promise<'reset' | 'fresh-document'>;
      time: FrameEnvironment['time'];
      effectTime: () => Promise<{ date: number; performance: number }>;
      effectClockNow: () => { date: number; performance: number };
      timer: () => Promise<void>;
      state: DocumentSession['state'];
    };
  }
}
