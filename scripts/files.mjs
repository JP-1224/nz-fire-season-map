import { rename, writeFile } from 'node:fs/promises';

/** Writes beside the file then renames, so a visitor never downloads half of it. */
export async function writeWhole(url, text) {
  const part = new URL(`${url.href}.part`);
  await writeFile(part, text);
  await rename(part, url);
}
