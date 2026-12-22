// A stable kernel flock, shared by all owner processes/briefs/incarnations.
// The lock inode is never unlinked on release. No in-process-only mutex.
import { dlopen, FFIType } from 'bun:ffi';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { wireGeneration, wireKey } from '../../packages/construct-core/src/wire';
import { CanvasInputError, hashData, type WorktreeIdentity } from '../../shared/canvasPaths';
import { recoverPromotion } from './promotion-journal';
import { DirectoryHandle, ownerUid, sourceText } from './worktree';

const fenceSchema = z.strictObject({ sessionId: wireKey, incarnation: wireKey, writeFence: wireGeneration });
export type FenceIdentity = z.infer<typeof fenceSchema>;
let libc: ReturnType<typeof loadLock> | undefined;
function loadLock() {
  return dlopen('libc.so.6', { flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 } });
}
function lockFd(fd: number) {
  try {
    libc ??= loadLock();
    return libc.symbols.flock(fd, 2 | 4) === 0;
  } catch {
    throw new CanvasInputError('LockUnavailable', '.', 'Kernel flock unavailable', true);
  }
}
function privateDirectory(root: string, uid: number) {
  try {
    fs.mkdirSync(root, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o777) !== 0o700 || fs.realpathSync(root) !== root)
    throw new CanvasInputError('LockUnavailable', root, 'Expected a stable owner-private directory', true);
  const fd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  const held = new DirectoryHandle(fd, root, '', uid);
  try {
    held.assertAttached();
    return held;
  } catch (error) {
    held.close();
    throw error;
  }
}
export class LockedWorktree {
  constructor(
    readonly state: DirectoryHandle,
    readonly key: string,
  ) {}
  get fenceFile() {
    return `${this.key}.fence.json`;
  }
  fence(): FenceIdentity | undefined {
    const raw = this.state.read(this.fenceFile, true);
    if (!raw) return;
    try {
      return fenceSchema.parse(JSON.parse(sourceText(raw.bytes, this.fenceFile)));
    } catch {
      throw new CanvasInputError('InvalidFence', this.fenceFile, 'Durable fence is invalid; do not admit writes', true);
    }
  }
  assertFence(expected: FenceIdentity) {
    const current = this.fence();
    if (
      !current ||
      current.sessionId !== expected.sessionId ||
      current.incarnation !== expected.incarnation ||
      current.writeFence !== expected.writeFence
    )
      throw new CanvasInputError('StaleFence', '.', 'Current worktree fence does not belong to this session', true);
  }
  install(next: FenceIdentity) {
    const checked = fenceSchema.parse(next);
    const current = this.fence();
    if (current && current.writeFence >= checked.writeFence) {
      this.assertFence(checked); // exact same incarnation/epoch is idempotent
      return;
    }
    const before = this.state.read(this.fenceFile, true);
    const temp = this.state.prepare(this.fenceFile, Buffer.from(`${JSON.stringify(checked)}\n`), before, 0o600);
    try {
      this.state.rename(temp, this.fenceFile);
      this.state.flush();
    } finally {
      this.state.remove(temp);
    }
  }
}
export class WorktreeMutationLock {
  readonly key: string;
  readonly root: string;
  constructor(
    readonly tree: WorktreeIdentity,
    testStateRoot?: string,
  ) {
    if (
      tree.ownerUid !== ownerUid() ||
      fs.realpathSync(tree.root) !== tree.root ||
      fs.statSync(tree.root).uid !== tree.ownerUid
    )
      throw new CanvasInputError('WrongOwner', tree.root, 'Lock requires canonical owner worktree');
    // The product key/directory do not depend on cwd, environment, dev port,
    // brief, or process identity. Tests inject an isolated private directory.
    this.root = testStateRoot ?? `/tmp/construct-mutations-v2-${tree.ownerUid}`;
    this.root = path.resolve(this.root);
    this.key = hashData([tree.ownerUid, tree.root]).slice(7);
  }
  private async namedLock<T>(
    suffix: string,
    operation: (state: DirectoryHandle) => T | Promise<T>,
    timeoutMs: number,
  ): Promise<T> {
    const state = privateDirectory(this.root, this.tree.ownerUid);
    let fd: number | undefined;
    try {
      const file = state.child(`${this.key}${suffix}`);
      fd = fs.openSync(
        file,
        fs.constants.O_CREAT | fs.constants.O_RDWR | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
        0o600,
      );
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.uid !== this.tree.ownerUid || (stat.mode & 0o777) !== 0o600 || stat.nlink !== 1)
        throw new CanvasInputError('LockUnavailable', file, 'Unsafe mutation lock inode', true);
      const deadline = performance.now() + timeoutMs;
      while (!lockFd(fd)) {
        if (performance.now() >= deadline)
          throw new CanvasInputError('LockTimeout', this.tree.root, 'Worktree mutation lock busy', true);
        await Bun.sleep(10);
      }
      const current = fs.lstatSync(file);
      if (current.ino !== stat.ino || current.dev !== stat.dev)
        throw new CanvasInputError('LockUnavailable', file, 'Mutation lock inode changed', true);
      state.assertAttached();
      return await operation(state);
    } finally {
      // Closing the descriptor (including process death) releases flock.
      if (fd !== undefined) fs.closeSync(fd);
      state.close();
    }
  }
  async withLock<T>(operation: (held: LockedWorktree) => T | Promise<T>, timeoutMs = 30000): Promise<T> {
    return this.namedLock(
      '.lock',
      async (state) => {
        await this.publication(() => recoverPromotion(this.tree, state, this.key), timeoutMs);
        return operation(new LockedWorktree(state, this.key));
      },
      timeoutMs,
    );
  }
  // Mutations always use .lock. A second kernel gate makes source publication
  // observe the entire promotion transaction without deadlocking layout's
  // registry grant RPC (the registry reads the index while .lock is held).
  publication<T>(operation: () => T | Promise<T>, timeoutMs = 30000): Promise<T> {
    return this.namedLock('.index.lock', operation, timeoutMs);
  }
  // Dedicated worktree-wide lock serializing Avalonia MSBuild evaluation and
  // dotnet build across construct dev and construct check without blocking
  // layout mutations, lease renewals, or /__construct/v2/index reads.
  avaloniaBuild<T>(operation: () => T | Promise<T>, timeoutMs = 180000): Promise<T> {
    return this.namedLock('.avalonia-build.lock', () => operation(), timeoutMs);
  }
  async indexSnapshot<T>(
    operation: () => T,
    wait = false,
  ): Promise<{ acquired: true; value: T } | { acquired: false }> {
    const timeout = wait ? 30000 : 0;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await this.namedLock(
          '.index.lock',
          (state) => {
            if (state.entries().some((e) => e.name === `${this.key}.promotion`)) return { recover: true as const };
            return { recover: false as const, value: operation() };
          },
          timeout,
        );
        if (!result.recover) return { acquired: true, value: result.value };
        // A crashed transaction released its kernel locks but retained
        // the durable journal. Never scan until recovery under both locks.
        await this.withLock(() => undefined, timeout);
      }
      return { acquired: false };
    } catch (error) {
      if (!wait && error instanceof CanvasInputError && error.code === 'LockTimeout') return { acquired: false };
      throw error;
    }
  }
  async installFence(next: FenceIdentity, validateCurrent: () => Promise<boolean>) {
    await this.withLock(async (held) => {
      if (!(await validateCurrent()))
        throw new CanvasInputError('StaleLease', this.tree.root, 'Pending fence is no longer current', true);
      held.install(next);
    });
  }
}
