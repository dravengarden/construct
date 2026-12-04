/**
 * Design tokens as CSS variables (light / dark / auto), so every `sx` value
 * follows the theme without re-rendering. Palette values per scheme live in
 * `theme.ts`. Canvas and floating chrome follow Google Stitch: a full-bleed
 * dotted canvas with frosted floating panels and pills.
 */
export const tokens = {
  canvas: 'var(--sbr-canvas)',
  dot: 'var(--sbr-dot)',
  dotHot: 'var(--sbr-dot-hot)',
  paper: 'var(--sbr-paper)',
  raised: 'var(--sbr-raised)',
  glass: 'var(--sbr-glass)',
  glassBorder: 'var(--sbr-glass-border)',
  stage: 'var(--sbr-canvas)',
  text: 'var(--sbr-text)',
  textSecondary: 'var(--sbr-text-2)',
  textMuted: 'var(--sbr-text-3)',
  divider: 'var(--sbr-divider)',
  hover: 'var(--sbr-hover)',
  selected: 'var(--sbr-selected)',
  primary: 'var(--sbr-primary)',
  frameBg: 'var(--sbr-frame-bg)',
  shadow: 'var(--sbr-shadow)',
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
  bgcolor: `var(--sbr-glass-bg, ${tokens.glass})`,
  backdropFilter: 'var(--sbr-glass-filter, blur(22px) saturate(150%))',
  WebkitBackdropFilter: 'var(--sbr-glass-filter, blur(22px) saturate(150%))',
  border: `1px solid ${tokens.glassBorder}`,
  boxShadow: tokens.shadow,
} as const;
