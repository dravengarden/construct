import { defineSpecChange } from 'vasco/dsl';

export default defineSpecChange({
  version: 1,
  id: 'chg-t5w5eb',
  title: 'Construct S1: renderer and Effect feasibility spike',
  kind: 'other',
  areas: ['tooling'],
  targets: [],
  created: '2026-12-10T14:31:15.130Z',
  refs: ['chg-r4vyjb'],
  approved: {
    digest: 'sha256:c432ffa1b52d27f7736459083ade2da8d585da75708acfbcc560598e9af68500',
    blob: '056d88c97176d338dcc8d108c5cb6091ae6b6f30',
    at: '2026-12-10T22:09:39.939Z',
    by: 'owner (approval relayed by planner for doc-pwc51dnx)',
  },
  amendments: [
    {
      reason:
        'Correct Vasco kind from architecture to other for the already approved, explicitly no-Living-Spec-delta S1 experiment. No scope, spec.md, code, verification criteria, or owner decision changes. The completed implementation is d81d90c.',
      at: '2026-12-10T16:05:12.036Z',
      priorDigest: 'sha256:e75607589c74be26e3f96cd239f2e8bc6e6684dec8b2db4ce64ce28f46f9a319',
    },
  ],
});
