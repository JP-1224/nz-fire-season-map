import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { LAYERS, PLACES_CACHE } from './config.mjs';
import { fetchLayer } from './fetch-layer.mjs';
import { build, liveSummary, statusLog, toTopology } from './build.mjs';
import { writeWhole } from './files.mjs';
import { writeVersion } from './version.mjs';

const root = new URL('../', import.meta.url);
const started = Date.now(); // the data is at least this fresh
const raw = {};
for (const [name, layer] of Object.entries(LAYERS)) {
  raw[name] = await fetchLayer(name, layer); // any failure stops here, leaving the last good site up
  console.log(`${name}: ${raw[name].length} records`);
}
// Saved by update-reference.mjs. Without it, conservation land would wrongly show as Open, so stop.
raw.conservation = JSON.parse(await readFile(new URL('cache/conservation.json', root), 'utf8'));
if (!raw.conservation.length) throw new Error('conservation land is empty');
const data = await build(raw, started);
const json = JSON.stringify(data);
await mkdir(new URL('site/data/', root), { recursive: true });
await writeVersion();
await writeWhole(new URL('site/data/conservation.json', root), JSON.stringify(await toTopology(raw.conservation)));
await copyFile(new URL(`cache/${PLACES_CACHE}.json`, root), new URL('site/data/places.json', root));
await writeWhole(new URL('site/data/data.json', root), json);
await writeWhole(new URL('site/data/live.json', root), JSON.stringify(liveSummary(data))); // last: it points at data.json
console.log(`Wrote site/data/data.json, ${(json.length / 1e6).toFixed(2)} MB`);

console.log('Land share', JSON.stringify(data.landShare));
const logFile = new URL('status-log.json', root);
const previous = await readFile(logFile, 'utf8').then(JSON.parse, () => null);
const log = statusLog(data, previous, started);
if (log) await writeFile(logFile, `${JSON.stringify(log, null, 1)}\n`);
