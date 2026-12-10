import { defineSpecChange } from 'vasco/dsl';

export default defineSpecChange({
  version: 1,
  id: 'chg-nsbkf8',
  title: 'Construct P1: typed format and deterministic frame runtime',
  kind: 'architecture',
  areas: ['shared', 'host', 'cli', 'tooling', 'packaging'],
  targets: [
    'specs/architecture/construct-format.md',
    'specs/decisions/adr-5bc002-construct-format.md',
    'specs/decisions/adr-5bc001-review-boundaries.md',
    'specs/architecture/review-system.md',
    'specs/domains/story-bar.md',
    'specs/ui/host-experience.md',
  ],
  created: '2026-12-10T22:27:35.364Z',
  refs: ['chg-r4vyjb', 'chg-t5w5eb'],
  approved: {
    digest: 'sha256:174dfac3c0efce4182ebc1f56cba3527d3d653bd329787b87d0e6d415797ac75',
    blob: '3b2a396b64212c2fc3b0181d1de6b9cbec4c0385',
    at: '2026-12-10T23:03:07.190Z',
    by: 'owner (approval relayed by planner for doc-fkmajtwh)',
  },
});
