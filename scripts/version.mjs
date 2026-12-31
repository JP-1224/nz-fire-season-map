import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { writeWhole } from './files.mjs';

const root = new URL('../', import.meta.url);

/** "d45890c... 1798723272" from git, as { commit, at }. Null if it isn't that. */
export function readVersion(line) {
  const m = /^([0-9a-f]{40,64}) (\d+)$/.exec(line.trim());
  return m && { commit: m[1].slice(0, 7), at: m[2] * 1000 };
}

/** Records which code this is, for the foot of the page. Never stops an update: without it the page just doesn't say. */
export async function writeVersion() {
  try {
    const version = readVersion(execFileSync('git', ['log', '-1', '--format=%H %ct'], { cwd: fileURLToPath(root), encoding: 'utf8' }));
    if (!version) return;
    await mkdir(new URL('site/data/', root), { recursive: true });
    await writeWhole(new URL('site/data/version.json', root), JSON.stringify(version));
  } catch (e) { console.log(`Version not recorded: ${e.message}`); }
}
