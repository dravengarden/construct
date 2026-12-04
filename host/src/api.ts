import type {
  FeedbackComment,
  FeedbackView,
  NewCommentRequest,
  ReviewDetail,
  ReviewSummary,
  ServerEvent,
  VerdictRequest,
} from '../../shared/types';

function csrf(): string {
  return document.querySelector('meta[name="sbr-csrf"]')?.getAttribute('content') ?? '';
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-SBR-CSRF': csrf(), ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      const j = (await res.json()) as { error?: { message?: string } };
      msg = j.error?.message ?? msg;
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  const type = res.headers.get('content-type') ?? '';
  return (type.includes('json') ? await res.json() : await res.text()) as T;
}

export const api = {
  reviews: (all = false) =>
    call<{ reviews: ReviewSummary[] }>(`/api/reviews${all ? '?all=1' : ''}`).then((r) => r.reviews),
  review: (id: string) =>
    call<{ review: ReviewDetail }>(`/api/reviews/${encodeURIComponent(id)}`).then((r) => r.review),
  setHidden: (id: string, hidden: boolean) =>
    call<{ ok: true }>(`/api/reviews/${encodeURIComponent(id)}/hidden`, {
      method: 'PUT',
      body: JSON.stringify({ hidden }),
    }),
  feedback: (id: string, all = false) =>
    call<{ feedback: FeedbackView }>(`/api/feedback?review=${encodeURIComponent(id)}${all ? '&all=1' : ''}`).then(
      (r) => r.feedback,
    ),
  feedbackMarkdown: (id: string, boardKey?: string) => {
    const q = new URLSearchParams({ review: id });
    if (boardKey) q.set('board', boardKey);
    return call<string>(`/api/feedback.md?${q}`);
  },
  addComment: (req: NewCommentRequest) =>
    call<{ comment: FeedbackComment }>('/api/comments', { method: 'POST', body: JSON.stringify(req) }).then(
      (r) => r.comment,
    ),
  setVerdict: (req: VerdictRequest) =>
    call<{ ok: true }>('/api/verdicts', { method: 'PUT', body: JSON.stringify(req) }),
};

/**
 * Server events. EventSource cannot send custom headers, so the stream is
 * read with fetch (same Origin/CSRF gate as every API call) and reconnects.
 */
export function subscribeEvents(onEvent: (e: ServerEvent) => void, onConnect?: () => void): () => void {
  let stopped = false;
  let ctrl: AbortController | null = null;
  const loop = async () => {
    while (!stopped) {
      let failed = false;
      ctrl = new AbortController();
      try {
        const res = await fetch('/api/events', {
          headers: { 'X-SBR-CSRF': csrf() },
          signal: ctrl.signal,
          credentials: 'same-origin',
        });
        if (!res.ok || !res.body) throw new Error(String(res.status));
        // Events may have been missed while disconnected: let the caller resync.
        onConnect?.();
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let idx = buf.indexOf('\n\n');
          while (idx >= 0) {
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const data = block
              .split('\n')
              .filter((l) => l.startsWith('data: '))
              .map((l) => l.slice(6))
              .join('\n');
            if (data) {
              try {
                onEvent(JSON.parse(data) as ServerEvent);
              } catch {
                /* ignore */
              }
            }
            idx = buf.indexOf('\n\n');
          }
        }
      } catch {
        failed = true;
      }
      // A cleanly ended stream reconnects at once; failures back off.
      if (!stopped && failed) await new Promise((r) => setTimeout(r, 3000));
    }
  };
  void loop();
  return () => {
    stopped = true;
    ctrl?.abort();
  };
}
