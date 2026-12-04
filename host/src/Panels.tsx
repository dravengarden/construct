import CloseIcon from '@mui/icons-material/Close';
import { Box, Button, Chip, IconButton, TextField, Tooltip, Typography } from '@mui/material';
import { useEffect, useRef } from 'react';
import type { Board, CommentContext, CommentTarget, FeedbackComment, FeedbackView } from '../../shared/types';
import { tokens } from './tokens';

export interface CommentDraft {
  body: string;
  context: CommentContext;
  target: CommentTarget | null;
  /** Pin selection in progress for this pick id. */
  pickId: string | null;
}

const DRAFT_KEY = 'sbr-draft';

export function loadDraft(): CommentDraft | null {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as CommentDraft | null;
    return d && typeof d.body === 'string' && d.context ? d : null;
  } catch {
    return null;
  }
}

export function saveDraft(d: CommentDraft | null): void {
  if (d) localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  else localStorage.removeItem(DRAFT_KEY);
}

export function BoardsPanel({
  boards,
  boardKey,
  onPick,
  openByBoard,
}: {
  boards: Board[];
  boardKey: string | null;
  onPick: (b: Board) => void;
  openByBoard: Map<string, number>;
}) {
  const drafts = boards.filter((b) => b.draft);
  const rest = boards.filter((b) => !b.draft);
  const row = (b: Board) => {
    const open = openByBoard.get(b.key) ?? 0;
    return (
      <Box
        key={b.key}
        onClick={() => onPick(b)}
        title={b.importPath}
        sx={{
          mx: 1,
          px: 1.25,
          py: 0.85,
          borderRadius: '10px',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          bgcolor: b.key === boardKey ? tokens.selected : 'transparent',
          '&:hover': { bgcolor: b.key === boardKey ? tokens.selected : tokens.hover },
        }}
      >
        <Typography noWrap sx={{ fontSize: 13, flex: 1 }}>
          {b.title.replace(/^Drafts\//, '')}
        </Typography>
        <Typography sx={{ fontSize: 10, color: tokens.textMuted }}>{b.stories.length}</Typography>
        {open > 0 && <Chip size="small" label={open} sx={{ height: 16, fontSize: 10 }} color="warning" />}
      </Box>
    );
  };
  return (
    <Box sx={{ py: 1 }}>
      <Typography sx={{ px: 1.5, fontSize: 10, color: tokens.textMuted, textTransform: 'uppercase' }}>
        Drafts
      </Typography>
      {drafts.length ? (
        drafts.map(row)
      ) : (
        <Typography sx={{ px: 2.25, fontSize: 12, color: tokens.textMuted }}>None</Typography>
      )}
      <Typography
        sx={{ px: 2.25, pt: 1.5, pb: 0.5, fontSize: 11, fontWeight: 600, color: tokens.textMuted, letterSpacing: 0.4 }}
      >
        All boards
      </Typography>
      {rest.map(row)}
    </Box>
  );
}

function contextSummary(c: CommentContext | null): string {
  if (!c) return '';
  const parts = [c.device, c.orientation === 'landscape' ? 'landscape' : null, c.shell, c.keyboard.open ? 'kb' : null];
  return parts.filter(Boolean).join(' · ');
}

export function CommentsPanel({
  board,
  storyId,
  feedback,
  question,
  summary,
  draft,
  composerOpen,
  pinning,
  onDraftChange,
  onSave,
  onCloseComposer,
  onDiscard,
  onSelectVariant,
  onSelectComment,
  onClose,
  saving,
  error,
}: {
  board: Board | null;
  storyId: string | null;
  feedback: FeedbackView | null;
  question: string | null;
  summary: string | null;
  draft: CommentDraft | null;
  composerOpen: boolean;
  pinning: boolean;
  onDraftChange: (body: string) => void;
  onSave: () => void;
  onCloseComposer: () => void;
  onDiscard: () => void;
  onSelectVariant: (storyId: string) => void;
  onSelectComment: (c: FeedbackComment) => void;
  onClose?: () => void;
  saving: boolean;
  error: string | null;
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (composerOpen) setTimeout(() => inputRef.current?.focus(), 0);
  }, [composerOpen]);

  const comments = (feedback?.comments ?? []).filter((c) => !board || c.boardKey === board.key);

  return (
    <Box sx={{ flex: '1 1 auto', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <Box sx={{ p: 2, pr: onClose ? 5 : 2, borderBottom: `1px solid ${tokens.divider}`, position: 'relative' }}>
        {onClose && (
          <IconButton
            size="small"
            aria-label="Close"
            onClick={onClose}
            sx={{ position: 'absolute', top: 10, right: 10 }}
          >
            <CloseIcon sx={{ fontSize: 16 }} />
          </IconButton>
        )}
        {question && <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.5 }}>{question}</Typography>}
        {summary && <Typography sx={{ fontSize: 12, color: tokens.textSecondary }}>{summary}</Typography>}
        {!question && !summary && (
          <Typography sx={{ fontSize: 12, color: tokens.textMuted }}>
            {board ? board.title : 'No board selected'}
          </Typography>
        )}
      </Box>
      {board && (
        <Box sx={{ px: 1.5, py: 1, borderBottom: `1px solid ${tokens.divider}` }}>
          {board.stories.map((s) => (
            <Typography
              key={s.id}
              noWrap
              onClick={() => onSelectVariant(s.id)}
              sx={{
                fontSize: 12,
                py: 0.25,
                cursor: 'pointer',
                fontWeight: s.id === storyId ? 700 : 400,
                color: s.id === storyId ? tokens.text : tokens.textSecondary,
                '&:hover': { color: tokens.text },
              }}
            >
              {s.name}
            </Typography>
          ))}
        </Box>
      )}
      {(composerOpen || draft) && draft && (
        <Box sx={{ p: 1.5, borderBottom: `1px solid ${tokens.divider}`, bgcolor: tokens.raised }}>
          <Typography sx={{ fontSize: 11, color: tokens.textMuted, mb: 0.5 }}>
            {draft.context.variantName ?? draft.context.storyId} · {contextSummary(draft.context)}
            {draft.context.buildId ? ` · ${draft.context.buildId}` : ''}
          </Typography>
          {pinning && (
            <Typography sx={{ fontSize: 12, color: tokens.warn, mb: 0.5 }}>
              Click an element in the story to pin (Esc cancels)…
            </Typography>
          )}
          {draft.target && (
            <Typography
              noWrap
              sx={{ fontSize: 11, color: tokens.primary, mb: 0.5, fontFamily: tokens.mono }}
              title={draft.target.selector}
            >
              📌 {draft.target.component ?? draft.target.selector}
            </Typography>
          )}
          <TextField
            inputRef={inputRef}
            multiline
            minRows={3}
            maxRows={10}
            fullWidth
            placeholder="Comment… (⌘/Ctrl+Enter to save, Esc to close)"
            value={draft.body}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                onSave();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onCloseComposer();
              }
            }}
            slotProps={{ htmlInput: { style: { fontSize: 13 } } }}
          />
          {error && <Typography sx={{ fontSize: 11, color: tokens.down, mt: 0.5 }}>{error}</Typography>}
          <Box sx={{ display: 'flex', gap: 1, mt: 1, justifyContent: 'flex-end' }}>
            <Button size="small" onClick={onDiscard}>
              Discard
            </Button>
            <Button size="small" variant="contained" disabled={saving || !draft.body.trim()} onClick={onSave}>
              Save
            </Button>
          </Box>
        </Box>
      )}
      <Box sx={{ flex: '1 1 auto', overflowY: 'auto', p: 1, minHeight: 0 }}>
        {comments.length === 0 && (
          <Typography sx={{ fontSize: 12, color: tokens.textMuted, p: 0.5 }}>
            No comments yet. Use the comment button on a frame, or pin one in full screen.
          </Typography>
        )}
        {comments.map((c) => {
          const variant = board?.stories.find((s) => s.id === c.storyId)?.name ?? c.storyId;
          return (
            <Box
              key={c.id}
              onClick={() => onSelectComment(c)}
              sx={{
                p: 1,
                mb: 0.75,
                borderRadius: 1,
                cursor: 'pointer',
                bgcolor: c.storyId === storyId ? tokens.hover : 'transparent',
                border: `1px solid ${tokens.divider}`,
                opacity: c.status === 'resolved' ? 0.55 : 1,
              }}
            >
              <Typography sx={{ fontSize: 11, color: tokens.textMuted }}>
                {variant} · {contextSummary(c.context)}
              </Typography>
              {c.target && (
                <Tooltip title={c.target.selector}>
                  <Typography noWrap sx={{ fontSize: 11, color: tokens.primary, fontFamily: tokens.mono }}>
                    📌 {c.target.component ?? c.target.selector}
                  </Typography>
                </Tooltip>
              )}
              <Typography sx={{ fontSize: 13, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{c.body}</Typography>
              {c.status === 'resolved' && (
                <Typography sx={{ fontSize: 11, color: tokens.up }}>
                  ✓ {c.statusActor}: {c.statusNote}
                </Typography>
              )}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
