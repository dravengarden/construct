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
  approved: {
    digest: 'sha256:14dad031f06065dbe9f142aa99f7a8a56247c033a3d956406a639d91a0183579',
    blob: '1d93b56a5477c73741f91e4c5938616dce46dc92',
    at: '2026-12-22T06:48:33.646Z',
    by: 'owner (chat approval on 2026-12-22)',
  },
  amendments: [
    {
      reason:
        'Owner selected admission-only expiry semantics (option A) after the verified T1b counterexample: preserve one-use grants and fenced lock handoff without a hard filesystem completion deadline.',
      at: '2026-12-11T03:53:19.349Z',
      priorDigest: 'sha256:637c6a3937b46b717be5f3502d91ed8d6f145045906bc8aec24697867c8faed8',
    },
    {
      reason:
        'Owner decision on 2026-12-14: limit P2 admission to Hawk Chromium desktop, defer physical-device and Safari/WKWebView measurements to a future change, and propose the desktop envelope for approval.',
      at: '2026-12-14T11:54:35.473Z',
      priorDigest: 'sha256:1aa3a25ea6b047ac8277f9c8458803590f12adf0dd474129366840fe70d87f8f',
    },
    {
      reason:
        'Owner decision on 2026-12-21: close P2 without a passing T13 performance verdict. Record the failed six-slot trial, defer the performance retest to a future change, and keep the six-slot pool.',
      at: '2026-12-21T02:42:20.396Z',
      priorDigest: 'sha256:d5fe69a0475a7c2c761873a788a28a5adfabe1e95a6a07d3c39605dfe846c6c1',
    },
  ],
});
