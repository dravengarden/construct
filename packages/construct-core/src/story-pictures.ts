// Files for the pictures of the story check. Names come from the Storybook
// that is checked, so nothing here follows one out of the directory.
import { randomUUID } from 'node:crypto';
import { mkdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export class PictureError extends Error {}

// Also refuses what another system reads as a path, so that names are portable.
function checkNames(names: readonly string[]) {
  const seen = new Map<string, string>();
  for (const name of names) {
    if (/[\p{Cc}/\\:]|^\./u.test(name) || Buffer.byteLength(name) > 255)
      throw new PictureError(`This story cannot name a picture: ${JSON.stringify(name)}`);
    // Some file systems do not tell case apart.
    const same = seen.get(name.toLowerCase());
    if (same) throw new PictureError(`Two renderings have the same picture: ${same}, ${name}`);
    seen.set(name.toLowerCase(), name);
  }
}

export type WritePicture = (name: string, png: Buffer) => Promise<void>;
// `names` are all that may be written. Pictures of an earlier run with these
// names are removed first, so that none passes for one of this run.
export async function openPictures(directory: string, names: readonly string[]): Promise<WritePicture> {
  checkNames(names);
  let root: string;
  try {
    await mkdir(directory, { recursive: true });
    root = await realpath(directory);
  } catch (error) {
    throw new PictureError(`Not a directory for pictures: ${directory} (${(error as Error).message})`);
  }
  const attempt = async (name: string, action: () => Promise<void>) => {
    try {
      await action();
    } catch (error) {
      throw new PictureError(`Cannot write the picture ${name}: ${(error as Error).message}`);
    }
  };
  // Neither rm nor rename follows a link that has the name of a picture.
  for (const name of names) await attempt(name, () => rm(join(root, name), { force: true }));
  return (name, png) =>
    attempt(name, async () => {
      if (!names.includes(name)) throw new Error('the name was not announced');
      const temporary = join(root, `.${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, png, { flag: 'wx' });
        await rename(temporary, join(root, name));
      } finally {
        await rm(temporary, { force: true });
      }
    });
}
