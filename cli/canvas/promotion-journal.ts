// Owner-side durable multi-file transaction, protected by the canonical
// worktree flock. A journal is durable before the first worktree mutation;
// the next lock holder completes recovery before reading/publishing source.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { canonicalJson, digestSchema, relativePathSchema } from '../../packages/construct-core/src/identity';
import { CanvasInputError, hashBytes, safePath, type WorktreeIdentity } from '../../shared/canvasPaths';
import { DirectoryHandle, type FileSnapshot, sourceText, Worktree } from './worktree';

const decimal = z.string().regex(/^\d+$/).max(32);
const ownership = {
  mode: z.number().int().min(0).max(0o7777),
  uid: z.number().int().nonnegative(),
  gid: z.number().int().nonnegative(),
};
export const directoryStampSchema = z.strictObject({ ...ownership, dev: decimal, ino: decimal });
export const fileStampSchema = directoryStampSchema.extend({ sha256: digestSchema, mtime: decimal, ctime: decimal });
export type DirectoryStamp = z.infer<typeof directoryStampSchema>;
export type FileStamp = z.infer<typeof fileStampSchema>;
export const directoryTargetSchema = z.strictObject({ path: relativePathSchema, stamp: directoryStampSchema });
export const transactionTargetSchema = z.strictObject({
  path: relativePathSchema,
  before: fileStampSchema,
  parent: directoryStampSchema,
  after: digestSchema.nullable(),
});
export type DirectoryTarget = z.infer<typeof directoryTargetSchema>;
export type TransactionTarget = z.infer<typeof transactionTargetSchema>;
export interface TransactionChange extends TransactionTarget {
  original: FileSnapshot;
  bytes: Uint8Array | null;
}
export interface TransactionHooks {
  // Tests inject an interruption or I/O failure after a real mutation.
  changed?(index: number): void;
}
const journalEntrySchema = transactionTargetSchema.extend({
  backup: z.string().regex(/^before-\d+$/),
  temporary: z.string().regex(/^\.construct-promote-[a-f0-9-]{36}-\d+\.tmp$/),
});
const journalSchema = z.strictObject({
  version: z.literal(1),
  root: z.string(),
  ownerUid: z.number().int().nonnegative(),
  entries: z.array(journalEntrySchema).min(1).max(4096),
  directories: z.array(directoryTargetSchema).max(4096),
});
type JournalEntry = z.infer<typeof journalEntrySchema>;

