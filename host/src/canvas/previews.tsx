import { Box, Typography } from '@mui/material';
import { useEffect, useMemo, useRef, useState } from 'react';
import { verifiedReceiptIdentity } from '../../../packages/construct-core/src/canvas-bridge';
import { matchesAssignment } from '../../../packages/construct-core/src/canvas-client';
import { canonicalJson, type StoryReference } from '../../../packages/construct-core/src/identity';
import type { PreviewRequest, PreviewResult } from '../../../packages/construct-core/src/preview-contract';
import { api } from '../api';
import { FrameSkeleton } from '../FrameSkeleton';
import { tokens } from '../tokens';

export type PreviewInput = {
  request: PreviewRequest;
  eligible: boolean;
  story: StoryReference;
  variant: string | null;
};
export type PreviewEntry = { key: string; result: PreviewResult };
export function previewInputKey(value: PreviewInput) {
  return canonicalJson(value);
}
// One actual internal capture request at a time in this Host document.
// Layout/index-only changes do not replace the request signature.
export function useCanvasPreviews(id: string, inputs: PreviewInput[], paused: boolean) {
  const signature = canonicalJson(inputs.slice(0, 64));
  const plan = useMemo(() => JSON.parse(signature) as PreviewInput[], [signature]);
  const [entries, setEntries] = useState<Record<string, PreviewEntry>>({});
  const cache = useRef(new Map<string, PreviewResult>());
  useEffect(() => {
    const activeMembers = new Set(plan.map((input) => input.request.memberId));
    setEntries((prior) => Object.fromEntries(Object.entries(prior).filter(([id]) => activeMembers.has(id))));
    if (paused) return;
    const abort = new AbortController();
    void (async () => {
      for (const input of plan) {
        if (abort.signal.aborted) return;
        const key = previewInputKey(input),
          member = input.request.memberId;
        let result = cache.current.get(key);
        if (!result || result.status === 'unavailable') {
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
          while (cache.current.size > 64) cache.current.delete(cache.current.keys().next().value!);
        }
        const accepted = result;
        setEntries((prior) => ({ ...prior, [member]: { key, result: accepted } }));
      }
    })();
    return () => abort.abort();
  }, [id, plan, paused]);
  return entries;
}
export function Thumbnail({ entry, input }: { entry?: PreviewEntry; input?: PreviewInput }) {
  const result = entry?.result;
  const current = input?.eligible && entry?.key === previewInputKey(input) && result?.status === 'current';
  return (
    <Box sx={{ position: 'absolute', inset: 0, bgcolor: tokens.stage, overflow: 'hidden' }}>
      {result && result.status !== 'unavailable' ? (
        <>
          <Box
            component="img"
            alt=""
            data-testid="canvas-thumbnail"
            src={`data:image/png;base64,${result.image.base64}`}
            data-freshness={current ? 'current' : 'stale'}
            sx={{ display: 'block', width: '100%', height: '100%', objectFit: 'fill', pointerEvents: 'none' }}
          />
          {!current && (
            <Typography
              sx={{
                position: 'absolute',
                bottom: 6,
                left: 6,
                bgcolor: tokens.paper,
                color: tokens.textSecondary,
                p: 0.5,
                borderRadius: 1,
                fontSize: 12,
              }}
            >
              Stale preview
            </Typography>
          )}
        </>
      ) : (
        <>
          <FrameSkeleton zoom={1} fade={false} />
          {result?.status === 'unavailable' && (
            <Typography sx={{ position: 'absolute', inset: 'auto 8px 8px', color: tokens.textSecondary, fontSize: 12 }}>
              Preview unavailable
            </Typography>
          )}
        </>
      )}
    </Box>
  );
}
