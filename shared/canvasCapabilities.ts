// Service and owning dev run on the same Linux host. Use the kernel's
// CLOCK_MONOTONIC, not Bun's process-relative performance/hrtime origin,
// for the short-lived signed capability expiry shared across processes.
import { dlopen, FFIType, ptr } from 'bun:ffi';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { canonicalJson } from '../packages/construct-core/src/identity';
import { wireGeneration, wireKey } from '../packages/construct-core/src/wire';

function loadClock() {
  return dlopen('libc.so.6', { clock_gettime: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 } });
}
let clock: ReturnType<typeof loadClock> | undefined;
export function monotonicMs() {
  clock ??= loadClock();
  const times = new BigInt64Array(2);
  if (clock.symbols.clock_gettime(1, ptr(times)) !== 0) throw new Error('Kernel monotonic clock unavailable');
  return Number(times[0]!) * 1000 + Number(times[1]!) / 1000000;
}
export const layoutCapabilitySchema = z.strictObject({
  sessionId: wireKey,
  incarnation: wireKey,
  writeFence: wireGeneration,
  canvasId: wireKey,
  expiresAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
export type LayoutCapability = z.infer<typeof layoutCapabilitySchema>;
function mac(secret: string, body: string) {
  return createHmac('sha256', secret).update(body).digest();
}
export function signLayoutCapability(secret: string, payload: LayoutCapability) {
  const data = Buffer.from(canonicalJson(layoutCapabilitySchema.parse(payload))).toString('base64url');
  return `${data}.${mac(secret, data).toString('base64url')}`;
}
export function verifyLayoutCapability(
  secret: string,
  token: string,
  expected: Omit<LayoutCapability, 'expiresAt'>,
  now = monotonicMs(),
) {
  try {
    if (token.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return;
    const [body, sig] = token.split('.') as [string, string];
    const actual = Buffer.from(sig, 'base64url'),
      wanted = mac(secret, body);
    if (actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) return;
    const payload = layoutCapabilitySchema.parse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')));
    if (payload.expiresAt <= now) return;
    for (const key of ['sessionId', 'incarnation', 'writeFence', 'canvasId'] as const)
      if (payload[key] !== expected[key]) return;
    return payload;
  } catch {
    return;
  }
}
