import type { FrameApi, FrameRequest } from './frame-protocol';

export interface TileRequest extends FrameRequest {
  id: string;
  variant?: string;
  mode?: 'canvas' | 'capture';
  epoch?: number;
}
type Slot = {
  element: HTMLIFrameElement;
  api?: FrameApi;
  scope?: string;
  request?: TileRequest;
  generation: number;
  cleanup?: ReturnType<FrameApi['diagnostics']>;
};
type Tile = {
  element: HTMLDivElement;
  photo: HTMLImageElement;
  message: HTMLDivElement;
  position: number;
  status: string;
};
const WIDTH = 390;
const HEIGHT = 600;
const GAP = 16;

export async function frameApi(element: HTMLIFrameElement, timeout = 20000): Promise<FrameApi> {
  const start = performance.now();
  for (;;) {
    const win = element.contentWindow;
    if (win?.__s1FrameError) throw new Error(win.__s1FrameError);
    if (win?.__s1Frame) return win.__s1Frame;
    if (performance.now() - start > timeout) throw new Error('Frame boot timeout');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export class FramePool {
  private readonly slots: Slot[] = [];
  private readonly tiles = new Map<string, Tile>();
  constructor(
    private readonly root: HTMLElement,
    readonly budget: 2 | 3 | 6,
    private readonly base = '/',
    readonly parallelism: number = budget,
  ) {
    if (!Number.isInteger(parallelism) || parallelism < 1 || parallelism > budget)
      throw new Error('Invalid admission parallelism');
    root.style.cssText = 'position:relative;min-height:100%;min-width:100%;';
  }

  private position(index: number) {
    return { left: `${GAP + (index % 3) * (WIDTH + GAP)}px`, top: `${GAP + Math.floor(index / 3) * (HEIGHT + GAP)}px` };
  }

  private ensureTile(id: string): Tile {
    const old = this.tiles.get(id);
    if (old) return old;
    const position = this.tiles.size;
    const element = document.createElement('div');
    element.dataset.tile = id;
    element.style.cssText = `position:absolute;width:${WIDTH}px;height:${HEIGHT}px;background:#1d2328;border:1px solid #43534a;color:white;overflow:hidden;`;
    Object.assign(element.style, this.position(position));
    const photo = document.createElement('img');
    photo.alt = `Snapshot of ${id}`;
    photo.style.cssText = 'width:100%;height:100%;object-fit:contain;';
    photo.hidden = true;
    const message = document.createElement('div');
    message.setAttribute('role', 'status');
    message.style.cssText = 'padding:12px;font:14px sans-serif;';
    message.textContent = 'Snapshot not captured';
    element.append(photo, message);
    this.root.append(element);
    const tile = { element, photo, message, position, status: 'thumbnail' };
    this.tiles.set(id, tile);
    return tile;
  }

  setThumbnail(id: string, dataUrl: string) {
    const tile = this.ensureTile(id);
    tile.photo.src = dataUrl;
    tile.photo.hidden = false;
    tile.message.hidden = true;
  }

  private newSlot(): Slot {
    const element = document.createElement('iframe');
    element.title = 'Live frame';
    element.style.cssText = `position:absolute;width:${WIDTH}px;height:${HEIGHT}px;border:0;z-index:1;`;
    this.root.append(element);
    const slot: Slot = { element, generation: 0 };
    this.slots.push(slot);
    return slot;
  }

  private async release(slot: Slot) {
    if (slot.request) {
      const tile = this.ensureTile(slot.request.id);
      tile.status = 'thumbnail';
      tile.element.dataset.status = 'thumbnail';
      tile.message.textContent = 'Snapshot not captured';
      tile.message.hidden = !!tile.photo.getAttribute('src');
      tile.photo.hidden = !tile.photo.getAttribute('src');
    }
    if (slot.api) slot.cleanup = await slot.api.dispose();
    slot.request = undefined;
    slot.element.hidden = true;
  }

  private async assign(slot: Slot, request: TileRequest) {
    const tile = this.ensureTile(request.id);
    const scope = JSON.stringify([request.variant ?? '', request.mode ?? 'canvas', request.epoch ?? null]);
    // Capture starts in a fresh document to reset all module/global
    // state, including performance.now. Canvas may reuse a disposed realm.
    const sameDocument = request.mode !== 'capture' && slot.scope === scope && slot.api;
    try {
      if (!sameDocument) {
        await slot.api?.shutdown();
        slot.api = undefined;
        slot.scope = scope;
        slot.generation++;
        // Reuse the iframe element but navigate for a different module graph.
        const params = new URLSearchParams({ mode: request.mode ?? 'canvas' });
        if (request.variant) params.set('variant', request.variant);
        if (request.epoch !== undefined) params.set('epoch', String(request.epoch));
        slot.element.src = `${this.base}frame.html?${params}`;
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Iframe load timeout')), 20000);
          slot.element.addEventListener(
            'load',
            () => {
              clearTimeout(timeout);
              resolve();
            },
            { once: true },
          );
        });
        slot.api = await frameApi(slot.element);
      }
      slot.element.hidden = false;
      slot.request = request;
      slot.element.dataset.frame = request.id;
      Object.assign(slot.element.style, this.position(tile.position));
      await slot.api!.mount(request);
      const failed = slot.element.contentDocument?.querySelector('[data-frame-error]');
      tile.status = failed ? 'error' : 'live';
      tile.message.hidden = true;
    } catch (error) {
      // A draft that cannot load owns only this tile; no sibling is touched.
      slot.request = request;
      slot.element.hidden = true;
      tile.status = 'error';
      tile.element.dataset.error = String(error);
      tile.photo.hidden = true;
      tile.message.textContent = String(error);
      tile.message.hidden = false;
    }
    tile.element.dataset.status = tile.status;
  }

  private async batches<T>(items: readonly T[], action: (item: T) => Promise<void>) {
    for (let i = 0; i < items.length; i += this.parallelism) {
      await Promise.all(items.slice(i, i + this.parallelism).map(action));
    }
  }

  async show(requests: readonly TileRequest[]) {
    for (const request of requests) this.ensureTile(request.id);
    const desired = requests.slice(0, this.budget);
    const retained = new Set<Slot>();
    const pending: TileRequest[] = [];
    for (const request of desired) {
      const existing = this.slots.find(
        (slot) =>
          slot.request?.id === request.id &&
          JSON.stringify(slot.request) === JSON.stringify(request) &&
          this.tiles.get(request.id)?.status === 'live',
      );
      if (existing) retained.add(existing);
      else pending.push(request);
    }
    const free = this.slots.filter((slot) => !retained.has(slot));
    await this.batches(free, (slot) => this.release(slot));
    await this.batches(pending, (request) => this.assign(free.shift() ?? this.newSlot(), request));
    return this.inspect();
  }

  inspect() {
    return {
      slots: this.slots.map((slot) => ({
        generation: slot.generation,
        id: slot.request?.id,
        scope: slot.scope,
        cleanup: slot.cleanup,
        diagnostics: slot.api?.diagnostics(),
        audit: slot.api?.audit(),
      })),
      tiles: [...this.tiles].map(([id, tile]) => ({
        id,
        status: tile.status,
        hasSnapshot: !!tile.photo.getAttribute('src'),
      })),
    };
  }

  async dispose() {
    const receipts = await Promise.all(
      this.slots.map(async (slot) => {
        await slot.api?.shutdown();
        const receipt = { id: slot.request?.id, diagnostics: slot.api?.diagnostics(), audit: slot.api?.audit() };
        slot.element.remove();
        return receipt;
      }),
    );
    this.slots.length = 0;
    for (const tile of this.tiles.values()) tile.element.remove();
    this.tiles.clear();
    return receipts;
  }
}
