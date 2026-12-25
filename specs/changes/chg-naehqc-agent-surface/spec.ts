import { defineSpecChange } from 'vasco/dsl';

export default defineSpecChange({
  version: 1,
  id: 'chg-naehqc',
  title: 'Agent capture, diff, baselines and lazy MCP',
  kind: 'architecture',
  areas: ['service', 'shared', 'cli', 'tooling', 'packaging'],
  targets: ['specs/domains/agent-surface.md', 'specs/domains/reviews.md', 'specs/architecture/review-system.md'],
  refs: ['chg-zayqe4', 'chg-r4vyjb'],
  created: '2026-12-25T13:57:07.166Z',
});
