/**
 * Dark desktop tokens copied from Cowboy web (`web/src/appearanceThemes.ts`,
 * dark branch: canvas #101014, paper = canvas mixed 5.5% white, text and
 * divider alphas). The Host deliberately has no theme or font switch.
 */
export const tokens = {
  canvas: '#101014',
  paper: '#1b1b1f',
  raised: '#232329',
  stage: '#0a0a0d',
  text: '#f5f5f8',
  textSecondary: '#bdbdc9',
  textMuted: '#8a8a96',
  divider: 'rgba(255,255,255,0.12)',
  hover: 'rgba(255,255,255,0.08)',
  selected: 'rgba(255,255,255,0.16)',
  primary: '#8fb3ff',
  up: '#5fd38d',
  down: '#ff7a7a',
  warn: '#ffb020',
  radius: 10,
  font: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, monospace',
} as const;
