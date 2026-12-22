// Linux owner-side filesystem boundary. Every actual source open and mutation
// is relative to a held directory descriptor, not a re-resolved absolute path.

import { dlopen, FFIType, ptr } from 'bun:ffi';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { FILE_BYTES, MAX_CANVASES } from '../../packages/construct-core/src/layout-contract';
import {
  assertNoCanvasBasenameCollision,
  CanvasInputError,
  excludedComponent,
  hashBytes,
  isCanvasPath,
  safePath,
  type WorktreeIdentity,
} from '../../shared/canvasPaths';

const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK, O_WRONLY, O_CREAT, O_EXCL } = fs.constants;
const fdPath = (fd: number) => `/proc/self/fd/${fd}`;
const code = (error: unknown) => (error as NodeJS.ErrnoException).code;
const missing = (error: unknown) => code(error) === 'ENOENT';
export function ownerUid() {
  if (process.platform !== 'linux' || process.getuid === undefined || process.getuid() !== process.geteuid?.())
    throw new CanvasInputError(
      'UnsupportedPlatform',
      '.',
      'Owner-side mutation requires Linux directory handles and a non-setuid process',
      true,
    );
  return process.getuid();
}
function fail(error: unknown, relative: string): never {
  if (error instanceof CanvasInputError) throw error;
  throw new CanvasInputError(
    missing(error) ? 'Missing' : 'UnsafePath',
    relative,
    `Cannot open contained regular source: ${code(error) ?? 'filesystem error'}`,
  );
}
function assertAttached(fd: number, absolute: string) {
  if (fs.readlinkSync(fdPath(fd)) !== absolute || !fs.fstatSync(fd).isDirectory())
    throw new CanvasInputError(
      'DetachedDirectory',
      absolute,
      'Directory changed or directory-relative handles unavailable',
    );
}
function gitMarker(fd: number) {
  try {
    fs.lstatSync(`${fdPath(fd)}/.git`);
    return true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}
export interface FileSnapshot {
  bytes: Buffer;
  revision: string;
  mode: number;
  uid: number;
  gid: number;
  dev: bigint;
  ino: bigint;
  mtime: bigint;
  ctime: bigint;
}
function statIdentity(s: fs.BigIntStats) {
  return [s.dev, s.ino, s.size, s.mode, s.uid, s.gid, s.mtimeNs, s.ctimeNs].join('/');
}
export function sameFile(a: FileSnapshot | undefined, b: FileSnapshot | undefined) {
  return a === undefined || b === undefined
    ? a === b
    : a.revision === b.revision &&
        a.mode === b.mode &&
        a.uid === b.uid &&
        a.gid === b.gid &&
        a.dev === b.dev &&
        a.ino === b.ino &&
        a.mtime === b.mtime &&
        a.ctime === b.ctime;
}
export function sourceText(bytes: Uint8Array, relative: string) {
  try {
    // Keep the exact UTF-8 bytes, including an optional BOM, in the source hash.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new CanvasInputError('InvalidUtf8', relative, 'Expected UTF-8 source text');
  }
}
function loadRename() {
  return dlopen('libc.so.6', {
    renameat2: { args: [FFIType.i32, FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
  });
}
let renameLib: ReturnType<typeof loadRename> | undefined;
export class DirectoryHandle {
  constructor(
    readonly fd: number,
    readonly absolute: string,
    readonly relative: string,
    readonly uid: number,
  ) {}
  assertAttached() {
    assertAttached(this.fd, this.absolute);
  }
  child(name: string) {
    if (name === '.' || name === '..' || name.includes('/') || name.includes('\\') || name.includes('\0') || !name)
      throw new CanvasInputError('UnsafePath', this.relative, 'Invalid directory entry');
    this.assertAttached();
    return `${fdPath(this.fd)}/${name}`;
  }
  read(name: string, optional = false): FileSnapshot | undefined {
    const relative = path.posix.join(this.relative, name);
    let fd: number;
    try {
      fd = fs.openSync(this.child(name), O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    } catch (error) {
      if (optional && missing(error)) return;
      return fail(error, relative);
    }
    try {
      const before = fs.fstatSync(fd, { bigint: true });
      if (!before.isFile()) throw new CanvasInputError('NotRegular', relative, 'Expected a regular file');
      if (before.size > BigInt(FILE_BYTES)) throw new CanvasInputError('OverLimit', relative, 'File exceeds 1 MiB');
      const buffer = Buffer.allocUnsafe(Number(before.size) + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const n = fs.readSync(fd, buffer, offset, buffer.length - offset, null);
        if (!n) break;
        offset += n;
      }
      const after = fs.fstatSync(fd, { bigint: true });
      if (offset !== Number(before.size) || statIdentity(before) !== statIdentity(after))
        throw new CanvasInputError('Conflict', relative, 'File changed while reading');
      const bytes = Buffer.from(buffer.subarray(0, offset));
      return {
        bytes,
        revision: hashBytes(bytes),
        mode: Number(before.mode) & 0o7777,
        uid: Number(before.uid),
        gid: Number(before.gid),
        dev: before.dev,
        ino: before.ino,
        mtime: before.mtimeNs,
        ctime: before.ctimeNs,
      };
    } catch (error) {
      return fail(error, relative);
    } finally {
      fs.closeSync(fd);
    }
  }
  entries() {
    this.assertAttached();
    return fs
      .readdirSync(fdPath(this.fd), { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }
  assertWritable(existing?: FileSnapshot, name?: string) {
    this.assertAttached();
    const dir = fs.fstatSync(this.fd);
    if (
      dir.uid !== this.uid ||
      !(dir.mode & 0o200) ||
      !(dir.mode & 0o100) ||
      (existing && (existing.uid !== this.uid || !(existing.mode & 0o200) || existing.mode & 0o7000))
    )
      throw new CanvasInputError(
        'Permission',
        this.relative,
        'Mutation requires owner-writable regular targets and parent',
      );
    fs.accessSync(fdPath(this.fd), fs.constants.W_OK | fs.constants.X_OK);
    if (existing && name) fs.accessSync(this.child(name), fs.constants.W_OK);
  }
  prepare(name: string, bytes: Uint8Array, existing?: FileSnapshot, newMode = 0o644) {
    this.assertWritable(existing, name);
    if (bytes.length > FILE_BYTES) throw new CanvasInputError('OverLimit', name, 'Replacement exceeds 1 MiB');
    const tmp = `.construct-${crypto.randomUUID()}.tmp`;
    const at = this.child(tmp);
    let fd: number | undefined;
    try {
      fd = fs.openSync(at, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, existing?.mode ?? newMode);
      if (existing) {
        const created = fs.fstatSync(fd);
        if (created.uid !== existing.uid || created.gid !== existing.gid) fs.fchownSync(fd, existing.uid, existing.gid);
        fs.fchmodSync(fd, existing.mode);
      }
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
      return tmp;
    } catch (error) {
      if (fd !== undefined) {
        fs.closeSync(fd);
        fd = undefined;
        fs.unlinkSync(at);
      }
      return fail(error, path.posix.join(this.relative, name));
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
  rename(temp: string, name: string) {
    fs.renameSync(this.child(temp), this.child(name));
  }
  renameLayout(temp: string, name: string) {
    // Actual layout commit is the directory-relative Linux syscall. The
    // admitted transaction keeps its flock through this synchronous call.
    this.child(temp);
    this.child(name);
    renameLib ??= loadRename();
    const from = Buffer.from(`${temp}\0`),
      to = Buffer.from(`${name}\0`);
    if (renameLib.symbols.renameat2(this.fd, ptr(from), this.fd, ptr(to), 0) !== 0)
      throw new CanvasInputError('RenameFailed', name, 'Contained atomic layout rename failed', true);
  }
  remove(name: string) {
    try {
      fs.unlinkSync(this.child(name));
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  flush() {
    this.assertAttached();
    fs.fsyncSync(this.fd);
  }
  close() {
    fs.closeSync(this.fd);
  }
}
export class Worktree implements WorktreeIdentity {
  readonly ownerUid = ownerUid();
  private readonly rootFd: number;
  private constructor(
    readonly root: string,
    readonly cwd: string,
  ) {
    this.rootFd = fs.openSync(root, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    try {
      assertAttached(this.rootFd, root);
      if (fs.fstatSync(this.rootFd).uid !== this.ownerUid)
        throw new CanvasInputError('WrongOwner', root, 'Git worktree is not owned by the current uid');
    } catch (error) {
      fs.closeSync(this.rootFd);
      throw error;
    }
  }
  static select(cwd = process.cwd()) {
    ownerUid();
    try {
      const real = fs.realpathSync(cwd);
      // Do not let a caller's Git environment redirect the worktree selection.
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
      const root = fs.realpathSync(
        execFileSync('git', ['-C', real, 'rev-parse', '--show-toplevel'], {
          encoding: 'utf8',
          env,
          stdio: ['ignore', 'pipe', 'ignore'],
        }).replace(/\n$/, ''),
      );
      if (real !== root && !real.startsWith(`${root}/`))
        throw new CanvasInputError('CrossWorktree', cwd, 'Working directory is outside selected Git worktree');
      return new Worktree(root, real);
    } catch (error) {
      if (error instanceof CanvasInputError) throw error;
      throw new CanvasInputError('NoWorktree', cwd, 'Select a canonical owner-owned Git worktree');
    }
  }
  // Only explicit CLI source aliases may be canonicalized. AST references,
  // discovery and all write destinations take the no-symlink handle path.
  explicit(input: string, suffix: string | readonly string[]) {
    if (!input || input.includes('\0') || input.includes('\\'))
      throw new CanvasInputError('UnsafePath', input, 'Invalid literal path');
    const suffixes = typeof suffix === 'string' ? [suffix] : suffix;
    const abs = path.resolve(this.cwd, input);
    try {
      if (abs.startsWith(`${this.root}/`)) safePath(path.relative(this.root, abs));
      const real = fs.realpathSync(abs);
      const relative = safePath(path.relative(this.root, real));
      if (!suffixes.some((s) => relative.endsWith(s)))
        throw new CanvasInputError('InvalidSuffix', relative, `Expected ${suffixes.join(' or ')}`);
      this.read(relative);
      return relative;
    } catch (error) {
      return fail(error, input);
    }
  }
  directory(relative: string, optional = false): DirectoryHandle | undefined {
    if (relative) safePath(relative);
    let fd = fs.openSync(fdPath(this.rootFd), O_RDONLY | O_DIRECTORY);
    let current = this.root;
    try {
      assertAttached(fd, current);
      for (const component of relative ? relative.split('/') : []) {
        const child = fs.openSync(`${fdPath(fd)}/${component}`, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
        fs.closeSync(fd);
        fd = child;
        current = path.join(current, component);
        assertAttached(fd, current);
        if (gitMarker(fd))
          throw new CanvasInputError('CrossWorktree', relative, 'Nested Git worktree is not part of the selected tree');
      }
      return new DirectoryHandle(fd, current, relative, this.ownerUid);
    } catch (error) {
      fs.closeSync(fd);
      if (optional && missing(error)) return;
      return fail(error, relative);
    }
  }
  parent(relative: string) {
    safePath(relative);
    const dir = path.posix.dirname(relative);
    return { directory: this.directory(dir === '.' ? '' : dir)!, name: path.posix.basename(relative) };
  }
  read(relative: string, optional = false) {
    safePath(relative);
    const dirname = path.posix.dirname(relative);
    const dir = this.directory(dirname === '.' ? '' : dirname, optional);
    if (!dir) return;
    try {
      return dir.read(path.posix.basename(relative), optional);
    } finally {
      dir.close();
    }
  }
  list(relative: string, optional = false) {
    const dir = this.directory(relative, optional);
    if (!dir) return [];
    try {
      return dir.entries();
    } finally {
      dir.close();
    }
  }
  discover() {
    const canvases: string[] = [];
    let visited = 0;
    const walk = (dir: string) => {
      let entries: fs.Dirent[];
      try {
        entries = this.list(dir);
      } catch (error) {
        if (error instanceof CanvasInputError && error.code === 'CrossWorktree') return;
        throw error;
      }
      const hasCsproj = entries.some((e) => e.isFile() && e.name.endsWith('.csproj'));
      for (const entry of entries) {
        if (++visited > 200000) throw new CanvasInputError('OverLimit', dir, 'Worktree discovery entry limit exceeded');
        if (
          excludedComponent(entry.name) ||
          entry.name === 'drafts' ||
          (hasCsproj && entry.name === 'bin') ||
          entry.isSymbolicLink()
        )
          continue;
        const relative = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(relative);
        else if (entry.isFile() && isCanvasPath(relative)) {
          safePath(relative);
          canvases.push(relative);
          if (canvases.length > MAX_CANVASES)
            throw new CanvasInputError('OverLimit', relative, 'Worktree exceeds 128 Canvases');
        }
      }
    };
    walk('');
    const sorted = canvases.sort();
    assertNoCanvasBasenameCollision(sorted);
    return sorted;
  }
  close() {
    fs.closeSync(this.rootFd);
  }
}
