import { type ComponentRegistry, type ComponentRenderProps, JSONUIProvider, Renderer } from '@json-render/react';
import Bolt from '@mui/icons-material/Bolt';
import ExpandMore from '@mui/icons-material/ExpandMore';
import MoreHoriz from '@mui/icons-material/MoreHoriz';
import Pause from '@mui/icons-material/Pause';
import PlayArrow from '@mui/icons-material/PlayArrow';
import Power from '@mui/icons-material/Power';
import PowerOff from '@mui/icons-material/PowerOff';
import Refresh from '@mui/icons-material/Refresh';
import Send from '@mui/icons-material/Send';
import SkipNext from '@mui/icons-material/SkipNext';
import Stop from '@mui/icons-material/Stop';
import { Box, Button, Divider, MenuItem, Popover, Switch, Tooltip, Typography } from '@mui/material';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { type Bar, type BarItem, barSpec } from '../../shared/storyBar';
import { Pill } from './Chrome';
import { DockButton } from './Dock';
import { dropdownPaperSx, dropdownPlacement } from './ListPicker';
import { barLayout, type StoryBarViewModel, visible } from './storyBarModel';
import { glassSx, tokens } from './tokens';

const icons = {
  play: PlayArrow,
  pause: Pause,
  step: SkipNext,
  refresh: Refresh,
  send: Send,
  stop: Stop,
  bolt: Bolt,
  plug: Power,
  unplug: PowerOff,
};
type Surface = 'inline' | 'panel';
const SurfaceContext = createContext<{
  model: StoryBarViewModel;
  items: ReadonlyMap<string, BarItem>;
  surface: Surface;
  confirm: string | null;
  requestConfirmation: (id: string | null) => void;
  setPopupOpen: (id: string, open: boolean) => void;
} | null>(null);

