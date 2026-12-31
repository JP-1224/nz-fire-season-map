// One pass of the live updater, for a server that runs it every couple of minutes (npm run watch).
// Asks FENZ whether anything has changed; downloads the shapes and rebuilds only if so, or every 30 minutes regardless.
// If FENZ can't be read it exits with an error and changes nothing, so the page's own age checks take over.
import { spawnSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { DATA_VERSION } from '../site/logic.js';
import { LAYERS, PLACES_CACHE } from './config.mjs';
import { writeWhole } from './files.mjs';
import { signature } from './quick-check.mjs';
import { writeVersion } from './version.mjs';

const root = new URL('../', import.meta.url);
const liveFile = new URL('site/data/live.json', root);
const seenFile = new URL('cache/signature.txt', root);
const WEEK = 7 * 86_400_000, HALF_HOUR = 30 * 60_000;
const run = (script) => {
  const r = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(new URL(script, import.meta.url))], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status || 1);
};
const age = (file) => stat(new URL(file, root)).then((s) => Date.now() - s.mtimeMs, () => Infinity);

await writeVersion(); // before asking FENZ, so it's right even when they can't be reached

if (Math.max(await age('cache/conservation.json'), await age(`cache/${PLACES_CACHE}.json`)) > WEEK) run('update-reference.mjs');

const started = Date.now(); // the answer is at least this fresh
const now = await signature(LAYERS);
const seen = await readFile(seenFile, 'utf8').catch(() => '');
const live = await readFile(liveFile, 'utf8').then(JSON.parse, () => null);
const built = live && await age('site/data/data.json') < Infinity;
if (built && !live.demo && live.version === DATA_VERSION && now === seen && started - live.builtAt < HALF_HOUR) {
  await writeWhole(liveFile, JSON.stringify({ ...live, generatedAt: started }));
  console.log('No change');
} else {
  run('update-data.mjs');
  await writeWhole(seenFile, now); // read before the build, so a change during it is picked up next time
  console.log(now === seen ? 'Rebuilt, half-hourly' : 'Rebuilt, something changed');
}
