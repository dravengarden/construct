// The clock and environment exist before importing preview/stories.
void import('./prelude')
  .then(({ environment }) => import('./frame-session-entry').then((module) => module.start(environment)))
  .catch((error) => {
    document.body.textContent = String(error);
    window.__constructFrameError = String(error);
  });
declare global {
  interface Window {
    __constructFrameError?: string;
  }
}

export {};