export function StoryDropdown({
  anchor,
  onClose,
  phone,
  children,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
  phone?: boolean;
  children: ReactNode;
}) {
  const [height, setHeight] = useState(() =>
    typeof window === 'undefined' ? 0 : (window.visualViewport?.height ?? window.innerHeight),
  );
  useEffect(() => {
    if (!phone || !anchor) return;
    const update = () => setHeight(window.visualViewport?.height ?? window.innerHeight);
    update();
    window.visualViewport?.addEventListener('resize', update);
    window.addEventListener('resize', update);
    return () => {
      window.visualViewport?.removeEventListener('resize', update);
      window.removeEventListener('resize', update);
    };
  }, [anchor, phone]);
  useEffect(() => {
    if (!anchor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [anchor, onClose]);
  const placement = anchor ? dropdownPlacement(anchor) : {};
  const sx = (placement.slotProps as { paper?: { sx?: object } } | undefined)?.paper?.sx;
  return (
    <Popover
      {...placement}
      open={!!anchor}
      onClose={onClose}
      marginThreshold={phone ? 0 : 16}
      slotProps={{
        paper: {
          'aria-label': 'Story',
          role: 'dialog',
          sx: {
            ...dropdownPaperSx,
            ...sx,
            p: 1.5,
            width: 340,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            ...(phone
              ? {
                  left: 'var(--sal) !important',
                  width: 'calc(100% - var(--sal) - var(--sar))',
                  maxWidth: 'none',
                  maxHeight: `calc(${height}px - var(--sat) - var(--sab))`,
                  boxSizing: 'border-box',
                }
              : {}),
          },
        },
      }}
    >
      {anchor && children}
    </Popover>
  );
}

function CatalogItem({ element, children, bindings, emit }: ComponentRenderProps) {
  const { model, items, surface, confirm, requestConfirmation, setPopupOpen } = useContext(SurfaceContext)!;
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const itemId = String(element.props.id);
  const item = items.get(itemId);
  useEffect(() => {
    setPopupOpen(itemId, Boolean(anchor));
    return () => setPopupOpen(itemId, false);
  }, [anchor, itemId, setPopupOpen]);
  if (!item) return null;
  const panel = surface === 'panel';
  if (item.type === 'Bar') return <>{children}</>;
  if (item.type === 'Divider') return panel ? <Divider sx={{ my: 1 }} /> : <Divider orientation="vertical" flexItem />;
  const provided = model.available(item);
  const waiting = item.type === 'Action' && model.settingPending;
  const enabled = provided && !waiting;
  const wrap = (node: ReactNode) => (
    <Tooltip
      title={
        enabled
          ? ''
          : waiting
            ? 'Waiting for settings to apply'
            : model.enabled
              ? 'not provided by this build'
              : 'Waiting for the story bridge'
      }
    >
      <Box component="span" sx={{ display: panel ? 'block' : 'inline-flex' }}>
        {node}
      </Box>
    </Tooltip>
  );
  if (item.type === 'Action') {
    const Icon = item.icon ? icons[item.icon] : null;
    if (panel && confirm === item.id)
      return (
        <Box sx={{ p: 0.5 }}>
          <Typography variant="body2">{item.confirm}</Typography>
          <Button
            size="small"
            color={item.tone === 'danger' ? 'error' : 'primary'}
            disabled={!enabled}
            onClick={() => {
              emit('press');
              requestConfirmation(null);
            }}
          >
            Confirm
          </Button>
          <Button size="small" onClick={() => requestConfirmation(null)}>
            Cancel
          </Button>
        </Box>
      );
    return wrap(
      <Button
        size="small"
        color={item.tone === 'danger' ? 'error' : 'inherit'}
        disabled={!enabled}
        startIcon={Icon ? <Icon /> : undefined}
        onClick={() => (item.confirm ? requestConfirmation(item.id) : emit('press'))}
      >
        {item.label}
      </Button>,
    );
  }
  if (item.type === 'ActionMenu') {
    if (panel)
      return (
        <Box>
          <Typography variant="overline">{item.label}</Typography>
          <Box>{children}</Box>
        </Box>
      );
    return (
      <>
        <Button size="small" endIcon={<ExpandMore />} onClick={(event) => setAnchor(event.currentTarget)}>
          {item.label}
        </Button>
        <StoryDropdown anchor={anchor} onClose={() => setAnchor(null)}>
          {children}
        </StoryDropdown>
      </>
    );
  }
  const applied = model.read(item.bind);
  const options = model.options(item.bind);
  const set = (value: unknown) => {
    if (bindings?.value) model.writePath(bindings.value, value, item);
  };
  const label = (
    <Typography component="span" variant="body2" sx={{ whiteSpace: 'nowrap' }}>
      {item.label}
    </Typography>
  );
  let editor: ReactNode;
  if (item.type === 'Toggle') {
    editor = (
      <Switch
        size="small"
        disabled={!enabled}
        checked={applied === true}
        slotProps={{ input: { 'aria-label': item.label } }}
        onChange={(_, value) => set(value)}
      />
    );
  } else if (item.type === 'Stepper') {
    editor = (
      <Box sx={{ display: 'flex', alignItems: 'center' }}>
        <Button
          size="small"
          sx={{ minWidth: 30 }}
          aria-label={`Decrease ${item.label}`}
          disabled={!enabled}
          onClick={() => set(Number(applied ?? item.min) - item.step)}
        >
          −
        </Button>
        <Typography variant="body2">{typeof applied === 'number' ? applied : '—'}</Typography>
        <Button
          size="small"
          sx={{ minWidth: 30 }}
          aria-label={`Increase ${item.label}`}
          disabled={!enabled}
          onClick={() => set(Number(applied ?? item.min) + item.step)}
        >
          +
        </Button>
      </Box>
    );
  } else if (item.type === 'Segmented' && !panel && options.length >= 2 && options.length <= 4) {
    editor = (
      <Box role="group" aria-label={item.label} sx={{ display: 'flex', borderRadius: 999, bgcolor: tokens.hover }}>
        {options.map(({ value, label }) => (
          <Button
            key={JSON.stringify(value)}
            size="small"
            disabled={!enabled}
            aria-pressed={value === applied}
            color={value === applied ? 'primary' : 'inherit'}
            onClick={() => set(value)}
          >
            {label}
          </Button>
        ))}
      </Box>
    );
  } else {
    editor = (
      <>
        <Button
          size="small"
          disabled={!enabled}
          aria-label={item.label}
          endIcon={<ExpandMore />}
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          {options.find(({ value }) => value === applied)?.label ?? '—'}
        </Button>
        <StoryDropdown anchor={anchor} onClose={() => setAnchor(null)}>
          {options.map(({ value, label }) => (
            <MenuItem
              key={JSON.stringify(value)}
              selected={value === applied}
              onClick={() => {
                set(value);
                setAnchor(null);
              }}
            >
              {label}
            </MenuItem>
          ))}
        </StoryDropdown>
      </>
    );
  }
  return wrap(
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
      {label}
      {editor}
    </Box>,
  );
}

const registry: ComponentRegistry = {
  Bar: CatalogItem,
  Divider: CatalogItem,
  Select: CatalogItem,
  Segmented: CatalogItem,
  Toggle: CatalogItem,
  Stepper: CatalogItem,
  Action: CatalogItem,
  ActionMenu: CatalogItem,
};

export function StoryBar({
  bar,
  model,
  legacy,
  anchor,
  setAnchor,
  phone,
  inline,
  dock = false,
  onNaturalWidth,
  onPopupChange,
  warnings,
}: {
  bar: Bar;
  model: StoryBarViewModel;
  legacy?: ReactNode;
  anchor: HTMLElement | null;
  setAnchor: (anchor: HTMLElement | null) => void;
  phone: boolean;
  inline: boolean;
  /** Render embedded inside the floating page dock (inherits dock surface, opacity, and shadow). */
  dock?: boolean;
  /** Reports the uncompacted natural width of inline controls so an enclosing dock can size to fit. */
  onNaturalWidth?: (width: number) => void;
  /** Reports whether any inline dropdown popover (Select / ActionMenu) is currently open. */
  onPopupChange?: (open: boolean) => void;
  warnings?: string[];
}) {
  const snapshot = useSyncExternalStore(model.store.subscribe, model.store.getSnapshot, model.store.getSnapshot);
  const [confirmation, setConfirm] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const confirm = confirmation?.anchor === anchor ? (confirmation?.id ?? null) : null;
  const host = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLSpanElement>(null);
  const [layout, setLayout] = useState({ collapsed: true, ids: [] as string[] });
  const openPopups = useRef(new Set<string>());
  const onPopupChangeRef = useRef(onPopupChange);
  onPopupChangeRef.current = onPopupChange;
  const setPopupOpen = useCallback((id: string, open: boolean) => {
    const prev = openPopups.current.size > 0;
    if (open) openPopups.current.add(id);
    else openPopups.current.delete(id);
    const next = openPopups.current.size > 0;
    if (next !== prev) onPopupChangeRef.current?.(next);
  }, []);
  useEffect(() => () => onPopupChangeRef.current?.(false), []);
  const onNaturalWidthRef = useRef(onNaturalWidth);
  onNaturalWidthRef.current = onNaturalWidth;
  useLayoutEffect(() => model.configure(bar), [model, bar]);
  const items = useMemo(() => new Map(bar.map((item) => [item.id, item])), [bar]);
  // json-render captures the handler on provider mount. Resolve declarations
  // from the current render when a press arrives after asynchronous loading.
  const currentItems = useRef(items);
  const filtered = useMemo(() => {
    // The applied snapshot is the visibility dependency; pending writes never change it.
    void snapshot.applied;
    const root = bar[0]!;
    const found = new Map(
      bar.filter((item) => visible(item, (bind) => model.read(bind))).map((item) => [item.id, item]),
    );
    const children = 'children' in root ? root.children.flatMap((id) => found.get(id) ?? []) : [];
    const reachable = new Map([[root.id, root]]);
    for (const child of children) {
      reachable.set(child.id, child);
      if (child.type === 'ActionMenu')
        for (const id of child.children) {
          const action = found.get(id);
          if (action) reachable.set(id, action);
        }
    }
    return { found: reachable, children };
  }, [bar, model, snapshot.applied]);
  currentItems.current = filtered.found;
  const full = useMemo(() => {
    const spec = barSpec(bar);
    for (const element of Object.values(spec.elements))
      element.children = element.children?.filter((id) => filtered.found.has(id));
    return spec;
  }, [bar, filtered]);
  const inlineSpec = useMemo(() => {
    const elements = { ...full.elements };
    for (const item of filtered.children) {
      if (item.type !== 'ActionMenu') continue;
      const element = elements[item.id]!;
      elements[item.id] = {
        ...element,
        children: element.children?.filter((id) => {
          const child = items.get(id);
          return child?.type === 'Action' && child.tone !== 'danger' && child.pin !== 'menu';
        }),
      };
    }
    return { ...full, elements };
  }, [full, filtered, items]);
  const overflow = useMemo(() => {
    const elements = { ...full.elements };
    const root = elements[full.root]!;
    const regular: string[] = [];
    const danger: string[] = [];
    for (const item of filtered.children) {
      if (item.type === 'ActionMenu') {
        const menu = elements[item.id]!;
        const safeChildren: string[] = [];
        const dangerChildren: string[] = [];
        for (const id of menu.children ?? []) {
          const child = items.get(id);
          (child?.type === 'Action' && child.tone === 'danger' ? dangerChildren : safeChildren).push(id);
        }
        if (safeChildren.length) {
          elements[item.id] = { ...menu, children: safeChildren };
          regular.push(item.id);
        }
        if (dangerChildren.length) {
          const key = `${item.id}:danger`;
          elements[key] = { ...menu, children: dangerChildren };
          danger.push(key);
        }
      } else {
        (item.type === 'Action' && item.tone === 'danger' ? danger : regular).push(item.id);
      }
    }
    return { ...full, elements: { ...elements, [full.root]: { ...root, children: [...regular, ...danger] } } };
  }, [full, filtered, items]);

  useLayoutEffect(() => {
    if (!inline || !host.current || !measure.current) return;
    const update = () => {
      const widths = new Map(
        Array.from(measure.current!.children).map((el) => [
          (el as HTMLElement).dataset.item!,
          el.getBoundingClientRect().width + 4,
        ]),
      );
      if (onNaturalWidthRef.current) {
        let natural = 36 + 28;
        for (const item of filtered.children) {
          if (('pin' in item && item.pin === 'menu') || (item.type === 'Action' && item.tone === 'danger')) continue;
          natural += widths.get(item.id) ?? 0;
        }
        onNaturalWidthRef.current(Math.ceil(natural));
      }
      const next = barLayout(
        filtered.children,
        host.current!.clientWidth,
        widths,
        (more.current?.offsetWidth ?? 36) + (dock ? 24 : 16),
      );
      setLayout((prev) => (prev.collapsed === next.collapsed && prev.ids.join() === next.ids.join() ? prev : next));
    };
    const observer = new ResizeObserver(update);
    observer.observe(host.current);
    observer.observe(measure.current);
    update();
    return () => observer.disconnect();
  }, [filtered, inline, dock]);

  const selected = {
    ...inlineSpec,
    elements: { ...inlineSpec.elements, [full.root]: { ...full.elements[full.root]!, children: layout.ids } },
  };
  const close = () => {
    setConfirm(null);
    setAnchor(null);
  };
  const request = (id: string | null) => {
    const target = anchor ?? more.current?.firstElementChild;
    if (id && target instanceof HTMLElement) {
      if (!anchor) setAnchor(target);
      setConfirm({ id, anchor: target });
    } else setConfirm(null);
  };
  const render = (surface: Surface, children: ReactNode) => (
    <SurfaceContext.Provider value={{ model, items, surface, confirm, requestConfirmation: request, setPopupOpen }}>
      {children}
    </SurfaceContext.Provider>
  );
  const missing = model.enabled ? [...filtered.found.values()].filter((item) => !model.available(item)) : [];
  return (
    <JSONUIProvider
      registry={registry}
      store={model.store}
      handlers={{
        press: ({ id }) => {
          const item = currentItems.current.get(String(id));
          if (item) model.press(item);
        },
      }}
    >
      {inline && (
        <Box
          ref={host}
          sx={
            dock
              ? {
                  width: '100%',
                  minWidth: 0,
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }
              : {
                  flex: '1 1 0',
                  minWidth: 72,
                  display: 'flex',
                  justifyContent: layout.collapsed ? 'flex-end' : 'center',
                }
          }
        >
          <Box
            inert
            ref={measure}
            aria-hidden
            sx={{ position: 'fixed', left: -10000, display: 'flex', width: 'max-content', visibility: 'hidden' }}
          >
            {render(
              'inline',
              filtered.children
                .filter((item) => item.type !== 'ActionMenu' || inlineSpec.elements[item.id]?.children?.length)
                .map((item) => (
                  <Box component="span" key={item.id} data-item={item.id}>
                    <Renderer spec={{ ...inlineSpec, root: item.id }} registry={registry} />
                  </Box>
                )),
            )}
          </Box>
          <Box
            sx={
              dock
                ? {
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0.5,
                    px: 0.5,
                    maxWidth: '100%',
                    whiteSpace: 'nowrap',
                  }
                : {
                    ...glassSx,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0.5,
                    px: 0.5,
                    borderRadius: 999,
                    borderColor: tokens.primary,
                    whiteSpace: 'nowrap',
                  }
            }
            aria-label="Story Bar"
          >
            {dock && (
              <Box
                aria-hidden
                sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: tokens.primary, flex: 'none', mr: 0.25 }}
              />
            )}
            {!layout.collapsed && render('inline', <Renderer spec={selected} registry={registry} />)}
            <Box component="span" ref={more}>
              {dock ? (
                <DockButton
                  label={layout.collapsed ? 'Story' : 'More story controls'}
                  active={!!anchor}
                  onClick={(event) => setAnchor(event.currentTarget)}
                >
                  {layout.collapsed ? (
                    <>
                      Story <ExpandMore fontSize="small" />
                    </>
                  ) : (
                    <MoreHoriz fontSize="small" />
                  )}
                </DockButton>
              ) : (
                <Pill
                  title={layout.collapsed ? 'Story' : 'More story controls'}
                  active={!!anchor}
                  onClick={(event) => setAnchor(event.currentTarget)}
                  sx={{ px: 0.75 }}
                >
                  {layout.collapsed ? (
                    <>
                      Story <ExpandMore fontSize="small" />
                    </>
                  ) : (
                    <MoreHoriz fontSize="small" />
                  )}
                </Pill>
              )}
            </Box>
          </Box>
        </Box>
      )}
      <StoryDropdown anchor={anchor} onClose={close} phone={phone}>
        {legacy ?? render('panel', <Renderer spec={overflow} registry={registry} />)}
        {warnings?.map((warning) => (
          <Typography key={warning} component="p" variant="caption" color="text.secondary">
            {warning}
          </Typography>
        ))}
        {missing.length > 0 && (
          <Typography variant="caption" color="text.secondary">
            {missing.map((item) => ('label' in item ? item.label : item.id)).join(', ')}: not provided by this build
          </Typography>
        )}
      </StoryDropdown>
    </JSONUIProvider>
  );
}
