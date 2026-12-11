import { defineSpecChange } from 'vasco/dsl';

export default defineSpecChange({
  version: 1,
  id: 'chg-m95s0k',
  title: 'Construct P2: worktree Canvas and parallel design',
  kind: 'architecture',
  areas: ['shared', 'host', 'service', 'cli', 'desktop', 'tooling', 'packaging'],
  targets: [
    'specs/domains/construct-canvas.md',
    'specs/architecture/review-system.md',
    'specs/architecture/construct-format.md',
    'specs/domains/reviews.md',
    'specs/domains/story-bar.md',
    'specs/ui/host-experience.md',
    'specs/decisions/adr-5bc003-construct-dev-topology.md',
    'specs/decisions/adr-5bc001-review-boundaries.md',
    'specs/decisions/adr-5bc002-construct-format.md',
  ],
  created: '2026-12-11T02:10:30.583Z',
  refs: ['chg-r4vyjb', 'chg-nsbkf8', 'chg-t5w5eb'],
});
