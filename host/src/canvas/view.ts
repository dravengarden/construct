import { bootFor } from '../../../packages/construct-core/src/admission';
import type { BootEnvironment } from '../../../packages/construct-core/src/identity';
import type { IndexedMember } from '../../../packages/construct-core/src/registry-contract';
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

export interface CanvasView {
  mode: 'canvas' | 'focus' | 'page';
  selected: string | null;
  device: DeviceId | null;
  orientation: Orientation;
  shell: Shell;
}
export function readCanvasView(url = new URL(location.href)): CanvasView {
  const query = url.searchParams,
    frame = frameIdSchema.safeParse(query.get('frame')),
    device = query.get('device'),
    shell = query.get('shell');
  return {
    mode: frame.success ? (url.hash === '#focus' ? 'focus' : 'page') : 'canvas',
    selected: frame.success ? frame.data : null,
    device: isDeviceId(device) ? device : null,
    orientation: query.get('o') === 'l' ? 'landscape' : 'portrait',
    shell: SHELLS.includes(shell as Shell) ? (shell as Shell) : 'browser',
  };
}
export function viewUrl(canvasId: string, view: CanvasView) {
  const target = canvasNavigateSchema.parse({
    canvas: canvasId,
    ...(view.mode !== 'canvas' && view.selected ? { frame: view.selected } : {}),
    ...(view.device ? { device: view.device } : {}),
    ...(view.orientation === 'landscape' ? { o: 'l' } : {}),
    ...(view.shell !== 'browser' ? { shell: view.shell } : {}),
  });
  return canvasUrl(location.origin, target) + (view.mode === 'focus' ? '#focus' : '');
}
export function memberBoot(
  member: IndexedMember,
  view: CanvasView,
  scheme: 'light' | 'dark',
  mode: BootEnvironment['mode'] = 'capture',
) {
  const staged = view.mode !== 'canvas' && view.selected === member.id;
  return bootFor(member, {
    device: (staged ? view.device : null) ?? member.device,
    orientation: staged ? view.orientation : 'portrait',
    shell: staged ? view.shell : 'browser',
    theme: member.theme ?? scheme,
    mode,
    dpr: mode === 'canvas' ? window.devicePixelRatio : 1,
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
