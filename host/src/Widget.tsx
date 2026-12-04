import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import { Box, Button, IconButton, MenuItem, Select, Slider, Switch, TextField, Typography } from '@mui/material';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { ArgTypeLite, Json, RuntimeSchema } from '../../shared/protocol';
import { tokens } from './tokens';

type Scalar = string | number | boolean;

export interface WidgetItem {
  id: string;
  section: 'Runtime' | 'Actions' | 'Args' | 'Story';
  kind: 'setting' | 'arg' | 'action' | 'reload';
  key: string;
  label: string;
  control: 'select' | 'boolean' | 'number' | 'text' | 'button' | 'json';
  options?: Scalar[];
  min?: number;
  max?: number;
  step?: number;
  value?: Json;
}

export function widgetItems(
  runtime: RuntimeSchema | null,
  settings: Record<string, Json>,
  argTypes: Record<string, ArgTypeLite>,
  args: Record<string, Json>,
): WidgetItem[] {
  const out: WidgetItem[] = [];
  for (const s of runtime?.settings ?? []) {
    out.push({
      id: `setting:${s.key}`,
      section: 'Runtime',
      kind: 'setting',
      key: s.key,
      label: s.label,
      control: s.type,
      options: s.options,
      min: s.min,
      max: s.max,
      step: s.step,
      value: settings[s.key],
    });
  }
  for (const a of runtime?.actions ?? []) {
    out.push({
      id: `action:${a.key}`,
      section: 'Actions',
      kind: 'action',
      key: a.key,
      label: a.label,
      control: 'button',
    });
  }
  for (const [key, t] of Object.entries(argTypes)) {
    if (!(key in args) && !t.options) continue;
    let control: WidgetItem['control'];
    switch (t.control) {
      case 'select':
      case 'radio':
        control = 'select';
        break;
      case 'boolean':
        control = 'boolean';
        break;
      case 'number':
      case 'range':
        control = 'number';
        break;
      case 'text':
      case 'color':
        control = 'text';
        break;
      default:
        control = t.options ? 'select' : 'json';
    }
    out.push({
      id: `arg:${key}`,
      section: 'Args',
      kind: 'arg',
      key,
      label: t.name || key,
      control,
      options: t.options,
      min: t.min,
      max: t.max,
      step: t.step,
      value: args[key],
    });
  }
  out.push({ id: 'reload', section: 'Story', kind: 'reload', key: 'reload', label: 'Reload story', control: 'button' });
  return out;
}

/** h/l stepping for keyboard focus mode. Returns undefined when not steppable. */
export function stepValue(item: WidgetItem, dir: 1 | -1): Json | undefined {
  if (item.control === 'boolean') return !(item.value === true);
  if (item.control === 'select' && item.options?.length) {
    const i = item.options.indexOf(item.value as Scalar);
    const n = item.options.length;
    return item.options[(((i < 0 ? 0 : i + dir) % n) + n) % n] as Json;
  }
  if (item.control === 'number') {
    const step = item.step ?? 1;
    let v = (typeof item.value === 'number' ? item.value : 0) + dir * step;
    if (item.min !== undefined) v = Math.max(item.min, v);
    if (item.max !== undefined) v = Math.min(item.max, v);
    return v;
  }
  return undefined;
}

export interface WidgetHandle {
  focus(): void;
}

interface Props {
  items: WidgetItem[];
  visible: boolean;
  onSet: (item: WidgetItem, value: Json) => void;
  onAction: (item: WidgetItem) => void;
  onExitFocus: () => void;
  storyReady: boolean;
  /** Close like a dropdown: a press anywhere else (or into the story frame). */
  onDismiss?: () => void;
}

const SNAP = 24;
const POS_KEY = 'sbr-widget';

function loadPos(): { x: number; y: number; opacity: number; collapsed: boolean } {
  try {
    const j = JSON.parse(localStorage.getItem(POS_KEY) ?? '') as {
      x: number;
      y: number;
      opacity: number;
      collapsed: boolean;
    };
    if (typeof j.x === 'number') return j;
  } catch {
    /* default */
  }
  return { x: 24, y: 80, opacity: 0.95, collapsed: false };
}

