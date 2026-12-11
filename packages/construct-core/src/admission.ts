// Browser-safe admission builder. Both visible Host and internal parent
// consume the exact same registered identities and boot normalization.
import { frameGeometry } from '../../device-catalogue/src/index';
import type { CanvasMountAssignment } from './assignment';
import type { FrameAdmission } from './canvas-client';
import { decodeFrameUrl, frameUrl } from './frame-request';
import { type BootEnvironment, normalizeBoot } from './identity';
import type { IndexedMember, PublicCanvas } from './registry-contract';

export function bootFor(
  member: IndexedMember,
  options: Partial<Omit<BootEnvironment, 'viewport'>> & { dpr?: number } = {},
): BootEnvironment {
  const { dpr = 1, ...overrides } = options;
  const device = overrides.device ?? member.device,
    orientation = overrides.orientation ?? 'portrait',
    shell = overrides.shell ?? 'browser';
  return normalizeBoot({
    device,
    orientation,
    shell,
    locale: 'en-GB',
    timeZone: 'UTC',
    theme: member.theme ?? 'light',
    mode: 'capture',
    ...overrides,
    viewport: frameGeometry(device, orientation, shell, dpr).viewport,
  });
}
export const defaultBoot = (member: IndexedMember) => bootFor(member);
export async function admissionFor(
  canvas: Pick<PublicCanvas, 'status' | 'origin' | 'sessionId' | 'id'>,
  member: IndexedMember,
  boot = defaultBoot(member),
  assignment: CanvasMountAssignment = member.assignment,
): Promise<FrameAdmission> {
  if (canvas.status !== 'live' || !canvas.origin || !canvas.sessionId || member.status !== 'static-only')
    throw new Error('Member has no live verified source');
  const url = await frameUrl(
    canvas.origin,
    {
      sessionId: canvas.sessionId,
      canvasId: canvas.id,
      memberId: member.id,
      sourceRevision: member.sourceRevision,
      graphId: member.graphId,
      graphRevision: member.graphRevision,
    },
    boot,
    assignment,
  );
  const decoded = await decodeFrameUrl(new URL(url));
  if (!decoded) throw new Error('Invalid normalized frame admission');
  return {
    url,
    origin: canvas.origin,
    identity: decoded.identity,
    boot: decoded.boot,
    assignment,
    story: member.story,
    variant: member.variant,
  };
}
