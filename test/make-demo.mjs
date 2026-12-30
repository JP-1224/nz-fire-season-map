// Fake statuses on a real coastline, for working on the page offline. The page labels it DEMO.
import { mkdir, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import mapshaper from 'mapshaper';
import { build, liveSummary } from '../scripts/build.mjs';

const world = readFileSync(new URL('../node_modules/world-atlas/countries-10m.json', import.meta.url));
const cells = [];
for (let x = 166; x < 179; x++) for (let y = -48; y < -34; y++) {
  cells.push({ type: 'Feature', properties: { x, y }, geometry: { type: 'Polygon', coordinates: [[[x, y], [x, y + 1], [x + 1, y + 1], [x + 1, y], [x, y]]] } });
}
const res = await mapshaper.applyCommands(
  '-i w.json -drop target=land -filter "name==\'New Zealand\'" -clip bbox=166,-48,179,-34 -o o.json format=geojson',
  { 'w.json': world });
const nz = Object.values(res)[0];
const cut = await mapshaper.applyCommands('-i c.json -clip n.json -o o.json format=geojson',
  { 'c.json': JSON.stringify({ type: 'FeatureCollection', features: cells }), 'n.json': nz });
const land = JSON.parse(Object.values(cut)[0]).features;
const seasonFor = ({ x, y }) => (x === 170 && y === -45 ? 'Defence' : y > -36 || (x >= 176 && y < -38) || (x >= 172 && y < -41 && y > -45) ? 'Prohibited' : (x + y) % 3 ? 'Restricted' : 'Open');
const zones = land.map((f, i) => ({ ...f, properties: { Zone_: `Demo zone ${i + 1}`, District: `Demo district ${1 + (i % 6)}`, SEASON: seasonFor(f.properties), LAST_UPDATED: Date.now() } }));
const allowed = { Bonfire: 1, Campfire: 1, Cultural_Cooking_Fire: 1, Pizza_Ovens: 1, Fire_Pits: 1, Gas_BBQ: 1, Charcoal_BBQ: 1, Incinerators: 1, Fire_Land_Management: 1, Hot_Works: 1, Machinery: 1, Vehicles: 1, Fireworks: 1 };
const bans = land.filter((f) => f.properties.x >= 172 && f.properties.y < -40).map((f, i) => ({ ...f, properties: { ...allowed, Section52: 1, Fireworks: 0, Bonfire: i ? 1 : 0, ZoneName: `Demo ban ${i + 1}`, Comment: 'Demo note: fireworks are banned in this made-up area.' } }));
bans.push({ ...land.find((f) => f.properties.x === 169 && f.properties.y === -45), properties: { ...allowed, Section52: 1, Campfire: 0, Bonfire: 0, ZoneName: 'Demo fire ban', Comment: 'Demo note.' } });
const data = { ...(await build({ zones, temporary: [], bans, conservation: [] })), demo: true };
await mkdir(new URL('../site/data/', import.meta.url), { recursive: true });
await writeFile(new URL('../site/data/data.json', import.meta.url), JSON.stringify(data));
await writeFile(new URL('../site/data/live.json', import.meta.url), JSON.stringify(liveSummary(data)));
console.log(`Demo data: ${zones.length} zones, ${bans.length} bans`);
