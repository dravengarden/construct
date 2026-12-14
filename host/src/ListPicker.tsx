import { Box, Chip, InputBase, Popover, type PopoverProps, Typography } from '@mui/material';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { CanvasSummary } from '../../shared/canvasNavigation';
import { tokens } from './tokens';

export interface PickerItem {
  id: string;
  label: string;
  detail?: string;
  group?: string;
  badge?: ReactNode;
}

export function canvasPickerItem(c: CanvasSummary): PickerItem {
  return {
    id: c.id,
    label: c.title,
    detail: `${c.status} · ${c.memberCount} frames · ${c.path}`,
    group: 'Canvases',
    badge: c.status === 'offline' ? <Chip size="small" label="Offline" sx={{ height: 20 }} /> : undefined,
  };
}

/**
 * Where a dropdown opens: under its trigger (above it when the trigger sits in
 * the lower half, e.g. the page dock), aligned to the trigger's nearer side;
 * without a trigger, centred under the top bar. Clicking anywhere else,
 * including inside the story frame, closes it.
 */
export function dropdownPlacement(anchor: HTMLElement | null): Partial<PopoverProps> {
  if (!anchor?.isConnected) {
    return {
      anchorReference: 'anchorPosition',
      anchorPosition: { top: 72, left: window.innerWidth / 2 },
      transformOrigin: { vertical: 'top', horizontal: 'center' },
    };
  }
  const r = anchor.getBoundingClientRect();
  const up = r.top > window.innerHeight / 2;
  const side = r.left + r.width / 2 > window.innerWidth / 2 ? 'right' : 'left';
  return {
    anchorEl: anchor,
    anchorOrigin: { vertical: up ? 'top' : 'bottom', horizontal: side },
    transformOrigin: { vertical: up ? 'bottom' : 'top', horizontal: side },
    slotProps: { paper: { sx: { mt: up ? -1 : 1 } } },
  };
}

/** Shared dropdown surface (pickers and small settings popovers). */
export const dropdownPaperSx = {
  bgcolor: tokens.paper,
  backgroundImage: 'none',
  border: `1px solid ${tokens.glassBorder}`,
  borderRadius: '14px',
  boxShadow: tokens.shadow,
  overflow: 'hidden',
} as const;

/**
 * Keyboard-first dropdown list: j/k or arrows move, l/Enter choose, Esc
 * closes, `/` focuses the filter.
 */
export function ListPicker({
  open,
  title,
  items,
  selectedId,
  onChoose,
  onClose,
  footer,
  anchor = null,
}: {
  /** Trigger element the dropdown hangs from. */
  anchor?: HTMLElement | null;
  open: boolean;
  title: string;
  items: PickerItem[];
  selectedId?: string | null;
  onChoose: (id: string) => void;
  onClose: () => void;
  footer?: ReactNode;
}) {
  const [filter, setFilter] = useState('');
  const [filtering, setFiltering] = useState(false);
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const visible = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return f ? items.filter((i) => `${i.label} ${i.detail ?? ''} ${i.group ?? ''}`.toLowerCase().includes(f)) : items;
  }, [items, filter]);

  // Initialize only when the picker opens; later item refreshes (e.g. a
  // publication refetch) must not reset the filter or selection mid-typing.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  useEffect(() => {
    if (!open) return;
    setFilter('');
    setFiltering(false);
    const at = itemsRef.current.findIndex((i) => i.id === selectedRef.current);
    setIndex(Math.max(0, at));
    // Focus the list now and once more shortly after, in case the embedded
    // app pulled focus back while the dialog mounted.
    const focusList = () => {
      const list = listRef.current;
      if (list && !list.closest('.MuiPopover-paper')?.contains(document.activeElement)) list.focus();
    };
    const t1 = setTimeout(focusList, 0);
    const t2 = setTimeout(focusList, 150);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [open]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const onKey = (e: React.KeyboardEvent) => {
    const move = (d: number) => {
      e.preventDefault();
      setIndex((i) => Math.min(Math.max(0, i + d), Math.max(0, visible.length - 1)));
    };
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (filtering) {
        setFiltering(false);
        listRef.current?.focus();
      } else onClose();
      return;
    }
    if (e.key === 'Enter' || (!filtering && e.key === 'l')) {
      e.preventDefault();
      const it = visible[index];
      if (it) onChoose(it.id);
      return;
    }
    if (e.key === 'ArrowDown' || (!filtering && e.key === 'j')) return move(1);
    if (e.key === 'ArrowUp' || (!filtering && e.key === 'k')) return move(-1);
    if (!filtering && e.key === '/') {
      e.preventDefault();
      setFiltering(true);
      inputRef.current?.focus();
    }
  };

  let lastGroup: string | undefined;
  return (
    <Popover
      open={open}
      onClose={onClose}
      disableRestoreFocus
      onKeyDown={onKey}
      {...dropdownPlacement(anchor)}
      slotProps={{
        paper: {
          sx: {
            ...dropdownPaperSx,
            width: 'min(400px, calc(100vw - 24px))',
            ...(dropdownPlacement(anchor).slotProps as { paper?: { sx?: object } } | undefined)?.paper?.sx,
          },
        },
      }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', maxHeight: 'min(70vh, 560px)' }}>
        <Box sx={{ px: 2, pt: 1.5, pb: 1, borderBottom: `1px solid ${tokens.divider}` }}>
          <Typography variant="subtitle2" sx={{ color: tokens.textSecondary }}>
            {title}
          </Typography>
          <InputBase
            inputRef={inputRef}
            value={filter}
            placeholder="/ to filter"
            onFocus={() => setFiltering(true)}
            onBlur={() => setFiltering(false)}
            onChange={(e) => {
              setFilter(e.target.value);
              setIndex(0);
            }}
            sx={{ width: '100%', fontSize: 14 }}
          />
        </Box>
        <Box ref={listRef} tabIndex={0} sx={{ overflowY: 'auto', outline: 'none', py: 0.5 }}>
          {visible.length === 0 && <Typography sx={{ p: 2, color: tokens.textMuted }}>Nothing matches.</Typography>}
          {visible.map((it, i) => {
            const header = it.group && it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return (
              <Box key={it.id}>
                {header && (
                  <Typography sx={{ px: 2, pt: 1, fontSize: 11, color: tokens.textMuted, textTransform: 'uppercase' }}>
                    {header}
                  </Typography>
                )}
                <Box
                  data-idx={i}
                  onClick={() => onChoose(it.id)}
                  onMouseMove={() => i !== index && setIndex(i)}
                  sx={{
                    px: 2,
                    py: 0.75,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                    bgcolor: i === index ? tokens.selected : 'transparent',
                    borderLeft: `2px solid ${it.id === selectedId ? tokens.primary : 'transparent'}`,
                  }}
                >
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography noWrap sx={{ fontSize: 13 }}>
                      {it.label}
                    </Typography>
                    {it.detail && (
                      <Typography noWrap sx={{ fontSize: 11, color: tokens.textMuted }}>
                        {it.detail}
                      </Typography>
                    )}
                  </Box>
                  {it.badge}
                </Box>
              </Box>
            );
          })}
        </Box>
        {footer && <Box sx={{ px: 2, py: 1, borderTop: `1px solid ${tokens.divider}` }}>{footer}</Box>}
      </Box>
    </Popover>
  );
}