export function fileStamp(file: FileSnapshot): FileStamp {
  return {
    sha256: file.revision,
    mode: file.mode,
    uid: file.uid,
    gid: file.gid,
    dev: String(file.dev),
    ino: String(file.ino),
    mtime: String(file.mtime),
    ctime: String(file.ctime),
  };
}
export function directoryStamp(directory: DirectoryHandle): DirectoryStamp {
  directory.assertAttached();
  const stat = fs.fstatSync(directory.fd, { bigint: true });
  return {
    mode: Number(stat.mode) & 0o7777,
    uid: Number(stat.uid),
    gid: Number(stat.gid),
    dev: String(stat.dev),
    ino: String(stat.ino),
  };
}
const equal = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
function conflict(relative: string, message: string): never {
  throw new CanvasInputError('PromotionConflict', relative, message, true);
}
function sameContent(file: FileSnapshot | undefined, before: FileStamp, sha256 = before.sha256) {
  return (
    file !== undefined &&
    file.revision === sha256 &&
    file.mode === before.mode &&
    file.uid === before.uid &&
    file.gid === before.gid
  );
}
export function verifiedTarget(tree: Worktree, target: TransactionTarget): FileSnapshot {
  const { directory, name } = tree.parent(target.path);
  try {
    const file = directory.read(name, true);
    if (!file || !equal(fileStamp(file), target.before) || !equal(directoryStamp(directory), target.parent))
      return conflict(target.path, 'Target bytes, permissions or parent changed since the reviewed plan');
    directory.assertWritable(file, name);
    return file;
  } finally {
    directory.close();
  }
}
function openPrivate(parent: DirectoryHandle, name: string) {
  const at = parent.child(name);
  let fd: number;
  try {
    fd = fs.openSync(at, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  const dir = new DirectoryHandle(fd, path.join(parent.absolute, name), name, parent.uid);
  try {
    const stat = directoryStamp(dir);
    if (stat.uid !== parent.uid || (stat.mode & 0o777) !== 0o700)
      return conflict(name, 'Invalid private promotion journal');
    return dir;
  } catch (error) {
    dir.close();
    throw error;
  }
}
function writePrivate(dir: DirectoryHandle, name: string, bytes: Uint8Array) {
  const temporary = dir.prepare(name, bytes, undefined, 0o600);
  try {
    dir.rename(temporary, name);
    dir.flush();
  } finally {
    dir.remove(temporary);
  }
}
function removePrivate(parent: DirectoryHandle, name: string) {
  const dir = openPrivate(parent, name);
  if (!dir) return;
  try {
    for (const entry of dir.entries()) {
      if (!entry.isFile()) return conflict(name, 'Unexpected private journal entry');
      dir.remove(entry.name);
    }
    dir.flush();
  } finally {
    dir.close();
  }
  fs.rmdirSync(parent.child(name));
  parent.flush();
}
function manifest(dir: DirectoryHandle, tree: WorktreeIdentity) {
  const file = dir.read('manifest.json');
  const data = journalSchema.parse(JSON.parse(sourceText(file!.bytes, 'manifest.json')));
  if (
    data.root !== tree.root ||
    data.ownerUid !== tree.ownerUid ||
    new Set(data.entries.map((e) => e.path)).size !== data.entries.length ||
    new Set(data.entries.map((e) => e.temporary)).size !== data.entries.length
  )
    return conflict(tree.root, 'Journal identity or entries do not match this worktree');
  for (const entry of data.entries) safePath(entry.path);
  for (const dir of data.directories) safePath(dir.path);
  return data;
}
// Writes and restores use explicit recorded same-directory temporary names;
// recovery can remove an interrupted write's temporary without guessing.
function replace(directory: DirectoryHandle, name: string, temporary: string, bytes: Uint8Array, mode: FileStamp) {
  const fd = fs.openSync(
    directory.child(temporary),
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW,
    mode.mode,
  );
  try {
    const stat = fs.fstatSync(fd);
    if (stat.uid !== mode.uid || stat.gid !== mode.gid) fs.fchownSync(fd, mode.uid, mode.gid);
    fs.fchmodSync(fd, mode.mode);
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  directory.rename(temporary, name);
  directory.flush();
}
function currentEntry(tree: Worktree, entry: JournalEntry) {
  const { directory, name } = tree.parent(entry.path);
  try {
    if (!equal(directoryStamp(directory), entry.parent))
      return conflict(entry.path, 'Journal target parent changed; retain journal, do not overwrite unrelated edits');
    const current = directory.read(name, true);
    if (
      !sameContent(current, entry.before) &&
      !(entry.after === null ? current === undefined : sameContent(current, entry.before, entry.after))
    )
      return conflict(entry.path, 'Journal target contains an unrelated edit; manual recovery required');
    directory.assertWritable(current, name);
    return current;
  } finally {
    directory.close();
  }
}
function removeEmptyDirectories(tree: Worktree, directories: DirectoryTarget[]) {
  // Delete only the reviewed empty directory identities. If a new unrelated
  // file arrives after commit, leave its directory alone.
  for (const target of [...directories].sort((a, b) => b.path.split('/').length - a.path.split('/').length)) {
    const dir = tree.directory(target.path, true);
    if (!dir) continue;
    try {
      if (!equal(directoryStamp(dir), target.stamp) || dir.entries().length) continue;
      const { directory: parent, name } = tree.parent(target.path);
      try {
        parent.assertWritable();
        fs.rmdirSync(parent.child(name));
        parent.flush();
      } catch (error) {
        if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      } finally {
        parent.close();
      }
    } finally {
      dir.close();
    }
  }
}
function recover(tree: Worktree, state: DirectoryHandle, name: string) {
  const dir = openPrivate(state, name);
  if (!dir) return;
  let committed = false;
  try {
    const data = manifest(dir, tree);
    const marker = dir.read('committed', true);
    if (marker) {
      if (sourceText(marker.bytes, 'committed') !== 'committed\n') return conflict(name, 'Invalid commit marker');
      dir.flush();
      committed = true;
      removeEmptyDirectories(tree, data.directories);
    } else {
      // Validate ALL current targets and backup hashes before restoring any.
      const backups = data.entries.map((entry) => {
        const original = dir.read(entry.backup)!;
        if (original.revision !== entry.before.sha256) return conflict(entry.path, 'Corrupt durable backup');
        return { entry, bytes: original.bytes, current: currentEntry(tree, entry) };
      });
      for (const { entry, bytes, current } of backups) {
        const { directory, name: target } = tree.parent(entry.path);
        try {
          directory.remove(entry.temporary);
          if (!sameContent(current, entry.before)) replace(directory, target, entry.temporary, bytes, entry.before);
          directory.flush();
          if (!sameContent(directory.read(target), entry.before))
            return conflict(entry.path, 'Restoration did not settle');
        } finally {
          directory.close();
        }
      }
    }
  } finally {
    dir.close();
  }
  // Retire the whole completed journal atomically before deleting any
  // record within it. A crash during cleanup cannot hide its manifest.
  const retired = `${name}-retired-${crypto.randomUUID()}`;
  state.rename(name, retired);
  state.flush();
  removePrivate(state, retired);
  return committed ? ('committed' as const) : ('rolledback' as const);
}
export function recoverPromotion(tree: WorktreeIdentity, state: DirectoryHandle, key: string) {
  const name = `${key}.promotion`;
  const journal = openPrivate(state, name);
  if (journal) {
    journal.close();
    const selected = Worktree.select(tree.root);
    try {
      if (selected.root !== tree.root || selected.ownerUid !== tree.ownerUid)
        return conflict(tree.root, 'Recovery worktree identity changed');
      recover(selected, state, name);
    } finally {
      selected.close();
    }
  }
  // Staging directories are owner-private and contain no admitted changes.
  for (const entry of state.entries())
    if (
      entry.isDirectory() &&
      (entry.name.startsWith(`${key}.promotion-staging-`) || entry.name.startsWith(`${key}.promotion-retired-`))
    )
      removePrivate(state, entry.name);
}
export function commitPromotion(
  tree: Worktree,
  state: DirectoryHandle,
  key: string,
  changes: TransactionChange[],
  directories: DirectoryTarget[],
  hooks: TransactionHooks = {},
) {
  const id = crypto.randomUUID(),
    name = `${key}.promotion`,
    staging = `${key}.promotion-staging-${id}`;
  const data = journalSchema.parse({
    version: 1,
    root: tree.root,
    ownerUid: tree.ownerUid,
    entries: changes.map((c, i) => ({
      path: c.path,
      before: c.before,
      parent: c.parent,
      after: c.after,
      backup: `before-${i}`,
      temporary: `.construct-promote-${id}-${i}.tmp`,
    })),
    directories,
  });
  for (const change of changes) {
    if (
      !equal(fileStamp(verifiedTarget(tree, change)), fileStamp(change.original)) ||
      (change.bytes === null ? null : hashBytes(change.bytes)) !== change.after
    )
      return conflict(change.path, 'Unverified transaction bytes');
  }
  fs.mkdirSync(state.child(staging), { mode: 0o700 });
  const draft = openPrivate(state, staging)!;
  let durable = false,
    committed = false;
  try {
    try {
      for (let i = 0; i < changes.length; i++) writePrivate(draft, data.entries[i]!.backup, changes[i]!.original.bytes);
      writePrivate(draft, 'manifest.json', Buffer.from(`${canonicalJson(data)}\n`));
      draft.flush();
    } finally {
      draft.close();
    }
    state.rename(staging, name);
    durable = true;
    state.flush();
    // All reads/writes are still inside the original worktree flock.
    for (let i = 0; i < changes.length; i++) {
      const change = changes[i]!,
        entry = data.entries[i]!;
      const { directory, name: target } = tree.parent(change.path);
      try {
        const before = directory.read(target, true);
        if (!before || !equal(fileStamp(before), change.before) || !equal(directoryStamp(directory), change.parent))
          return conflict(change.path, 'Target changed after durable journal preparation');
        directory.assertWritable(before, target);
        if (change.bytes === null) directory.remove(target);
        else if (change.after !== change.before.sha256)
          replace(directory, target, entry.temporary, change.bytes, change.before);
        directory.flush();
        const after = directory.read(target, true);
        if (change.after === null ? after !== undefined : !sameContent(after, change.before, change.after))
          return conflict(change.path, 'Mutation did not persist expected contents');
      } finally {
        directory.close();
      }
      hooks.changed?.(i);
    }
    const journal = openPrivate(state, name)!;
    try {
      writePrivate(journal, 'committed', Buffer.from('committed\n'));
      committed = true;
    } finally {
      journal.close();
    }
    recover(tree, state, name);
    durable = false;
  } catch (error) {
    if (durable) committed = recover(tree, state, name) === 'committed' || committed;
    if (!committed) throw error;
    // A committed marker is authoritative; recovery never rolls a winner back.
  } finally {
    removePrivate(state, staging);
  }
}
