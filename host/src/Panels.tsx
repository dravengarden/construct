import ThumbDownIcon from '@mui/icons-material/ThumbDown';
import ThumbUpIcon from '@mui/icons-material/ThumbUp';
import { Box, Button, Chip, IconButton, TextField, Tooltip, Typography } from '@mui/material';
import { useEffect, useRef } from 'react';
import type {
  Board,
  CommentContext,
  CommentTarget,
  FeedbackComment,
  FeedbackView,
  VerdictValue,
} from '../../shared/types';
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
          px: 1.5,
          py: 0.5,
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          bgcolor: b.key === boardKey ? tokens.selected : 'transparent',
          '&:hover': { bgcolor: b.key === boardKey ? tokens.selected : tokens.hover },
        }}
      >
        <Typography noWrap sx={{ fontSize: 12, flex: 1 }}>
          {b.title.replace(/^Drafts\//, '')}
        </Typography>
        <Typography sx={{ fontSize: 10, color: tokens.textMuted }}>{b.stories.length}</Typography>
        {open > 0 && <Chip size="small" label={open} sx={{ height: 16, fontSize: 10 }} color="warning" />}
      </Box>
    );
  };
  return (
    <Box sx={{ width: 240, flex: 'none', borderRight: `1px solid ${tokens.divider}`, overflowY: 'auto', py: 1 }}>
      <Typography sx={{ px: 1.5, fontSize: 10, color: tokens.textMuted, textTransform: 'uppercase' }}>
        Drafts
      </Typography>
      {drafts.length ? (
        drafts.map(row)
      ) : (
        <Typography sx={{ px: 1.5, fontSize: 11, color: tokens.textMuted }}>None</Typography>
      )}
      <Typography sx={{ px: 1.5, pt: 1.5, fontSize: 10, color: tokens.textMuted, textTransform: 'uppercase' }}>
        All files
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
  onVerdict,
  onSelectComment,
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
  onVerdict: (storyId: string, value: VerdictValue) => void;
  onSelectComment: (c: FeedbackComment) => void;
  saving: boolean;
  error: string | null;
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (composerOpen) setTimeout(() => inputRef.current?.focus(), 0);
  }, [composerOpen]);

  const comments = (feedback?.comments ?? []).filter((c) => !board || c.boardKey === board.key);
  const verdictOf = (id: string) =>
    feedback?.verdicts.find((v) => v.boardKey === board?.key && v.storyId === id)?.value;

  return (
    <Box
      sx={{
        width: 320,
        flex: 'none',
        borderLeft: `1px solid ${tokens.divider}`,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
      }}
    >
      <Box sx={{ p: 1.5, borderBottom: `1px solid ${tokens.divider}` }}>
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
          {board.stories.map((s) => {
            const v = verdictOf(s.id);
            return (
              <Box key={s.id} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <Typography
                  noWrap
                  sx={{
                    fontSize: 12,
                    flex: 1,
                    fontWeight: s.id === storyId ? 700 : 400,
                    color: s.id === storyId ? tokens.text : tokens.textSecondary,
                  }}
                >
                  {s.name}
                </Typography>
                <IconButton size="small" aria-label="Verdict up" onClick={() => onVerdict(s.id, 'up')}>
                  <ThumbUpIcon sx={{ fontSize: 14, color: v === 'up' ? tokens.up : tokens.textMuted }} />
                </IconButton>
                <IconButton size="small" aria-label="Verdict down" onClick={() => onVerdict(s.id, 'down')}>
                  <ThumbDownIcon sx={{ fontSize: 14, color: v === 'down' ? tokens.down : tokens.textMuted }} />
                </IconButton>
              </Box>
            );
          })}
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
      <Box sx={{ flex: 1, overflowY: 'auto', p: 1 }}>
        {comments.length === 0 && (
          <Typography sx={{ fontSize: 12, color: tokens.textMuted, p: 0.5 }}>
            No open comments. c to comment, C to pin.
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
