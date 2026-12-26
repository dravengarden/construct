/** Minimal Chrome DevTools Protocol client over one WebSocket. */
type Msg = {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
  method?: string;
  sessionId?: string;
};

export class Cdp {
  private id = 0;
  private listeners = new Set<(m: Msg & { params?: Record<string, unknown> }) => void>();
  private pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();

  private constructor(private ws: WebSocket) {
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data)) as Msg & { params?: Record<string, unknown> };
      if (!m.id && m.method) for (const l of this.listeners) l(m);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id)!;
        this.pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message));
        else p.resolve(m.result ?? {});
      }
    });
    ws.addEventListener('close', () => {
      for (const p of this.pending.values()) p.reject(new Error('CDP closed'));
      this.pending.clear();
    });
  }

  static async connect(httpUrl: string, deadline?: AbortSignal): Promise<Cdp> {
    const signal = deadline ?? AbortSignal.timeout(5000);
    const v = (await (await fetch(`${httpUrl}/json/version`, { signal })).json()) as {
      webSocketDebuggerUrl: string;
    };
    signal.throwIfAborted();
    const ws = new WebSocket(v.webSocketDebuggerUrl);
    const abort = () => ws.close();
    signal.addEventListener('abort', abort, { once: true });
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('close', () => reject(new Error('CDP closed')), { once: true });
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP connect failed')), { once: true });
    });
    if (!deadline) signal.removeEventListener('abort', abort);
    return new Cdp(ws);
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  /** Subscribe to protocol events; returns the unsubscribe function. */
  listen(fn: (m: Msg & { params?: Record<string, unknown> }) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  close(): void {
    this.ws.close();
  }
}
