import { access, mkdir, writeFile } from 'node:fs/promises';
import { CONSERVATION } from './config.mjs';
import { fetchLayer } from './fetch-layer.mjs';
import { prepareConservation } from './build.mjs';

const file = new URL('../cache/conservation.json', import.meta.url);
try {
  const parcels = await fetchLayer('conservation', CONSERVATION);
  const land = await prepareConservation(parcels);
  if (land.length < 500) throw new Error(`only ${land.length} areas after merging`);
  const json = JSON.stringify(land);
  await mkdir(new URL('./', file), { recursive: true });
  await writeFile(file, json);
  console.log(`conservation: ${parcels.length} parcels merged into ${land.length} areas, ${(json.length / 1e6).toFixed(1)} MB`);
} catch (err) {
  // Boundaries change slowly, so an older copy is fine. No copy at all is not.
  await access(file).catch(() => { throw err; });
  console.warn(`::warning::Using an older copy of conservation land: ${err.message}`);
}
