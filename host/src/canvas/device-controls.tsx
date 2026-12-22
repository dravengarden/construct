import { Box, Button, Divider, MenuItem, TextField, Typography } from '@mui/material';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BootEnvironment } from '../../../packages/construct-core/src/identity';
import {
  ACCESSORY_HEIGHT,
  DEVICES,
  defaultKeyboardLayout,
  deviceFor,
  KEYBOARD_LAYOUTS,
  type KeyboardLayout,
  keyboardPlan,
} from '../../../packages/device-catalogue/src';
import type { StageKeyboard } from '../DeviceStage';
import { DockButton } from '../Dock';
import { StoryDropdown } from '../StoryBar';
import type { CanvasPool, PoolSlotSnapshot } from './pool';

import type { DeviceChoice } from './view';

type KeyboardMode = 'auto' | 'pinned' | 'off';
const labels: Record<KeyboardLayout, string> = {
  'ios-en': 'iOS English',
  'ios-zh': 'iOS Chinese',
  'ipad-docked': 'iPad docked',
  'ipad-floating': 'iPad floating',
  hardware: 'Hardware keyboard',
  none: 'None',
};
const noKeyboard: StageKeyboard = { visible: false, layout: 'none', height: 0, accessory: false, applied: 0 };

export function useStageDevice({
  boot,
  choice,
  change,
  slot,
  pool,
  staged,
  touch,
  compact,
  otherPicker,
  desktopOnly = false,
}: {
  boot: BootEnvironment | null;
  choice: DeviceChoice;
  change: (patch: Partial<DeviceChoice>) => void;
  slot: PoolSlotSnapshot | undefined;
  pool: RefObject<CanvasPool | null>;
  staged: boolean;
  touch: boolean;
  compact: boolean;
  otherPicker: boolean;
  desktopOnly?: boolean;
}) {
  const [deviceAnchor, setDeviceAnchor] = useState<HTMLElement | null>(null);
  const [keyboardAnchor, setKeyboardAnchor] = useState<HTMLElement | null>(null);
  const [mode, setMode] = useState<KeyboardMode>('auto');
  const [layout, setLayout] = useState<KeyboardLayout | null>(null);
  const [heightOverride, setHeightOverride] = useState<number | null>(null);
  const [heightText, setHeightText] = useState('');
  const [notice, setNotice] = useState('');
  const device = boot?.device,
    orientation = boot?.orientation,
    shell = boot?.shell;
  const closePickers = useCallback(() => {
    setDeviceAnchor(null);
    setKeyboardAnchor(null);
  }, []);
  useEffect(() => {
    if (otherPicker) closePickers();
  }, [otherPicker, closePickers]);
  useEffect(() => {
    // Explicit keyboard choice belongs to an assigned device geometry.
    void [device, orientation, shell];
    setLayout(null);
    setHeightOverride(null);
    setHeightText('');
    setNotice('');
  }, [device, orientation, shell]);
  const target =
    staged && slot?.state && slot.admitted && slot.documentId && slot.features.includes('keyboard') ? slot : undefined;
  const available = !!boot && !desktopOnly && !touch && deviceFor(boot.device).kind !== 'desktop' && staged;
  const selectableDevices = desktopOnly ? DEVICES.filter((d) => d.kind === 'desktop') : DEVICES;
  const selectedLayout = layout ?? (device ? defaultKeyboardLayout(device) : 'none');
  const requested =
    available && (mode === 'pinned' || (mode === 'auto' && target?.state?.focus.editable)) ? selectedLayout : 'none';
  const override = requested === 'none' || requested === 'ipad-floating' ? null : heightOverride;
  const plan = useMemo(() => {
    if (!boot) return null;
    try {
      return keyboardPlan(boot.device, boot.orientation, boot.shell, requested, override);
    } catch {
      return null;
    }
  }, [boot, requested, override]);
  const sent = useRef('');
  const address = target?.documentId ? `${target.documentId}:${target.generation}` : '';
  useEffect(() => {
    if (!target?.documentId || !target.state || !plan || touch || target.busy || !pool.current) return;
    const key = JSON.stringify([address, requested, override]);
    if (key === sent.current) return;
    sent.current = key;
    const actual = target.state.keyboard;
    if (
      actual.layout === plan.layout &&
      actual.height === plan.height &&
      actual.viewport.height === plan.viewport.height &&
      actual.overlap === plan.overlap
    )
      return;
    void pool.current
      .command(
        target.memberId,
        { type: 'setKeyboard', layout: requested, heightOverride: override },
        { documentId: target.documentId, generation: target.generation },
      )
      .then(
        () => setNotice(''),
        (error) => {
          if (sent.current === key) setNotice(String(error).slice(0, 1024));
        },
      );
  }, [target, plan, touch, pool, address, requested, override]);
  const reported = target?.state?.keyboard;
  const accessory =
    reported && reported.height > 0 && reported.layout !== 'hardware' && reported.layout !== 'ipad-floating'
      ? Math.min(ACCESSORY_HEIGHT, reported.height)
      : 0;
  const keyboard: StageKeyboard =
    reported && !touch
      ? {
          visible: reported.layout !== 'none',
          layout: reported.layout,
          height: reported.height - accessory,
          accessory: accessory > 0,
          accessoryHeight: accessory,
          applied: reported.overlap,
        }
      : noKeyboard;
  const setChoice = (patch: Partial<DeviceChoice>) => {
    change(patch);
    setDeviceAnchor(null);
  };
  const heightAllowed = selectedLayout !== 'none' && selectedLayout !== 'ipad-floating';
  const validHeight =
    heightText.trim() === '' ||
    (Number.isFinite(Number(heightText)) &&
      Number(heightText) >= 0 &&
      !!boot &&
      Number(heightText) <= boot.viewport.height);
  return {
    keyboard,
    viewport: reported && !touch && boot?.shell === 'native' ? reported.viewport : undefined,
    notice,
    inert: !!deviceAnchor || !!keyboardAnchor,
    closePickers,
    deviceButton: boot ? (
      <DockButton label="Device" active={!!deviceAnchor} onClick={(e) => setDeviceAnchor(e.currentTarget)}>
        {deviceFor(boot.device).name}
      </DockButton>
    ) : null,
    keyboardButton:
      available && target ? (
        <DockButton
          label="Software keyboard"
          active={mode === 'pinned' || !!keyboardAnchor}
          onClick={(e) => setKeyboardAnchor(e.currentTarget)}
        >
          Keyboard
        </DockButton>
      ) : null,
    devicePanel: boot && (
      <StoryDropdown anchor={deviceAnchor} onClose={() => setDeviceAnchor(null)} phone={compact}>
        <Typography variant="overline">Device</Typography>
        <MenuItem selected={choice.device === null} onClick={() => setChoice({ device: null })}>
          Declared device
        </MenuItem>
        {selectableDevices.map((d) => (
          <MenuItem
            key={d.id}
            selected={d.id === boot.device && choice.device !== null}
            onClick={() => setChoice({ device: d.id })}
          >
            {d.name}
          </MenuItem>
        ))}
        {!desktopOnly && (
          <>
            <Divider />
            <Typography variant="overline">Orientation</Typography>
            <MenuItem selected={boot.orientation === 'portrait'} onClick={() => setChoice({ orientation: 'portrait' })}>
              Portrait
            </MenuItem>
            <MenuItem
              selected={boot.orientation === 'landscape'}
              onClick={() => setChoice({ orientation: 'landscape' })}
            >
              Landscape
            </MenuItem>
            <Divider />
            <Typography variant="overline">Shell</Typography>
            {(['browser', 'pwa', 'native'] as const).map((value) => (
              <MenuItem key={value} selected={boot.shell === value} onClick={() => setChoice({ shell: value })}>
                {value === 'pwa' ? 'PWA' : value === 'browser' ? 'Browser' : 'Native'}
              </MenuItem>
            ))}
          </>
        )}
        <Divider />
        <Typography variant="overline">Appearance</Typography>
        <MenuItem selected={choice.appearance === null} onClick={() => setChoice({ appearance: null })}>
          Declared appearance
        </MenuItem>
        <MenuItem selected={choice.appearance === 'light'} onClick={() => setChoice({ appearance: 'light' })}>
          Light
        </MenuItem>
        <MenuItem selected={choice.appearance === 'dark'} onClick={() => setChoice({ appearance: 'dark' })}>
          Dark
        </MenuItem>
      </StoryDropdown>
    ),
    keyboardPanel: available && (
      <StoryDropdown anchor={keyboardAnchor} onClose={() => setKeyboardAnchor(null)} phone={compact}>
        <Typography variant="overline">Keyboard mode</Typography>
        {(['auto', 'pinned', 'off'] as const).map((value) => (
          <MenuItem
            key={value}
            selected={mode === value}
            onClick={() => {
              setMode(value);
              setKeyboardAnchor(null);
            }}
          >
            {value === 'auto' ? 'Follow focus' : value === 'pinned' ? 'Always show' : 'Off'}
          </MenuItem>
        ))}
        <Divider />
        <Typography variant="overline">Layout</Typography>
        {KEYBOARD_LAYOUTS.map((value) => (
          <MenuItem
            key={value}
            selected={selectedLayout === value}
            onClick={() => {
              setLayout(value);
              setHeightOverride(null);
              setHeightText('');
              setKeyboardAnchor(null);
            }}
          >
            {labels[value]}
          </MenuItem>
        ))}
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', p: 1 }}>
          <TextField
            size="small"
            type="number"
            label="Height override (px)"
            value={heightText}
            disabled={!heightAllowed}
            error={!validHeight}
            onChange={(e) => setHeightText(e.target.value)}
            slotProps={{ htmlInput: { min: 0, max: boot?.viewport.height } }}
          />
          <Button
            disabled={!heightAllowed || !validHeight}
            onClick={() => {
              setHeightOverride(heightText.trim() === '' ? null : Number(heightText));
              setKeyboardAnchor(null);
            }}
          >
            Apply
          </Button>
        </Box>
        <Typography data-testid="keyboard-status" variant="caption">
          Applied {reported?.overlap ?? 0}px · {reported?.viewport.height ?? boot?.viewport.height}px viewport
        </Typography>
      </StoryDropdown>
    ),
  };
}
