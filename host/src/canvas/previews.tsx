import { Box, Typography } from '@mui/material';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { canonicalJson } from '../../../packages/construct-core/src/identity';
import type { RenderRequest, RenderResult, RenderTier } from '../../../packages/construct-core/src/preview-contract';
import { frameGeometry } from '../../../packages/device-catalogue/src';
import { api } from '../api';
import { FrameSkeleton } from '../FrameSkeleton';
import { tokens } from '../tokens';

export type PreviewInput = { request: RenderRequest; eligible: boolean; session: string | null };
export type PreviewEntry = {
  inputKey: string;
  result?: RenderResult;
  image?: HTMLImageElement;
  imageKey?: string;
  failed?: boolean;
};
function identity({ request: { priority: _, ...request }, ...rest }: PreviewInput) {
  return canonicalJson({ ...rest, request });
}
export function previewState(entry: PreviewEntry | undefined, input: PreviewInput, offline: boolean) {
  const matches = input.eligible && !offline && entry?.inputKey === identity(input);
  if (entry?.image)
    return matches && entry.result?.status === 'current' && entry.imageKey === entry.result.key ? 'current' : 'stale';
  if (!input.eligible || offline || entry?.failed || entry?.result?.status === 'unavailable') return 'unavailable';
  return entry ? 'loading' : 'unscheduled';
}
export function hasImage(entry?: PreviewEntry) {
  return !!entry?.image;
}
export function chooseTier(tiers: RenderTier[], width: number, height: number) {
  const sizes = [...tiers].sort((a, b) => a.width - b.width);
  return sizes.find((t) => t.width >= width && t.height >= height) ?? sizes.at(-1);
}
type Item = { input: PreviewInput; entry: PreviewEntry; small?: HTMLImageElement; target?: string; version: number };
function client(
  id: string,
  gesture: RefObject<boolean>,
  publish: (entries: Record<string, PreviewEntry>) => void,
  refresh: () => void,
) {
  const items = new Map<string, Item>(),
    queue = new Set<Item>(),
    abort = new AbortController();
  let frame = 0,
    busy = false,
    zoom = 1,
    order: Item[] = [];
  // A completion can overtake the state response carrying its key.
  const inFlightEvents = new Set<string>();
  const draw = () => {
    if (frame || abort.signal.aborted) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (gesture.current) {
        draw();
        return;
      }
      publish(Object.fromEntries([...items].map(([member, item]) => [member, item.entry])));
    });
  };
  function decode(item: Item, tier: RenderTier, small: boolean) {
    const key = item.entry.result?.imageKey;
    const image = (small && item.small) || new Image();
    if (!image.src) image.src = `/api/canvas-renders/${tier.sha256}`;
    if (small) item.small = image;
    void image.decode().then(
      () => {
        if (item.entry.result?.imageKey !== key || abort.signal.aborted) return;
        if (item.target !== tier.sha256) return;
        item.entry = { ...item.entry, image, imageKey: key, failed: false };
        draw();
      },
      () => {
        if (item.target === tier.sha256) {
          if (!small && item.small && item.entry.result?.imageKey === key) {
            const fallback = item.entry.result?.tiers.find((t) => t.tier === 's');
            if (fallback) {
              item.target = fallback.sha256;
              decode(item, fallback, true);
              return;
            }
          }
          if (small) item.small = undefined;
          item.target = undefined;
          item.entry = { ...item.entry, failed: true };
          draw();
        }
      },
    );
  }
  function resize() {
    let large = 0;
    for (const item of order) {
      const { result } = item.entry;
      if (!result?.tiers.length) continue;
      const small = chooseTier(result.tiers, 0, 0)!;
      const { width, height } = item.input.request.boot.viewport;
      const scale = zoom * devicePixelRatio;
      let tier = chooseTier(result.tiers, width * scale, height * scale)!;
      if (tier.tier !== 's' && ++large > 24) {
        if (small.tier !== 's') continue;
        tier = small;
      }
      if (item.target === tier.sha256) continue;
      item.target = tier.sha256;
      if (small.tier === 's' && !item.small && tier !== small) decode(item, small, true);
      decode(item, tier, tier.tier === 's');
    }
  }
  async function drain() {
    if (busy) return;
    busy = true;
    while (queue.size && !abort.signal.aborted) {
      const batch = order.filter((i) => queue.has(i)).slice(0, 512);
      if (!batch.length) break;
      const versions = batch.map((i) => {
        queue.delete(i);
        return i.version;
      });
      inFlightEvents.clear();
      const results = await api
        .renders(
          id,
          batch.map((i) => i.input.request),
          abort.signal,
        )
        .catch(() => []);
      if (abort.signal.aborted) return;
      let superseded = false;
      batch.forEach((item, index) => {
        if (item.version !== versions[index] || items.get(item.input.request.memberId) !== item) return;
        const result = results[index];
        if (!result || result.memberId !== item.input.request.memberId) {
          item.entry = { ...item.entry, failed: true };
          return;
        }
        if (result.status === 'superseded') superseded = true;
        if (result.status === 'pending' && inFlightEvents.has(result.key)) enqueue(item);
        if (item.entry.result?.imageKey !== result.imageKey) {
          item.small = undefined;
          item.target = undefined;
        }
        item.entry = { ...item.entry, result, failed: false };
      });
      if (superseded) refresh();
      resize();
      draw();
    }
    busy = false;
  }
  function enqueue(item: Item) {
    item.version++;
    queue.add(item);
  }
  return {
    update(inputs: PreviewInput[], scale: number) {
      zoom = scale;
      const active = new Set(inputs.map((i) => i.request.memberId));
      for (const [member, item] of items)
        if (!active.has(member)) {
          items.delete(member);
          queue.delete(item);
        }
      if (!inputs.length) draw();
      order = inputs.map((input) => {
        const member = input.request.memberId,
          key = identity(input);
        let item = items.get(member);
        if (!item || item.entry.inputKey !== key) {
          if (item) queue.delete(item);
          item = {
            input,
            version: 0,
            entry: { inputKey: key, image: item?.entry.image, imageKey: item?.entry.imageKey },
          };
          items.set(member, item);
          enqueue(item);
        }
        item.input = input;
        return item;
      });
      resize();
      if (queue.size) {
        draw();
        void drain();
      }
    },
    complete(keys?: string[]) {
      const completed = new Set(keys);
      if (busy) for (const key of completed) inFlightEvents.add(key);
      for (const item of items.values()) {
        const result = item.entry.result;
        if (keys ? result && completed.has(result.key) : result?.status === 'pending' || item.entry.failed)
          enqueue(item);
      }
      void drain();
    },
    close() {
      abort.abort();
      cancelAnimationFrame(frame);
    },
  };
}
export function useCanvasPreviews(
  id: string,
  inputs: PreviewInput[],
  zoom: number,
  gesture: RefObject<boolean>,
  refresh: () => void,
  events: RefObject<(keys?: string[]) => void>,
  ready: boolean,
) {
  const [entries, setEntries] = useState<Record<string, PreviewEntry>>({});
  const ref = useRef<ReturnType<typeof client> | null>(null);
  useEffect(() => {
    const current = client(id, gesture, setEntries, refresh);
    ref.current = current;
    events.current = current.complete;
    return () => current.close();
  }, [id, gesture, events, refresh]);
  useEffect(() => {
    if (ready || !inputs.length) ref.current?.update(inputs, zoom);
  }, [inputs, zoom, ready]);
  return entries;
}
export function Thumbnail({
  entry,
  input,
  zoom,
  offline,
  connecting,
}: {
  entry?: PreviewEntry;
  input: PreviewInput;
  zoom: number;
  offline: boolean;
  connecting: boolean;
}) {
  const state = previewState(entry, input, offline);
  const image = entry?.image;
  const current = state === 'current';
  const loading = state === 'loading';
  let label: string | null = null;
  if (connecting && !offline) label = 'Connecting';
  else if (state === 'stale') label = 'Stale preview';
  else if (state === 'unavailable') label = offline ? 'Offline' : 'Preview unavailable';
  const { boot } = input.request;
  const { geometry, device } = frameGeometry(boot.device, boot.orientation, boot.shell);
  // Keep type at screen size until even the longest word would exceed the safe width.
  const { safe, viewport } = geometry;
  const fontSize = Math.min(13 / zoom, (viewport.width - safe.left - safe.right) / 8);
  return (
    <Box
      data-preview-state={state}
      sx={{ position: 'absolute', inset: 0, bgcolor: tokens.frameBg, overflow: 'hidden' }}
    >
      {image && (
        <Box
          component="img"
          alt=""
          data-testid="canvas-thumbnail"
          src={image.src}
          data-render-key={entry?.imageKey}
          data-freshness={current ? 'current' : 'stale'}
          sx={{ display: 'block', width: '100%', height: '100%', objectFit: 'fill', pointerEvents: 'none' }}
        />
      )}
      {loading && <FrameSkeleton zoom={zoom} />}
      {label && (
        <Box
          style={{
            left: safe.left,
            right: safe.right,
            bottom: Math.max(safe.bottom, device.cornerRadius - geometry.chrome.bottom) + fontSize,
          }}
          sx={{ position: 'absolute', display: 'flex', justifyContent: 'center' }}
        >
          <Typography
            data-testid="preview-label"
            style={{ fontSize }}
            sx={{
              textAlign: 'center',
              lineHeight: 1.35,
              color: tokens.textSecondary,
              ...(image && { bgcolor: tokens.paper, padding: '0.25em 0.6em', borderRadius: '0.5em' }),
            }}
          >
            {label}
          </Typography>
        </Box>
      )}
    </Box>
  );
}
