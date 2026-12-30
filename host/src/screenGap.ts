export interface ScreenMetrics {
  standalone: boolean;
  screenHeight: number;
  innerHeight: number;
  safeTop: number;
}

/**
 * Height in CSS px that an installed iOS app leaves blank at the bottom.
 *
 * With `viewport-fit=cover` and a translucent status bar the page starts at the
 * top of the screen, but iOS can still subtract the status bar from the layout
 * viewport. Fixed elements then end that much above the bottom of the screen.
 * Only a shortfall equal to the top inset counts: other differences are a
 * keyboard, a split view or a rotated screen.
 */
export function screenGap(m: ScreenMetrics): number {
  if (!m.standalone || m.safeTop <= 0) return 0;
  const missing = m.screenHeight - m.innerHeight;
  return Math.abs(missing - m.safeTop) <= 1 ? missing : 0;
}
