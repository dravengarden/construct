import { deviceFor } from '../../device-catalogue/src/index';
import { canonicalJson } from './identity';
import type { LayoutDocument, LayoutKey } from './layout-contract';
import type { CanvasSource } from './registry-contract';

export function layoutPositions(canvas: Pick<CanvasSource, 'sections' | 'members'>, document: LayoutDocument) {
  const stored = new Map(document.positions.map((p) => [canonicalJson(p.key), p]));
  const result: LayoutDocument['positions'] = [];
  let sectionY = 0;
  for (const section of canvas.sections) {
    const key: LayoutKey = ['section', section.title];
    result.push(stored.get(canonicalJson(key)) ?? { key, x: 0, y: sectionY });
    let x = 0,
      maxHeight = 0;
    for (const member of canvas.members.filter((m) => m.key[1] === section.title)) {
      result.push(stored.get(canonicalJson(member.key)) ?? { key: member.key, x, y: 0 });
      const device = deviceFor(member.device);
      x += device.width + 64;
      maxHeight = Math.max(maxHeight, device.height);
    }
    sectionY += maxHeight + 144;
  }
  return result;
}
