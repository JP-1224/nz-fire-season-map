// Slow-changing layers, refreshed weekly: conservation land and place names.
import { access, mkdir, writeFile } from 'node:fs/promises';
import { CONSERVATION, PLACES, PLACES_CACHE } from './config.mjs';
import { fetchLayer } from './fetch-layer.mjs';
import { prepareConservation, preparePlaces } from './build.mjs';

const cache = new URL('../cache/', import.meta.url);
await mkdir(cache, { recursive: true });

async function refresh(name, layer, prepare, minimum) {
  const file = new URL(`${name}.json`, cache);
  try {
    const raw = await fetchLayer(name, layer);
    const ready = await prepare(raw);
    if (ready.length < minimum) throw new Error(`${name}: only ${ready.length} left after processing`);
    const json = JSON.stringify(ready);
    await writeFile(file, json);
    console.log(`${name}: ${raw.length} records became ${ready.length}, ${(json.length / 1e6).toFixed(1)} MB`);
  } catch (err) {
    // An older copy is fine. No copy at all is not.
    await access(file).catch(() => { throw err; });
    console.warn(`::warning::Using an older copy of ${name}: ${err.message}`);
  }
}

await refresh('conservation', CONSERVATION, prepareConservation, 500);
await refresh(PLACES_CACHE, PLACES, preparePlaces, 2000);
