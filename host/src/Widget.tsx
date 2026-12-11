import { Box, Button, MenuItem, Select, Switch, TextField, Typography } from '@mui/material';
import type { ArgTypeLite, Json, RuntimeSchema } from '../../shared/protocol';
import { tokens } from './tokens';

type Scalar = string | number | boolean | null;

export interface WidgetItem {
  id: string;
  section: 'Runtime' | 'Actions' | 'Args';
  kind: 'setting' | 'arg' | 'action';
  key: string;
  label: string;
  control: 'select' | 'boolean' | 'number' | 'text' | 'color' | 'button' | 'json';
  options?: Scalar[];
  min?: number;
  max?: number;
  step?: number;
  value?: Json;
  disabled?: boolean;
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
        control = t.control;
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
  return out;
}

function Control({
  item,
  disabled,
  onSet,
  onAction,
}: {
  item: WidgetItem;
  disabled: boolean;
  onSet: (v: Json) => void;
  onAction: () => void;
}) {
  if (item.control === 'button') {
    return (
      <Button size="small" variant="outlined" onClick={onAction} disabled={disabled} sx={{ fontSize: 11, py: 0.25 }}>
        {item.label}
      </Button>
    );
  }
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 0.5, py: 0.25 }}>
      <Typography noWrap title={item.label} sx={{ fontSize: 12, flex: '0 0 110px', color: tokens.textSecondary }}>
        {item.label}
      </Typography>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {item.control === 'boolean' && (
          <Switch
            disabled={disabled}
            inputProps={{ 'aria-label': item.label }}
            size="small"
            checked={item.value === true}
            onChange={(_, v) => onSet(v)}
          />
        )}
        {item.control === 'select' && (
          <Select
            size="small"
            disabled={disabled}
            fullWidth
            value={item.options?.indexOf(item.value as Scalar) ?? -1}
            inputProps={{ 'aria-label': item.label }}
            onChange={(e) => {
              const option = item.options?.[Number(e.target.value)];
              if (option !== undefined) onSet(option);
            }}
            sx={{ fontSize: 12, '& .MuiSelect-select': { py: 0.5 } }}
          >
            {(item.options ?? []).map((o) => (
              <MenuItem key={JSON.stringify(o)} value={item.options!.indexOf(o)} sx={{ fontSize: 12 }}>
                {String(o)}
              </MenuItem>
            ))}
          </Select>
        )}
        {item.control === 'number' && (
          <TextField
            size="small"
            type="number"
            disabled={disabled}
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
        {item.control === 'color' && (
          <Box
            component="input"
            type="color"
            aria-label={`${item.label} color picker`}
            disabled={disabled}
            value={typeof item.value === 'string' && /^#[0-9a-f]{6}$/i.test(item.value) ? item.value : '#000000'}
            onChange={(event) => onSet(event.target.value)}
            sx={{ verticalAlign: 'middle' }}
          />
        )}
        {(item.control === 'text' || item.control === 'color' || item.control === 'json') && (
          <TextField
            size="small"
            disabled={disabled}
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

export function LegacyEditor({
  items,
  enabled,
  actionsPending,
  onSet,
  onAction,
}: {
  items: WidgetItem[];
  enabled: boolean;
  actionsPending: boolean;
  onSet: (item: WidgetItem, value: Json) => void;
  onAction: (item: WidgetItem) => void;
}) {
  return (
    <Box>
      {(['Runtime', 'Actions', 'Args'] as const).map((section) => {
        const entries = items.filter((item) => item.section === section);
        if (!entries.length) return null;
        return (
          <Box key={section} sx={{ mb: 1 }}>
            <Typography variant="overline">{section}</Typography>
            <Box sx={{ display: section === 'Actions' ? 'flex' : 'block', flexWrap: 'wrap', gap: 0.5 }}>
              {entries.map((item) => (
                <Control
                  key={item.id}
                  item={item}
                  disabled={!enabled || item.disabled || (item.kind === 'action' && actionsPending)}
                  onSet={(value) => onSet(item, value)}
                  onAction={() => onAction(item)}
                />
              ))}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
