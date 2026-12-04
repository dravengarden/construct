/**
 * Host side of the per-load MessageChannel bridge. A fresh channel is created
 * on every iframe load; the old port is closed and anything arriving on it is
 * ignored. `args` / `runtime-settings` sent before `ready` are queued
 * (patches coalesced) and flushed after `ready`.
 */
import {
  BRIDGE_PROTOCOL,
  type HostToStory,
  type Json,
  parseStoryMessage,
  type StoryToHost,
} from '../../shared/protocol';

export interface ChannelLike {
  port1: PortLike;
  port2: unknown;
}

export interface PortLike {
  onmessage: ((ev: { data: unknown }) => void) | null;
  postMessage(m: unknown): void;
  close(): void;
  start?(): void;
}

export interface BridgeEnv {
  createChannel(): ChannelLike;
  postInit(message: unknown, targetOrigin: string, transfer: unknown[]): void;
  nonce(): string;
}

export const browserEnv = (frame: () => HTMLIFrameElement | null): BridgeEnv => ({
  createChannel: () => new MessageChannel() as unknown as ChannelLike,
  postInit: (m, origin, transfer) => frame()?.contentWindow?.postMessage(m, origin, transfer as Transferable[]),
  nonce: () => crypto.randomUUID(),
});

export class HostBridge {
  private port: PortLike | null = null;
  private generation = 0;
  private origin: string | null = null;
  private ready = false;
  private pendingArgs: Record<string, Json> | null = null;
  private pendingSettings: Record<string, Json> | null = null;
  private pendingOther: HostToStory[] = [];

  constructor(
    private readonly env: BridgeEnv,
    private readonly onMessage: (m: StoryToHost, generation: number) => void,
  ) {}

  get isReady(): boolean {
    return this.ready;
  }

  get currentGeneration(): number {
    return this.generation;
  }

  get currentOrigin(): string | null {
    return this.origin;
  }

  /** Call on every iframe `load`. Returns the new channel generation. */
  connect(targetOrigin: string): number {
    this.disconnect();
    const gen = ++this.generation;
    this.origin = targetOrigin;
    const ch = this.env.createChannel();
    const port = ch.port1;
    this.port = port;
    port.onmessage = (ev) => {
      if (this.port !== port || this.generation !== gen) return;
      const msg = parseStoryMessage(ev.data);
      if (!msg) return;
      if (msg.type === 'ready') {
        if (msg.protocol !== BRIDGE_PROTOCOL) return;
        this.ready = true;
        this.onMessage(msg, gen);
        this.flush();
        return;
      }
      this.onMessage(msg, gen);
    };
    port.start?.();
    this.env.postInit({ type: 'sbr-init', protocol: BRIDGE_PROTOCOL, nonce: this.env.nonce() }, targetOrigin, [
      ch.port2,
    ]);
    return gen;
  }

  disconnect(): void {
    if (this.port) {
      this.port.onmessage = null;
      this.port.close();
    }
    this.port = null;
    this.origin = null;
    this.ready = false;
    this.pendingArgs = null;
    this.pendingSettings = null;
    this.pendingOther = [];
  }

  send(msg: HostToStory): void {
    if (!this.ready || !this.port) {
      if (msg.type === 'args') this.pendingArgs = { ...(this.pendingArgs ?? {}), ...msg.patch };
      else if (msg.type === 'runtime-settings')
        this.pendingSettings = { ...(this.pendingSettings ?? {}), ...msg.patch };
      else if (msg.type === 'keyboard') {
        this.pendingOther = this.pendingOther.filter((m) => m.type !== 'keyboard');
        this.pendingOther.push(msg);
      }
      // Actions, picks, and flashes are one-shot: dropped before ready.
      return;
    }
    this.port.postMessage(msg);
  }

  private flush(): void {
    if (!this.port) return;
    if (this.pendingSettings) this.port.postMessage({ type: 'runtime-settings', patch: this.pendingSettings });
    if (this.pendingArgs) this.port.postMessage({ type: 'args', patch: this.pendingArgs });
    for (const m of this.pendingOther) this.port.postMessage(m);
    this.pendingArgs = null;
    this.pendingSettings = null;
    this.pendingOther = [];
  }
}
