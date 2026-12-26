/**
 * Snapshot state for the canvas overview. The service captures the images in
 * the background; the Host asks once per content, again when the visible
 * frames change while some are missing, and follows `snapshot-*` events.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { type Scheme, snapshotName } from '../../shared/canvas';
import type { ReviewDetail, ServerEvent } from '../../shared/types';
import { api } from './api';

type SnapshotEvent = Extract<ServerEvent, { type: 'snapshot-ready' | 'snapshot-failed' }>;
/** `null` means events may have been missed: ask again. */
const listeners = new Set<(e: SnapshotEvent | null) => void>();

export function publishSnapshot(e: SnapshotEvent | null): void {
  for (const l of listeners) l(e);
}

export type ShotStatus = 'ready' | 'failed';
/** Images that arrive together are shown together. */
const BATCH_MS = 120;
const NONE: ReadonlyMap<string, ShotStatus> = new Map();

export function useSnapshots(review: ReviewDetail, scheme: Scheme, moving: { readonly current: boolean }) {
  const { id, captureKey } = review;
  const identity = `${id}|${captureKey}|${scheme}`;
  const [state, setState] = useState({ identity, status: NONE });
  const pending = useRef(new Map<string, ShotStatus>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const visible = useRef<string[]>([]);
  const [asked, setAsked] = useState(0);

  const flush = useCallback(() => {
    timer.current = undefined;
    // Never commit new images while the camera moves.
    if (moving.current) {
      timer.current = setTimeout(flush, BATCH_MS);
      return;
    }
    const batch = pending.current;
    pending.current = new Map();
    if (batch.size)
      setState((s) => (s.identity === identity ? { identity, status: new Map([...s.status, ...batch]) } : s));
  }, [identity, moving]);

  useEffect(() => {
    pending.current.clear();
    const on = (e: SnapshotEvent | null) => {
      if (!e) {
        setAsked((n) => n + 1);
        return;
      }
      if (e.review !== id || e.captureKey !== captureKey || e.scheme !== scheme) return;
      const name = snapshotName(e.storyId, e.device, e.scheme);
      if (!name) return;
      pending.current.set(name, e.type === 'snapshot-ready' ? 'ready' : 'failed');
      timer.current ??= setTimeout(flush, BATCH_MS);
    };
    listeners.add(on);
    return () => {
      listeners.delete(on);
      clearTimeout(timer.current);
      timer.current = undefined;
    };
  }, [id, captureKey, scheme, flush]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` requests a resync; `review` covers changed boards.
  useEffect(() => {
    let current = true;
    if (!captureKey) return;
    api.snapshots(id, scheme, visible.current).then(
      (r) => {
        if (!current || r.captureKey !== captureKey) return;
        const status = new Map<string, ShotStatus>();
        for (const name of r.failed) status.set(name, 'failed');
        for (const name of r.ready) status.set(name, 'ready');
        setState({ identity, status });
      },
      () => undefined, // recorded by the API layer; the next event or resync asks again
    );
    return () => {
      current = false;
    };
  }, [review, id, captureKey, scheme, identity, asked]);

  const status = state.identity === identity ? state.status : NONE;
  const statusRef = useRef(status);
  statusRef.current = status;
  /** Report the frames on screen; missing ones are captured first. */
  const setVisible = useCallback((names: string[]) => {
    const missing = names.filter((n) => !statusRef.current.has(n)).slice(0, 256);
    const changed = missing.some((n) => !visible.current.includes(n));
    visible.current = missing;
    if (changed) setAsked((n) => n + 1);
  }, []);

  return { status, setVisible };
}
