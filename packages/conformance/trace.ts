// Test receipt only: no service/store state is driven through this observer.
export const trace: string[] = [];
export const recordTrace = (event: string) => {
  trace.push(event);
  const observe = Reflect.get(globalThis, '__constructMeasureTrace');
  if (typeof observe === 'function' && /^(?:acquire:|release-end:|beforeAll-release-end$)/.test(event))
    void Promise.resolve(observe(event)).catch(() => undefined);
};
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const done = () => {
      signal?.removeEventListener('abort', abort);
      resolve();
    };
    const timer = setTimeout(done, ms);
    const abort = () => {
      clearTimeout(timer);
      // A deliberately asynchronous cancellation receipt.
      setTimeout(() => {
        recordTrace('abort:settled');
        reject(signal?.reason);
      }, 24);
    };
    signal?.addEventListener('abort', abort, { once: true });
  });
}
