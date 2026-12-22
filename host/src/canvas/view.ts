import { bootFor } from '../../../packages/construct-core/src/admission';
import { isDesktopDeviceId } from '../../../packages/construct-core/src/avalonia';
import type { BootEnvironment } from '../../../packages/construct-core/src/identity';
import { type IndexedMember, isAvaloniaMember } from '../../../packages/construct-core/src/registry-contract';
import {
  type DeviceId,
  deviceFor,
  frameGeometry,
  isDeviceId,
  ORIENTATIONS,
  type Orientation,
  SHELLS,
  type Shell,
} from '../../../packages/device-catalogue/src';
import { canvasNavigateSchema, canvasUrl, frameIdSchema } from '../../../shared/canvasNavigation';
import type { ManifestDevice } from '../../../shared/types';

export interface DeviceChoice {
  device: DeviceId | null;
  orientation: Orientation;
  shell: Shell;
  appearance: 'light' | 'dark' | null;
}
export interface CanvasView extends DeviceChoice {
  mode: 'canvas' | 'focus' | 'page';
  selected: string | null;
  explicitChoice: boolean;
}
export const defaultDeviceChoice: DeviceChoice = {
  device: null,
  orientation: 'portrait',
  shell: 'browser',
  appearance: null,
};
export function readDeviceChoices(canvasId: string): Record<string, DeviceChoice> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(`construct-device-choices:${canvasId}`) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value)
        .slice(-128)
        .flatMap(([key, raw]) => {
          if (key.length > 4096 || !raw || typeof raw !== 'object') return [];
          const v = raw as Partial<DeviceChoice>;
          if (
            (v.device !== null && !isDeviceId(v.device)) ||
            !ORIENTATIONS.includes(v.orientation as Orientation) ||
            !SHELLS.includes(v.shell as Shell) ||
            !(v.appearance === null || v.appearance === 'light' || v.appearance === 'dark')
          )
            return [];
          return [
            [key, { device: v.device, orientation: v.orientation, shell: v.shell, appearance: v.appearance }] as [
              string,
              DeviceChoice,
            ],
          ];
        }),
    );
  } catch {
    return {};
  }
}
export function writeDeviceChoices(canvasId: string, choices: Record<string, DeviceChoice>) {
  try {
    localStorage.setItem(
      `construct-device-choices:${canvasId}`,
      JSON.stringify(Object.fromEntries(Object.entries(choices).slice(-128))),
    );
  } catch {
    /* Local preference is optional. */
  }
}
export function readCanvasView(url = new URL(location.href)): CanvasView {
  const query = url.searchParams,
    frame = frameIdSchema.safeParse(query.get('frame')),
    device = query.get('device'),
    shell = query.get('shell');
  const stored = frame.success
    ? (readDeviceChoices(query.get('canvas') ?? '')[frame.data] ?? defaultDeviceChoice)
    : defaultDeviceChoice;
  return {
    ...stored,
    mode: frame.success ? (url.hash === '#focus' ? 'focus' : 'page') : 'canvas',
    selected: frame.success ? frame.data : null,
    explicitChoice: query.has('device') || query.has('o') || query.has('shell'),
    device: isDeviceId(device) ? device : stored.device,
    orientation: query.has('o') ? (query.get('o') === 'l' ? 'landscape' : 'portrait') : stored.orientation,
    shell: SHELLS.includes(shell as Shell) ? (shell as Shell) : stored.shell,
  };
}
export function viewUrl(canvasId: string, view: CanvasView) {
  const target = canvasNavigateSchema.parse({
    canvas: canvasId,
    ...(view.mode !== 'canvas' && view.selected ? { frame: view.selected } : {}),
    ...(view.mode !== 'canvas' && view.device ? { device: view.device } : {}),
    ...(view.mode !== 'canvas' && view.orientation === 'landscape' ? { o: 'l' } : {}),
    ...(view.mode !== 'canvas' && view.shell !== 'browser' ? { shell: view.shell } : {}),
  });
  return canvasUrl(location.origin, target) + (view.mode === 'focus' ? '#focus' : '');
}
export function sanitizeDeviceChoiceForMember(member: IndexedMember, choice: DeviceChoice): DeviceChoice {
  if (!isAvaloniaMember(member)) return choice;
  return {
    device: choice.device && isDesktopDeviceId(choice.device) ? choice.device : null,
    orientation: 'portrait',
    shell: 'browser',
    appearance: choice.appearance,
  };
}
export function sanitizeCanvasViewForMember(member: IndexedMember | undefined, view: CanvasView): CanvasView {
  if (!member || !isAvaloniaMember(member)) return view;
  return { ...view, ...sanitizeDeviceChoiceForMember(member, view) };
}
export function memberBoot(
  member: IndexedMember,
  view: CanvasView,
  scheme: 'light' | 'dark',
  mode: BootEnvironment['mode'] = 'capture',
  preference: DeviceChoice = defaultDeviceChoice,
) {
  const staged = view.mode !== 'canvas' && view.selected === member.id;
  const choice = sanitizeDeviceChoiceForMember(member, staged ? view : preference);
  return bootFor(member, {
    device: choice.device ?? member.device,
    orientation: choice.orientation,
    shell: choice.shell,
    theme: choice.appearance ?? member.theme ?? scheme,
    mode,
    dpr: mode === 'canvas' && typeof window !== 'undefined' ? window.devicePixelRatio : 1,
  });
}
export function catalogueManifest(id: DeviceId): ManifestDevice {
  const d = deviceFor(id);
  return {
    ...d,
    geometry: Object.fromEntries(
      ORIENTATIONS.flatMap((o) => SHELLS.map((shell) => [`${o}:${shell}`, frameGeometry(id, o, shell).geometry])),
    ),
  };
}
