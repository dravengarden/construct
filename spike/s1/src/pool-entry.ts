import { FramePool } from './construct/pool';

// Lazy glob discovery: no draft module is executed in the pool document.
const variants = (import.meta.env.DEV ? Object.keys(import.meta.glob('/drafts/commit/*.variant.tsx')) : []).map(
  (path) => path.split('/').pop()!.replace('.variant.tsx', ''),
);
const root = document.querySelector<HTMLElement>('#pool')!;
window.__s1Pool = {
  variants,
  pool: (budget, parallelism) => new FramePool(root, budget, import.meta.env.BASE_URL, parallelism),
};
declare global {
  interface Window {
    __s1Pool?: { variants: string[]; pool: (budget: 2 | 3 | 6, parallelism?: number) => FramePool };
  }
}