export const Widget = forwardRef<WidgetHandle, Props>(function Widget(
  { items, visible, onSet, onAction, onExitFocus, storyReady, onDismiss },
  ref,
) {
  const [pos, setPos] = useState(loadPos);
  const [sel, setSel] = useState(0);
  const [focusMode, setFocusMode] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  useEffect(() => {
    localStorage.setItem(POS_KEY, JSON.stringify(pos));
  }, [pos]);

  useImperativeHandle(ref, () => ({
    focus() {
      setFocusMode(true);
      setPos((p) => ({ ...p, collapsed: false }));
      setTimeout(() => boxRef.current?.focus(), 0);
    },
  }));

  useEffect(() => {
    if (sel >= items.length) setSel(Math.max(0, items.length - 1));
  }, [items.length, sel]);

  const sections = useMemo(() => {
    const m = new Map<string, Array<{ item: WidgetItem; index: number }>>();
    items.forEach((item, index) => {
      const list = m.get(item.section) ?? [];
      list.push({ item, index });
      m.set(item.section, list);
    });
    return [...m.entries()];
  }, [items]);

  // Outside press closes the panel. Its own select menus render in portals
  // (MUI popovers) and the Controls toggles re-toggle it, so both are ignored.
  // A press inside the story frame shows up as the Host losing focus to it.
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useEffect(() => {
    if (!visible) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || boxRef.current?.contains(t)) return;
      if (t.closest('.MuiPopover-root, .MuiMenu-root, .MuiModal-root, [aria-label="Controls"]')) return;
      dismissRef.current?.();
    };
    const onBlur = () => {
      setTimeout(() => {
        if (document.activeElement?.tagName === 'IFRAME') dismissRef.current?.();
      }, 0);
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [visible]);

  if (!visible) return null;

  const onPointerDown = (e: React.PointerEvent) => {
    const rect = boxRef.current?.getBoundingClientRect();
    if (!rect) return;
    drag.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    (e.target as Element).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    setPos((p) => ({ ...p, x: e.clientX - drag.current!.dx, y: e.clientY - drag.current!.dy }));
  };
  const onPointerUp = () => {
    drag.current = null;
    const rect = boxRef.current?.getBoundingClientRect();
    if (!rect) return;
    const W = window.innerWidth;
    const H = window.innerHeight;
    setPos((p) => {
      let { x, y } = p;
      if (x < SNAP) x = 8;
      if (W - (x + rect.width) < SNAP) x = W - rect.width - 8;
      if (y < SNAP) y = 8;
      if (H - (y + rect.height) < SNAP) y = H - rect.height - 8;
      x = Math.min(Math.max(0, x), W - 80);
      y = Math.min(Math.max(0, y), H - 40);
      return { ...p, x, y };
    });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!focusMode) return;
    const item = items[sel];
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' && e.key !== 'Escape' && e.key !== 'Enter') return;
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      setFocusMode(false);
      onExitFocus();
    } else if (e.key === 'j' || e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'k' || e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((i) => Math.max(0, i - 1));
    } else if ((e.key === 'h' || e.key === 'l' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') && item) {
      e.preventDefault();
      const v = stepValue(item, e.key === 'h' || e.key === 'ArrowLeft' ? -1 : 1);
      if (v !== undefined) onSet(item, v);
    } else if ((e.key === 'Enter' || e.key === ' ') && item) {
      e.preventDefault();
      if (item.control === 'button') onAction(item);
      else if (item.control === 'boolean') onSet(item, !(item.value === true));
    }
  };

  return (
    <Box
      ref={boxRef}
      tabIndex={-1}
      onKeyDown={onKey}
      onBlur={(e) => {
        if (!boxRef.current?.contains(e.relatedTarget as Node)) setFocusMode(false);
      }}
      sx={{
        position: 'fixed',
        left: pos.x,
        top: pos.y,
        width: 300,
        maxHeight: '70vh',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: tokens.raised,
        border: `1px solid ${focusMode ? tokens.primary : tokens.divider}`,
        borderRadius: `${tokens.radius}px`,
        boxShadow: '0 12px 40px rgba(0,0,0,0.5)',
        opacity: pos.opacity,
        zIndex: 1200,
        outline: 'none',
        '&:hover': { opacity: Math.max(pos.opacity, 0.9) },
      }}
    >
      <Box
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        sx={{ display: 'flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.5, cursor: 'move', userSelect: 'none' }}
      >
        <DragIndicatorIcon sx={{ fontSize: 16, color: tokens.textMuted }} />
        <Typography sx={{ fontSize: 12, fontWeight: 600, flex: 1 }}>
          Controls {focusMode && <span style={{ color: tokens.primary }}>· j/k h/l</span>}
        </Typography>
        <Slider
          size="small"
          min={0.3}
          max={1}
          step={0.05}
          value={pos.opacity}
          onChange={(_, v) => setPos((p) => ({ ...p, opacity: v as number }))}
          onPointerDown={(e) => e.stopPropagation()}
          sx={{ width: 60, mx: 1 }}
          aria-label="Widget opacity"
        />
        <IconButton
          size="small"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setPos((p) => ({ ...p, collapsed: !p.collapsed }))}
          aria-label={pos.collapsed ? 'Expand controls' : 'Collapse controls'}
        >
          {pos.collapsed ? <OpenInFullIcon sx={{ fontSize: 14 }} /> : <CloseFullscreenIcon sx={{ fontSize: 14 }} />}
        </IconButton>
      </Box>
      {!pos.collapsed && (
        <Box sx={{ overflowY: 'auto', px: 1, pb: 1 }}>
          {!storyReady && (
            <Typography sx={{ fontSize: 11, color: tokens.textMuted, px: 0.5, pb: 0.5 }}>
              Waiting for the story bridge… values show once the story reports them.
            </Typography>
          )}
          {sections.map(([section, entries]) => (
            <Box key={section} sx={{ mb: 1 }}>
              <Typography sx={{ fontSize: 10, color: tokens.textMuted, textTransform: 'uppercase', px: 0.5, py: 0.25 }}>
                {section}
              </Typography>
              <Box sx={{ display: section === 'Actions' ? 'flex' : 'block', flexWrap: 'wrap', gap: 0.5 }}>
                {entries.map(({ item, index }) => (
                  <Control
                    key={item.id}
                    item={item}
                    selected={focusMode && index === sel}
                    onSelect={() => setSel(index)}
                    onSet={(v) => onSet(item, v)}
                    onAction={() => onAction(item)}
                  />
                ))}
              </Box>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
});

function Control({
  item,
  selected,
  onSelect,
  onSet,
  onAction,
}: {
  item: WidgetItem;
  selected: boolean;
  onSelect: () => void;
  onSet: (v: Json) => void;
  onAction: () => void;
}) {
  const ring = selected ? { outline: `2px solid ${tokens.primary}`, outlineOffset: 1, borderRadius: 1 } : {};
  if (item.control === 'button') {
    return (
      <Button
        size="small"
        variant="outlined"
        onClick={onAction}
        onFocus={onSelect}
        sx={{ fontSize: 11, py: 0.25, ...ring }}
      >
        {item.label}
      </Button>
    );
  }
  return (
    <Box onClick={onSelect} sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 0.5, py: 0.25, ...ring }}>
      <Typography noWrap title={item.label} sx={{ fontSize: 12, flex: '0 0 110px', color: tokens.textSecondary }}>
        {item.label}
      </Typography>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {item.control === 'boolean' && (
          <Switch size="small" checked={item.value === true} onChange={(_, v) => onSet(v)} />
        )}
        {item.control === 'select' && (
          <Select
            size="small"
            fullWidth
            value={item.value === undefined || item.value === null ? '' : String(item.value)}
            onChange={(e) => {
              const raw = e.target.value;
              onSet((item.options?.find((o) => String(o) === raw) ?? raw) as Json);
            }}
            sx={{ fontSize: 12, '& .MuiSelect-select': { py: 0.5 } }}
          >
            {(item.options ?? []).map((o) => (
              <MenuItem key={String(o)} value={String(o)} sx={{ fontSize: 12 }}>
                {String(o)}
              </MenuItem>
            ))}
          </Select>
        )}
        {item.control === 'number' && (
          <TextField
            size="small"
            type="number"
            fullWidth
            value={typeof item.value === 'number' ? item.value : ''}
            slotProps={{
              htmlInput: { min: item.min, max: item.max, step: item.step ?? 1, style: { fontSize: 12, padding: 4 } },
            }}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) onSet(n);
            }}
          />
        )}
        {(item.control === 'text' || item.control === 'json') && (
          <TextField
            size="small"
            fullWidth
            defaultValue={item.control === 'json' ? JSON.stringify(item.value ?? null) : String(item.value ?? '')}
            key={JSON.stringify(item.value ?? null)}
            slotProps={{ htmlInput: { style: { fontSize: 12, padding: 4 } } }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              const raw = (e.target as HTMLInputElement).value;
              if (item.control === 'json') {
                try {
                  onSet(JSON.parse(raw) as Json);
                } catch {
                  /* keep */
                }
              } else onSet(raw);
            }}
          />
        )}
      </Box>
    </Box>
  );
}
