import { hashData } from '../shared/canvasPaths';

import { Cdp } from './snapshots';

const pixels = `(async()=>{
 const canvas=document.createElement('canvas');canvas.width=600;canvas.height=180;
 const ctx=canvas.getContext('2d');
 ['serif','sans-serif','monospace','cursive','fantasy','system-ui'].forEach((family,i)=>{
 ctx.font='24px '+family;ctx.fillText('Construct Aa 012 漢字 한글 🎨',0,26+i*30);
 });
 const bytes=ctx.getImageData(0,0,600,180).data;
 return Array.from(bytes);
})()`;

// about:blank has no secure origin. Hash the raw RGBA bytes in the service.
export class CaptureLane {
  private cdp?: Cdp;
  private context?: string;
  private owner = '';
  private count = 0;
  private idle?: ReturnType<typeof setTimeout>;
  private disposing = Promise.resolve();
  private closed = false;
  private controller?: AbortController;
  constructor(
    private url: string,
    private environment: (digest: string) => void,
    private connect = Cdp.connect,
  ) {}
  reset() {
    clearTimeout(this.idle);
    const cdp = this.cdp,
      context = this.context;
    this.cdp = undefined;
    this.context = undefined;
    this.count = 0;
    if (cdp)
      this.disposing = (async () => {
        try {
          if (context)
            await Promise.race([
              cdp.send('Target.disposeBrowserContext', { browserContextId: context }),
              Bun.sleep(1000),
            ]);
        } catch {
        } finally {
          cdp.close();
        }
      })();
    return this.disposing;
  }
  close() {
    this.closed = true;
    this.controller?.abort();
    return this.reset();
  }
  // A cold service may have only cache hits. Refresh the saved digest even
  // then, without navigating or loading any adopter code.
  async probe(origin: string) {
    try {
      await this.run(
        { url: origin, config: { origin, identity: { sessionId: '' }, deadlineMs: 1500, mode: 'check' } },
        async () => ({ status: 'pass' }),
      );
    } finally {
      await this.reset();
    }
  }
  async run(
    job: { url: string; config: { origin: string; identity: { sessionId: string }; deadlineMs: number; mode: string } },
    execute: (cdp: Cdp, session: string, signal: AbortSignal) => Promise<unknown>,
  ) {
    clearTimeout(this.idle);
    const { origin, identity, deadlineMs, mode } = job.config;
    const owner = JSON.stringify([origin, identity.sessionId]);
    if (this.owner !== owner || this.count >= 50) await this.reset();
    await this.disposing;
    if (this.closed) throw Error('Capture lane closed');
    this.owner = owner;
    const controller = new AbortController();
    this.controller = controller;
    const timer = setTimeout(() => controller.abort(), deadlineMs * (mode === 'preview' ? 3 : 2) + 5000);
    const signal = controller.signal;
    try {
      this.cdp ??= await this.connect(this.url, signal);
      const cdp = this.cdp;
      const abort = () => cdp.close();
      signal.addEventListener('abort', abort, { once: true });
      try {
        this.context ??= String(
          (await cdp.send('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId,
        );
        const context = this.context;
        const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: context });
        const session = String((await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId);
        if (!this.count) {
          const version = await cdp.send('Browser.getVersion');
          const result = (await cdp.send(
            'Runtime.evaluate',
            { expression: pixels, returnByValue: true, awaitPromise: true },
            session,
          )) as { result: { value: number[] } };
          if (result.result.value.length !== 600 * 180 * 4) throw Error('Invalid font probe');
          this.environment(
            hashData([
              version.product,
              process.arch,
              new Bun.CryptoHasher('sha256').update(Buffer.from(result.result.value)).digest('hex'),
            ]),
          );
        }
        for (const site of [origin, new URL(job.url).origin])
          await cdp.send('Storage.clearDataForOrigin', { origin: site, storageTypes: 'all' }, session);
        await cdp.send('Storage.clearCookies', { browserContextId: context });
        this.count++;
        const result = await execute(cdp, session, signal);
        const closed = await cdp.send('Target.closeTarget', { targetId });
        if (!closed.success) throw Error('Target disposal failed');
        if (!result || typeof result !== 'object' || Reflect.get(result, 'status') !== 'pass' || this.count >= 50)
          await this.reset();
        else this.idle = setTimeout(() => void this.reset(), 60000);
        return result;
      } finally {
        signal.removeEventListener('abort', abort);
      }
    } catch (e) {
      await this.reset();
      throw e;
    } finally {
      clearTimeout(timer);
      this.controller = undefined;
    }
  }
}
