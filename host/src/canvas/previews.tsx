import { Box, Typography } from '@mui/material';
import { useEffect, useMemo, useRef, useState } from 'react';
import { verifiedReceiptIdentity } from '../../../packages/construct-core/src/canvas-bridge';
import { matchesAssignment } from '../../../packages/construct-core/src/canvas-client';
import { canonicalJson, type FrameTargetReference } from '../../../packages/construct-core/src/identity';
import type { PreviewRequest, PreviewResult } from '../../../packages/construct-core/src/preview-contract';
import { frameGeometry } from '../../../packages/device-catalogue/src';
import { api } from '../api';
import { FrameSkeleton } from '../FrameSkeleton';
import { tokens } from '../tokens';

export type PreviewInput = {
  request: PreviewRequest;
  eligible: boolean;
  story: FrameTargetReference;
  variant: string | null;
};
export type PreviewEntry = { key: string; result?: PreviewResult; loading?: boolean };
export type PreviewState = 'unscheduled' | 'loading' | 'current' | 'stale' | 'unavailable';
export const CLIENT_PREVIEW_CACHE_MAX = 128;
export const CLIENT_PREVIEW_CONCURRENCY = 2;
export function previewInputKey(value: PreviewInput) {
  return canonicalJson(value);
}
export function previewState(entry: PreviewEntry | undefined, input: PreviewInput, offline: boolean): PreviewState {
  const result = entry?.result;
  const current = input.eligible && entry?.key === previewInputKey(input) && result?.status === 'current';
  const image = result && result.status !== 'unavailable' ? result.image : null;
  if (current && image) return 'current';
  if (image) return 'stale';
  if (entry?.loading && input.eligible && !offline) return 'loading';
  if (!result && input.eligible && !offline) return 'unscheduled';
  return 'unavailable';
}
export async function runProgressivePreviewQueue<T>(
  items: readonly T[],
  concurrency: number,
  signal: AbortSignal,
  run: (item: T) => Promise<void>,
) {
  let cursor = 0;
  const next = () => (cursor < items.length ? items[cursor++] : undefined);
  const worker = async () => {
    for (;;) {
      if (signal.aborted) return;
      const item = next();
      if (item === undefined) return;
      await run(item);
    }
  };
  const workers = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
}
// Bounded-concurrency progressive queue across all visible/eligible members
// (never hard-dropping members past 64) with bounded client LRU cache.
export function useCanvasPreviews(id: string, inputs: PreviewInput[], paused: boolean) {
  const signature = canonicalJson(inputs);
  const plan = useMemo(() => JSON.parse(signature) as PreviewInput[], [signature]);
  const [entries, setEntries] = useState<Record<string, PreviewEntry>>({});
  const cache = useRef(new Map<string, PreviewResult>());
  useEffect(() => {
    if (!plan.length) cache.current.clear();
    const activeMembers = new Set(plan.map((input) => input.request.memberId));
    setEntries((prior) =>
      Object.fromEntries(Object.entries(prior).filter(([memberId]) => activeMembers.has(memberId))),
    );
    if (paused || !plan.length) return;
    const abort = new AbortController();
    void runProgressivePreviewQueue(plan, CLIENT_PREVIEW_CONCURRENCY, abort.signal, async (input) => {
      const key = previewInputKey(input),
        member = input.request.memberId;
      let result = cache.current.get(key);
      if (!result || result.status === 'unavailable') {
        setEntries((prior) => ({
          ...prior,
          [member]: { key, ...(prior[member]?.result ? { result: prior[member]!.result } : {}), loading: true },
        }));
        try {
          result = await api.preview(id, input.request, abort.signal);
          if (result.status === 'current') {
            const receipt = await verifiedReceiptIdentity(result.receipt),
              request = input.request;
            if (
              !receipt ||
              receipt.identity.canvasId !== id ||
              receipt.identity.sessionId !== request.sessionId ||
              receipt.identity.sourceRevision !== request.sourceRevision ||
              receipt.identity.graphId !== request.graphId ||
              receipt.identity.graphRevision !== request.graphRevision ||
              canonicalJson(receipt.boot) !== canonicalJson(request.boot) ||
              canonicalJson(receipt.assignment.story) !== canonicalJson(input.story) ||
              receipt.assignment.variant !== input.variant ||
              receipt.assignment.playMode !== request.assignment.playMode ||
              !matchesAssignment({ ...receipt.assignment, story: request.assignment.story }, request.assignment)
            )
              result = {
                status: 'unavailable',
                message: 'Thumbnail receipt does not match current requested identity',
              };
          }
        } catch (error) {
          result = { status: 'unavailable', message: String(error) };
        }
        if (abort.signal.aborted) return;
        cache.current.delete(key);
        cache.current.set(key, result);
        while (cache.current.size > CLIENT_PREVIEW_CACHE_MAX) cache.current.delete(cache.current.keys().next().value!);
      } else {
        // Refresh LRU order on cache hit.
        cache.current.delete(key);
        cache.current.set(key, result);
      }
      const accepted = result;
      setEntries((prior) => ({ ...prior, [member]: { key, result: accepted, loading: false } }));
    });
    return () => abort.abort();
  }, [id, plan, paused]);
  return entries;
}
export function hasImage(entry?: PreviewEntry) {
  return !!entry?.result && entry.result.status !== 'unavailable';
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
  const result = entry?.result;
  const current = state === 'current';
  const image = result && result.status !== 'unavailable' ? result.image : null;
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
          src={`data:image/png;base64,${image.base64}`}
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
