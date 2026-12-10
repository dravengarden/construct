import { EPOCH, installClock } from './construct/clock';
import './construct/page.css';
import type {} from './construct/frame-protocol';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') === 'capture' ? 'capture' : 'canvas';
const epoch = Number(params.get('epoch') ?? EPOCH);
const variant = params.get('variant');
const root = document.querySelector<HTMLElement>('#root')!;
const clock = installClock(mode, Number.isFinite(epoch) ? epoch : EPOCH);

try {
  const module: typeof import('./frame-session') = variant
    ? import.meta.env.DEV
      ? await import(
          /* @vite-ignore */ `${import.meta.env.BASE_URL}src/frame-session.ts?s1variant=${encodeURIComponent(variant)}`
        )
      : (() => {
          throw new Error('Variant module graphs require the S1 dev server');
        })()
    : await import('./frame-session');
  window.__s1Frame = await module.createSession(root, clock);
} catch (error) {
  clock.uninstall();
  const message = error instanceof Error ? error.message : String(error);
  window.__s1FrameError = message;
  root.setAttribute('role', 'alert');
  root.dataset.frameError = 'VariantUnavailable';
  root.textContent = message;
}
