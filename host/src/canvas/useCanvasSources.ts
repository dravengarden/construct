import { useCallback, useRef, useState } from 'react';
import type { CanvasSummary } from '../../../shared/canvasNavigation';
import { api } from '../api';

// A slower list response must not reinsert an entry after a newer invalidation.
export function useCanvasSources() {
  const [sources, setSources] = useState<CanvasSummary[]>([]);
  const sequence = useRef(0);
  const refresh = useCallback(() => {
    const expected = ++sequence.current;
    void api.canvases().then(
      (rows) => {
        if (expected === sequence.current) setSources(rows);
      },
      () => undefined,
    );
  }, []);
  return [sources, refresh] as const;
}
