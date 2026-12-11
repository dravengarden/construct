import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { z } from 'zod';
import { canonicalJson } from '../../packages/construct-core/src/identity';
import {
  decodeLayoutMutation,
  layoutMutationSchema,
  layoutReadSchema,
  MUTATION_BYTES,
} from '../../packages/construct-core/src/layout-contract';
import { wireGeneration, wireKey } from '../../packages/construct-core/src/wire';
import { peerCred } from '../../service/peercred';
import { CanvasInputError, hashData } from '../../shared/canvasPaths';
import { LayoutConflict } from './layout';
import type { WorktreeMutationLock } from './lock';
import { sourceText } from './worktree';

const identity = { sessionId: wireKey, incarnation: wireKey, writeFence: wireGeneration };
const descriptorSchema = z.strictObject({ ...identity, socketPath: z.string().max(107) });
export type ControlDescriptor = z.infer<typeof descriptorSchema>;
const controlSchema = z.strictObject({ op: z.literal('layout'), ...identity, mutation: layoutMutationSchema });
export function controlSocketPath(lock: WorktreeMutationLock, incarnation: string) {
  return path.join(lock.root, `${lock.key.slice(0, 24)}-${hashData(incarnation).slice(7, 23)}.sock`);
}
function descriptorFile(lock: WorktreeMutationLock) {
  return `${lock.key}.dev.json`;
}
export async function publishControl(lock: WorktreeMutationLock, descriptor: ControlDescriptor) {
  await lock.withLock((held) => {
    held.assertFence(descriptor);
    if (descriptor.socketPath !== controlSocketPath(lock, descriptor.incarnation))
      throw new Error('Invalid control socket path');
    const file = descriptorFile(lock),
      prior = held.state.read(file, true);
    const temp = held.state.prepare(file, Buffer.from(`${canonicalJson(descriptor)}\n`), prior, 0o600);
    try {
      held.state.rename(temp, file);
      held.state.flush();
    } finally {
      held.state.remove(temp);
    }
  });
}
export async function findControl(lock: WorktreeMutationLock): Promise<ControlDescriptor | undefined> {
  if (!fs.existsSync(path.join(lock.root, descriptorFile(lock)))) return;
  return lock.withLock((held) => {
    const raw = held.state.read(descriptorFile(lock), true);
    if (!raw) return;
    try {
      const descriptor = descriptorSchema.parse(JSON.parse(sourceText(raw.bytes, descriptorFile(lock))));
      if (descriptor.socketPath !== controlSocketPath(lock, descriptor.incarnation)) return;
      held.assertFence(descriptor);
      return descriptor;
    } catch {
      return;
    }
  });
}
export async function clearControl(lock: WorktreeMutationLock, descriptor: ControlDescriptor) {
  await lock.withLock((held) => {
    const file = descriptorFile(lock),
      raw = held.state.read(file, true);
    if (!raw) return;
    try {
      if (canonicalJson(JSON.parse(sourceText(raw.bytes, file))) !== canonicalJson(descriptor)) return;
      held.state.remove(file);
      held.state.flush();
    } catch {
      /* fail closed; never erase a successor's pointer */
    }
  });
}
export function layoutError(error: unknown) {
  return {
    code: error instanceof CanvasInputError ? error.code : 'InvalidInput',
    message: (error instanceof Error ? error.message : String(error)).slice(0, 1024),
    ...(error instanceof LayoutConflict ? { current: error.current, semanticRevision: error.semanticRevision } : {}),
  };
}
export async function startOwnerControl(
  descriptor: ControlDescriptor,
  uid: number,
  write: (mutation: unknown) => Promise<unknown>,
) {
  const connections = new Set<net.Socket>();
  const server = net.createServer((sock) => {
    connections.add(sock);
    sock.on('close', () => connections.delete(sock));
    const credentials = peerCred(sock);
    if (credentials?.uid !== uid) {
      sock.end(`${JSON.stringify({ ok: false, error: { code: 'Forbidden', message: 'Owner uid required' } })}\n`);
      return;
    }
    let buf = Buffer.alloc(0),
      done = false;
    const reply = (value: unknown) => {
      if (done) return;
      done = true;
      sock.end(`${JSON.stringify(value)}\n`);
    };
    sock.on('data', (chunk) => {
      if (done) return;
      buf = Buffer.concat([buf, Buffer.from(chunk)]);
      if (buf.length > MUTATION_BYTES) {
        reply({ ok: false, error: { code: 'TooLarge', message: 'Request exceeds 64 KiB' } });
        return;
      }
      const newline = buf.indexOf(10);
      if (newline < 0) return;
      sock.pause();
      void (async () => {
        try {
          const parsed = controlSchema.parse(JSON.parse(buf.subarray(0, newline).toString('utf8')));
          if (
            parsed.sessionId !== descriptor.sessionId ||
            parsed.incarnation !== descriptor.incarnation ||
            parsed.writeFence !== descriptor.writeFence
          )
            throw new CanvasInputError('StaleLease', '.', 'Stale owner-local dev endpoint', true);
          const mutation = decodeLayoutMutation(parsed.mutation);
          if (!mutation) throw new CanvasInputError('InvalidMutation', '.', 'Invalid bounded layout mutation');
          reply({ ok: true, result: await write(mutation) });
        } catch (error) {
          reply({ ok: false, error: layoutError(error) });
        }
      })();
    });
    sock.setTimeout(30000, () => sock.destroy());
    sock.on('error', () => undefined);
  });
  server.listen(descriptor.socketPath);
  await once(server, 'listening');
  fs.chmodSync(descriptor.socketPath, 0o600);
  return {
    async close() {
      for (const sock of connections) sock.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
export async function submitControl(descriptor: ControlDescriptor, mutation: unknown): Promise<unknown> {
  const payload = JSON.stringify({
    op: 'layout',
    sessionId: descriptor.sessionId,
    incarnation: descriptor.incarnation,
    writeFence: descriptor.writeFence,
    mutation,
  });
  if (Buffer.byteLength(payload) > MUTATION_BYTES)
    throw new CanvasInputError('OverLimit', '.', 'Control request exceeds 64 KiB');
  return new Promise((resolve, reject) => {
    const sock = net.connect(descriptor.socketPath);
    let response = '';
    sock.on('connect', () => sock.write(`${payload}\n`));
    sock.on('data', (chunk) => {
      response += chunk.toString();
      if (response.length > 2 * 1024 * 1024) sock.destroy(new Error('Oversized control reply'));
    });
    sock.setTimeout(30000, () => sock.destroy(new Error('Control timeout')));
    sock.on('error', () => reject(new CanvasInputError('Offline', '.', 'Serving owner-local dev unavailable', true)));
    sock.on('end', () => {
      try {
        const reply = JSON.parse(response) as {
          ok: boolean;
          result?: unknown;
          error?: { code: string; message: string; current?: unknown; semanticRevision?: string };
        };
        if (reply.ok) resolve(reply.result);
        else {
          const current = layoutReadSchema.safeParse(reply.error?.current);
          if (reply.error?.code === 'Conflict' && current.success)
            reject(new LayoutConflict('.', reply.error.message, current.data, reply.error.semanticRevision));
          else
            reject(
              new CanvasInputError(
                reply.error?.code ?? 'InvalidInput',
                '.',
                reply.error?.message ?? 'Layout mutation rejected',
                true,
              ),
            );
        }
      } catch {
        reject(new CanvasInputError('InvalidReply', '.', 'Invalid control reply', true));
      }
    });
  });
}
