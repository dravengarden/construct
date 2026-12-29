/**
 * Design tokens as CSS variables (light / dark / auto), so every `sx` value
 * follows the theme without re-rendering. Palette values per scheme live in
 * `theme.ts`. Canvas and floating chrome follow Google Stitch: a full-bleed
 * dotted canvas with frosted floating panels and pills.
 */
export const tokens = {
  canvas: 'var(--construct-canvas)',
  dot: 'var(--construct-dot)',
  dotHot: 'var(--construct-dot-hot)',
  paper: 'var(--construct-paper)',
  raised: 'var(--construct-raised)',
  glass: 'var(--construct-glass)',
  glassBorder: 'var(--construct-glass-border)',
  stage: 'var(--construct-canvas)',
  text: 'var(--construct-text)',
  textSecondary: 'var(--construct-text-2)',
  textMuted: 'var(--construct-text-3)',
  divider: 'var(--construct-divider)',
  hover: 'var(--construct-hover)',
  selected: 'var(--construct-selected)',
  primary: 'var(--construct-primary)',
  frameBg: 'var(--construct-frame-bg)',
  shadow: 'var(--construct-shadow)',
  up: '#5fd38d',
  down: '#ff7a7a',
  warn: '#f5a524',
  radius: 12,
  font: '"Google Sans Text", "Google Sans", system-ui, -apple-system, "Segoe UI", sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, monospace',
} as const;

/** Frosted floating surface (panels, pills, menus). */
export const glassSx = {
  // capability.ts swaps blur for an opaque fill on the `lite` tier.
  bgcolor: `var(--construct-glass-bg, ${tokens.glass})`,
  backdropFilter: 'var(--construct-glass-filter, blur(22px) saturate(150%))',
  WebkitBackdropFilter: 'var(--construct-glass-filter, blur(22px) saturate(150%))',
  border: `1px solid ${tokens.glassBorder}`,
  boxShadow: tokens.shadow,
} as const;
