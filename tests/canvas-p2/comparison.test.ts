import { expect, test } from 'bun:test';
import { compatibleSelection } from '../../host/src/canvas/comparison';
import { overrideSelection } from '../../packages/construct-core/src/annotations';
import { canvasAssignmentSchema } from '../../packages/construct-core/src/assignment';
import { decodeCanvasInit } from '../../packages/construct-core/src/canvas-bridge';
import { matchesAssignment } from '../../packages/construct-core/src/canvas-client';
import { requestedAssignmentId } from '../../packages/construct-core/src/frame-request';
import { decodeInit } from '../../packages/construct-core/src/wire';

test('T10 explicit overlay is a closed P2 request, hashed before final selection; P1 unchanged', async () => {
  const declared = { story: 'story', fixture: 'empty', playMode: 'auto' as const };
  const overlay = { ...declared, selectionOverrides: [{ slot: 'data', fixture: 'huge' }] };
  const init = { protocol: 2, type: 'construct-init', documentId: 'doc', assignment: overlay };
  expect(decodeInit(init)).toBeUndefined();
  expect(decodeCanvasInit(init)?.assignment).toEqual(overlay);
  expect(
    canvasAssignmentSchema.safeParse({
      ...overlay,
      selectionOverrides: [...overlay.selectionOverrides, ...overlay.selectionOverrides],
    }).success,
  ).toBe(false);
  expect(await requestedAssignmentId('member', overlay)).not.toBe(await requestedAssignmentId('member', declared));
  const selected = [
    { slot: 'meta', fixture: 'meta' },
    { slot: 'data', fixture: 'empty' },
  ];
  expect(overrideSelection(selected, overlay.selectionOverrides)).toEqual([
    { slot: 'meta', fixture: 'meta' },
    { slot: 'data', fixture: 'huge' },
  ]);
  expect(() => overrideSelection(selected, [{ slot: 'wrong', fixture: 'huge' }])).toThrow();
  const fixtures = [
    { slot: 'meta', choices: [{ name: 'meta', latency: [], failures: [] }] },
    {
      slot: 'data',
      choices: [
        { name: 'empty', latency: [], failures: [] },
        { name: 'huge', latency: ['slow'], failures: [] },
      ],
    },
  ];
  expect(compatibleSelection({ fixtures }, overlay.selectionOverrides)).toBe(true);
  expect(
    compatibleSelection({ fixtures }, [
      { slot: 'data', fixture: 'huge', variant: { kind: 'failure', name: 'absent' } },
    ]),
  ).toBe(false);
  const applied = {
    story: 'story',
    args: {},
    globals: {},
    selection: [
      { slot: 'meta', fixture: 'meta' },
      { slot: 'data', fixture: 'huge' },
    ],
    fixtures,
  };
  expect(matchesAssignment(applied, overlay)).toBe(true);
  expect(matchesAssignment({ ...applied, selection: selected }, overlay)).toBe(false);
  expect(matchesAssignment(applied, { ...declared, selectionOverrides: [{ slot: 'meta', fixture: 'meta' }] })).toBe(
    false,
  );
});
