// A frame URL contains identities and a closed boot environment, never an
// adopter path, source, lease, or serialized runtime object. The init port
// supplies the actual requested assignment bound to its opaque digest.

import { z } from 'zod';
import { type CanvasMountAssignment, canvasAssignmentSchema } from './assignment';
import { type BootEnvironment, canonicalJson, digestSchema, normalizeBoot, sha256 } from './identity';
import { type FrameIdentity, frameIdentitySchema } from './registry-contract';
import { wireKey } from './wire';

export const frameAddressSchema = z.strictObject({
  sessionId: wireKey,
  canvasId: wireKey,
  memberId: wireKey,
  sourceRevision: digestSchema,
  graphId: wireKey,
  graphRevision: z.number().int().positive(),
  assignmentId: digestSchema,
});
export type FrameAddress = z.infer<typeof frameAddressSchema>;
export async function requestedAssignmentId(memberId: string, assignment: CanvasMountAssignment) {
  const parsed = canvasAssignmentSchema.parse(assignment);
  if (canonicalJson(parsed) !== canonicalJson(assignment)) throw new Error('Assignment must be closed JSON');
  return sha256(canonicalJson({ memberId: wireKey.parse(memberId), assignment: parsed }));
}
const queryFields = [
  'sessionId',
  'canvasId',
  'memberId',
  'sourceRevision',
  'graphRevision',
  'assignmentId',
  'boot',
] as const;
export async function frameUrl(
  origin: string,
  address: Omit<FrameAddress, 'assignmentId'>,
  boot: BootEnvironment,
  assignment: CanvasMountAssignment,
) {
  const validated = frameAddressSchema.parse({
    ...address,
    assignmentId: await requestedAssignmentId(address.memberId, assignment),
  });
  const normalized = normalizeBoot(boot);
  const url = new URL(`/__construct/v2/frame/${encodeURIComponent(validated.graphId)}`, origin);
  for (const key of queryFields) {
    url.searchParams.set(key, key === 'boot' ? canonicalJson(normalized) : String(validated[key]));
  }
  return url.toString();
}
export async function decodeFrameUrl(
  url: URL,
): Promise<{ address: FrameAddress; boot: BootEnvironment; identity: FrameIdentity } | undefined> {
  try {
    if (url.search.length > 16384 || url.hash) return;
    const match = /^\/__construct\/v2\/frame\/([^/]+)$/.exec(url.pathname);
    if (
      !match ||
      [...url.searchParams.keys()].length !== queryFields.length ||
      [...url.searchParams.keys()].some((k) => !queryFields.includes(k as (typeof queryFields)[number])) ||
      queryFields.some((k) => url.searchParams.getAll(k).length !== 1)
    )
      return;
    const revision = url.searchParams.get('graphRevision')!;
    if (!/^[1-9][0-9]*$/.test(revision)) return;
    const address = frameAddressSchema.parse({
      sessionId: url.searchParams.get('sessionId'),
      canvasId: url.searchParams.get('canvasId'),
      memberId: url.searchParams.get('memberId'),
      sourceRevision: url.searchParams.get('sourceRevision'),
      graphId: decodeURIComponent(match[1]!),
      graphRevision: Number(revision),
      assignmentId: url.searchParams.get('assignmentId'),
    });
    const boot = normalizeBoot(JSON.parse(url.searchParams.get('boot')!));
    const identity = frameIdentitySchema.parse({
      sessionId: address.sessionId,
      canvasId: address.canvasId,
      sourceRevision: address.sourceRevision,
      graphId: address.graphId,
      graphRevision: address.graphRevision,
      bootId: await sha256(canonicalJson(boot)),
    });
    return { address, boot, identity };
  } catch {
    return;
  }
}
