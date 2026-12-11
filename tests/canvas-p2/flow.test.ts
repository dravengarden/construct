import { expect, test } from 'bun:test';
import { resolveCanvas } from '../../cli/canvas/static';
import { flowPlans } from '../../host/src/canvas/playback';
import { fixtureAnnotation, hasSceneContribution, scene } from '../../packages/construct-core/src/annotations';
import { emptyFixture } from '../../packages/construct-core/src/fixture';
import { type CanvasSource, publicCanvasSchema } from '../../packages/construct-core/src/registry-contract';
import { ScriptRunner, scriptLength, scriptPlay, step } from '../../packages/construct-core/src/script';
import { canvasPath, design, makeWorktree } from './worktree-fixture';

function publicCanvas(source: CanvasSource) {
  const {
    source: _source,
    previews: _previews,
    stories: _stories,
    variants: _variants,
    status: _status,
    ...rest
  } = source;
  return publicCanvasSchema.parse({
    ...rest,
    status: 'live',
    worktreeId: 'tree',
    sessionId: 'session',
    origin: 'https://renderer.example',
    indexRevision: 1,
    writeReady: true,
    lastGoodLayout: null,
  });
}
test('T11 ordered literal Flow role participates in only affected source identities', () => {
  const t = makeWorktree();
  try {
    const initial = design(['First', 'Second', 'Other'], false);
    const project = (text: string) => {
      t.put(canvasPath, text);
      return resolveCanvas(t.tree, canvasPath, 'inc');
    };
    const original = project(initial);
    const flow = (order: string[]) => project(initial.replace('])]}', `],{flow:${JSON.stringify(order)}})]}`));
    const forward = flow(['First', 'Second']);
    expect(forward.status).toBe('static-only');
    expect(forward.sections[0]?.flow).toEqual(['First', 'Second']);
    expect(forward.members[0]?.sourceRevision).not.toBe(original.members[0]?.sourceRevision);
    expect(forward.members[1]?.sourceRevision).not.toBe(original.members[1]?.sourceRevision);
    expect(forward.members[2]?.sourceRevision).toBe(original.members[2]?.sourceRevision);
    expect(forward.members.map((m) => m.id)).toEqual(original.members.map((m) => m.id));
    expect(forward.members.map((m) => m.graphId)).toEqual(original.members.map((m) => m.graphId));
    const actual = publicCanvas(forward),
      plan = flowPlans(actual)[0]!;
    expect(plan.members.map((m) => m.title)).toEqual(['First', 'Second']);
    expect(
      flowPlans({
        ...actual,
        indexRevision: 2,
        layout: { state: 'missing', revision: 'missing', document: { version: 1, positions: [] } },
      })[0]?.signature,
    ).toBe(plan.signature);
    const reversed = publicCanvas(flow(['Second', 'First']));
    expect(flowPlans(reversed)[0]?.signature).not.toBe(plan.signature);
    expect(flowPlans(reversed)[0]?.members.map((m) => m.title)).toEqual(['Second', 'First']);
    expect(flowPlans({ ...actual, sessionId: 'successor' })[0]?.signature).not.toBe(plan.signature);
    // Last-good index records may retain their identity when a source
    // becomes invalid. Status itself must still cancel an active Flow.
    expect(
      flowPlans({
        ...actual,
        members: actual.members.map((m) => (m.title === 'First' ? { ...m, status: 'invalid' as const } : m)),
      })[0]?.signature,
    ).not.toBe(plan.signature);

    expect(
      flowPlans({
        ...actual,
        members: actual.members.map((m) => (m.title === 'Other' ? { ...m, graphRevision: 2 } : m)),
      })[0]?.signature,
    ).toBe(plan.signature);
    expect(
      flowPlans({
        ...actual,
        members: actual.members.map((m) => (m.title === 'Second' ? { ...m, graphRevision: 2 } : m)),
      })[0]?.signature,
    ).not.toBe(plan.signature);
  } finally {
    t.dispose();
  }
});
test('T11 actual loader/typed play markers are nonserialized and distinguish empty Script', () => {
  const input = { fixtureName: 'base', fixtures: emptyFixture() };
  const loadedScene = scene(input).loaders[0]!({ abortSignal: new AbortController().signal, loaded: {} });
  const loadedPlain = fixtureAnnotation(input).loaders[0]!({ abortSignal: new AbortController().signal, loaded: {} });
  expect(hasSceneContribution(loadedScene)).toBe(true);
  expect(hasSceneContribution(loadedPlain)).toBe(false);
  expect(hasSceneContribution(JSON.parse(JSON.stringify(loadedScene)))).toBe(false);
  expect(scriptLength(scriptPlay())).toBe(0);
  expect(
    scriptLength(
      scriptPlay(
        step('one', () => {}),
        step('two', () => {}),
      ),
    ),
  ).toBe(2);
  expect(scriptLength(async () => {})).toBeNull();
});
test('T11 cancellation of a command cannot advance the cursor or run the next step', async () => {
  const generation = new AbortController(),
    command = new AbortController();
  let started = 0,
    following = 0,
    idle = 0;
  const context = { loaded: {}, canvasElement: {} as HTMLElement };
  let settle!: () => void;
  const pending = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const runner = new ScriptRunner(
    [
      step('pending', async () => {
        started++;
        await pending;
      }),
      step('next', () => {
        following++;
      }),
    ],
    context,
    async () => {
      idle++;
    },
    generation.signal,
  );
  const run = runner.run(command.signal);
  expect(started).toBe(1);
  await expect(runner.step()).rejects.toThrow('busy');
  command.abort();
  settle();
  await expect(run).rejects.toThrow();
  expect(runner.state()).toMatchObject({ cursor: 0, total: 2, busy: false });
  expect(following).toBe(0);
  expect(idle).toBe(0);
  expect(generation.signal.aborted).toBe(false);
});
