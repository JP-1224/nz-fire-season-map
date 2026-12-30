// Makes site/power-areas.json from the Electricity Authority's network reporting regions (CC BY 4.0). Run by hand when
// they publish new ones:
//   https://www.ea.govt.nz/data-and-insights/datasets/wholesale/mapping-and-geospatial/network-region-shapefiles/
//   WGS84 > GeoJSON > WGS84_GeoJSON_NRR.zip, unzip it, then:  node scripts/make-power-areas.mjs <the .geojson or .json file>
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import mapshaper from 'mapshaper';
import { neighbors } from 'topojson-client';
import { COMPANIES, SHADES, companyFor } from '../site/power.js';
import { toTopology } from './build.mjs';

// Their own power supplies, with no lines company named in the data.
const NO_COMPANY = /^(Great Barrier|Little Barrier|Stewart) Island$/;

export async function powerAreas(collection) {
  const unknown = [];
  const features = collection.features.filter((f) => f.geometry?.coordinates?.length && !NO_COMPANY.test(f.properties.Region ?? '')).flatMap((f) => {
    const name = companyFor(f.properties);
    if (!name) unknown.push(JSON.stringify(f.properties));
    return name ? [{ type: 'Feature', properties: { name }, geometry: f.geometry }] : [];
  });
  if (unknown.length) throw new Error(`No single company for:\n${unknown.join('\n')}`);
  const out = await mapshaper.applyCommands('-i in.json snap -dissolve2 fields=name -simplify interval=150 keep-shapes -o out.json format=geojson precision=0.0001',
    { 'in.json': JSON.stringify({ type: 'FeatureCollection', features }) });
  const topo = await toTopology(JSON.parse(Object.values(out)[0]).features);
  const areas = topo.objects.areas.geometries;
  neighbors(areas).forEach((next, i) => { // the first shade no neighbour has yet
    const taken = new Set(next.map((n) => areas[n].properties.shade));
    areas[i].properties.shade = Math.max(0, SHADES.findIndex((_, s) => !taken.has(s)));
  });
  return topo;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const topo = await powerAreas(JSON.parse((await readFile(process.argv[2], 'utf8')).replace(/^\uFEFF/, '')));
  const text = JSON.stringify(topo);
  await writeFile(new URL('../site/power-areas.json', import.meta.url), text);
  const got = topo.objects.areas.geometries.map((g) => g.properties.name);
  console.log(`${got.length} companies, ${Math.round(text.length / 1000)} kB. Missing: ${COMPANIES.map((c) => c.name).filter((n) => !got.includes(n)).join(', ') || 'none'}`);
}
