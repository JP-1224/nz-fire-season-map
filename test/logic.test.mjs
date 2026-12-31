import test from 'node:test';
import assert from 'node:assert/strict';
import { feature } from 'topojson-client';
import { findPlaces, freshness, readCoordinates, writeLL, sameAddress, inForce, lookup } from '../site/logic.js';
import { compass, readWeather, turn } from '../site/conditions.js';
import { fetchLayer } from '../scripts/fetch-layer.mjs';
import { build, liveSummary, prepareConservation, preparePlaces, statusLog } from '../scripts/build.mjs';
import { signature } from '../scripts/quick-check.mjs';
import { readVersion } from '../scripts/version.mjs';
import { powerAreas } from '../scripts/make-power-areas.mjs';
import { readFileSync } from 'node:fs';
import { COMPANIES, companyAt, companyFor } from '../site/power.js';

const box = (x, y, w = 1) => ({ type: 'Polygon', coordinates: [[[x, y], [x, y + w], [x + w, y + w], [x + w, y], [x, y]]] });
const ban = (properties, geometry) => ({ properties: { name: 'b', banned: [], ...properties }, geometry });
const NOW = 1_000_000;
const layers = (extra = {}) => ({ temporary: [], bans: [], conservation: [],
  zones: [{ properties: { season: 'Open' }, geometry: box(174, -38) }, { properties: { season: 'Prohibited' }, geometry: box(175, -38) }], ...extra });

test('a point gets its zone, and the sea gets nothing', () => {
  assert.equal(lookup(layers(), -37.5, 174.5, NOW).season, 'Open');
  const sea = lookup(layers(), -30, 160, NOW);
  assert.deepEqual([sea.found, sea.season], [false, 'Unknown']);
});
test('a ban or temporary zone overrides an open season', () => {
  const r = lookup(layers({ bans: [ban({ banned: ['Bonfire', 'Fireworks'] }, box(174, -38))],
    temporary: [{ properties: { season: 'Prohibited' }, geometry: box(174, -38) }] }), -37.5, 174.5, NOW);
  assert.deepEqual([r.season, r.fireBan, r.fireworksBan], ['Prohibited', true, true]);
});
test('a fireworks-only ban is not a fire ban', () => {
  const r = lookup(layers({ bans: [ban({ banned: ['Fireworks'] }, box(174, -38))] }), -37.5, 174.5, NOW);
  assert.deepEqual([r.fireBan, r.fireworksBan], [false, true]);
});
test('bans and zones only count between their dates', () => {
  assert.equal(inForce({ start: null, end: null }, NOW), true);
  assert.equal(inForce({ start: NOW + 1, end: null }, NOW), false);
  assert.equal(inForce({ start: null, end: NOW - 1 }, NOW), false);
});
test('warns close to a boundary only', () => {
  assert.equal(lookup(layers(), -37.5, 174.999, NOW).nearEdge, true);
  assert.equal(lookup(layers(), -37.5, 174.5, NOW).nearEdge, false);
});
test('old, missing or broken timestamps hide the data', () => {
  const h = 3_600_000;
  assert.deepEqual([1, 3, 7].map((n) => freshness(0, n * h)), ['fresh', 'late', 'stale']);
  assert.equal(freshness(undefined, h), 'stale');
});

const reply = (body) => ({ ok: true, json: async () => body });
const LAYER = { url: 'https://x', fields: ['OBJECTID', 'A'], minimum: 1 };
const server = (features) => async (url) => reply(url.includes('returnIdsOnly') ? { objectIds: [1, 2] } : { features });
const opts = (fetchFn) => ({ fetchFn, retryMs: 0 });
test('download is all or nothing', async () => {
  const f = (id) => ({ properties: { OBJECTID: id, A: 1 } });
  assert.equal((await fetchLayer('t', LAYER, opts(server([f(1), f(2)])))).length, 2);
  await assert.rejects(fetchLayer('t', LAYER, opts(server([f(1)]))), /missing/);
  await assert.rejects(fetchLayer('t', LAYER, opts(async () => reply({ error: { message: 'nope' } }))), /nope/);
  await assert.rejects(fetchLayer('t', { ...LAYER, minimum: 3 }, opts(server([]))), /expected 3/);
});
test('a layer with generated IDs is checked by count', async () => {
  const whole = { ...LAYER, fields: ['A'], whole: true };
  const f = { properties: { A: 1 } };
  assert.equal((await fetchLayer('t', whole, opts(server([f, f])))).length, 2);
  await assert.rejects(fetchLayer('t', whole, opts(server([f]))), /1 of 2 records missing/);
});

const raw = () => ({
  zones: [
    { type: 'Feature', properties: { Zone_: 'A', District: 'D', SEASON: 'Open', UPDATED_BY: 'STAFF.NAME' }, geometry: box(174, -38) },
    { type: 'Feature', properties: { Zone_: 'Chathams', District: 'D', SEASON: 'Mystery' }, geometry: box(-177, -44) },
  ],
  temporary: [],
  conservation: [],
  bans: [
    { type: 'Feature', properties: { Section52: 1, ZoneName: 'B', Fireworks: 0, Bonfire: 1, Comment: '<p>Hi&nbsp;there</p>' }, geometry: box(174, -38) },
    { type: 'Feature', properties: { Section52: 1, ZoneName: 'No shape', Fireworks: 0 }, geometry: null },
  ],
});
test('build keeps named fields, shifts the Chathams and never guesses a season', async () => {
  const d = await build(raw(), NOW);
  const zones = d.zones.objects.areas.geometries.map((g) => g.properties);
  assert.deepEqual(zones.map((z) => z.season), ['Open', 'Unknown']);
  assert.ok(!JSON.stringify(d).includes('STAFF.NAME'));
  const areas = feature(d.zones, d.zones.objects.areas).features;
  const xs = areas[1].geometry.coordinates.flat(Infinity).filter((n) => n > 0);
  assert.ok(Math.abs(Math.min(...xs) - 183) < 0.001 && Math.abs(Math.max(...xs) - 184) < 0.001, 'Chathams kept their shape');
  const b = d.bans.objects.areas.geometries[0].properties;
  assert.deepEqual([b.banned, b.comment], [['Fireworks'], 'Hi there']);
  assert.equal(d.unmapped[0].name, 'No shape');
  const total = Object.values(d.landShare).reduce((a, c) => a + c, 0);
  assert.ok(Math.abs(total - 100) < 0.5, `shares add to ${total}`);
});
test('status log changes only when a status does, or monthly', async () => {
  const d = await build(raw(), NOW);
  const first = statusLog(d, null, NOW);
  assert.equal(first.zones['D/A'], 'Open');
  assert.equal(statusLog(d, first, NOW + 1), null);
  assert.ok(statusLog(d, first, NOW + 31 * 86_400_000));
});

test('simplification is in metres even with the Chathams present', async () => {
  const r = raw();
  const ring = Array.from({ length: 721 }, (_, i) => [174 + 0.2 * Math.cos(i * Math.PI / 360), -38 + 0.2 * Math.sin(i * Math.PI / 360)]);
  ring[720] = ring[0];
  r.zones[0].geometry = { type: 'Polygon', coordinates: [ring] };
  const d = await build(r, NOW);
  const points = feature(d.zones, d.zones.objects.areas).features[0].geometry.coordinates[0];
  assert.ok(points.length > 20 && points.length < 400, `${points.length} points`);
});

test('conservation land turns open land restricted, and never softens a prohibited zone', async () => {
  const r = raw();
  r.zones[1] = { type: 'Feature', properties: { Zone_: 'P', District: 'D', SEASON: 'Prohibited' }, geometry: box(175, -38) };
  // Two overlapping parcels across the boundary between the open and prohibited zones
  r.conservation = await prepareConservation([box(174.5, -37.8, 0.6), box(174.6, -37.7, 0.6)]
    .map((geometry) => ({ type: 'Feature', properties: { OBJECTID: 1 }, geometry })));
  const d = await build(r, NOW);
  const areas = (t) => (t ? feature(t, t.objects.areas).features : []);
  const built = { zones: areas(d.zones), temporary: [], bans: [], conservation: areas(d.conservation) };
  const season = (lon) => lookup(built, -37.5, lon, NOW).season;
  assert.deepEqual([174.2, 174.8, 175.05].map(season), ['Open', 'Restricted', 'Prohibited']);
  const { Open, Restricted, Prohibited } = d.landShare;
  assert.ok(Restricted > 5 && Math.abs(Open + Restricted + Prohibited - 100) < 0.5, JSON.stringify(d.landShare));
});

test('place search handles macrons, qualifiers, duplicates and towns', async () => {
  const f = (name, major_name, territorial_authority, x, y) => ({ type: 'Feature', properties: { name, major_name, territorial_authority }, geometry: box(x, y, 0.1) });
  const places = await preparePlaces([f('Pukekohe', 'Pukekohe', 'Auckland', 174.9, -37.2), f('Taupō', 'Taupō', 'Taupō District', 176, -38.7),
    f('Glenbrook', null, 'Auckland', 174.7, -37.2), f('Glenbrook', null, 'Mackenzie District', 170, -44.4),
    f('Hillcrest', 'Hamilton', 'Hamilton City', 175.3, -37.8), f('Chartwell', 'Hamilton', 'Hamilton City', 175.2, -37.7)]);
  const n = (q) => findPlaces(places, q).length;
  assert.deepEqual(['pukekohe', 'Pukekohe, Auckland', 'taupo', 'glenbrook', 'Glenbrook, Mackenzie', 'Hamilton', '12 Main St', ''].map(n), [1, 1, 1, 2, 1, 1, 0, 0]);
  const [, , lat, lon] = findPlaces(places, 'pukekohe')[0];
  assert.ok(lat > -37.2 && lat < -37.1 && lon > 174.9 && lon < 175);
});

test('weather is summarised, wind direction flips correctly, and gaps are not called zero rain', () => {
  const now = 1_800_000_000_000, H = 3_600_000;
  const time = Array.from({ length: 200 }, (_, i) => (now - 175 * H + i * H) / 1000);
  const reply = { current: { time: now / 1000, temperature_2m: 25, relative_humidity_2m: 30, wind_speed_10m: 30, wind_direction_10m: 315, wind_gusts_10m: 50 },
    hourly: { time, precipitation: time.map(() => 0.5), wind_speed_10m: time.map(() => 30), wind_gusts_10m: time.map(() => 50),
      wind_direction_10m: time.map((t) => (t * 1000 >= now + 4 * H ? 200 : 315)) } };
  const w = readWeather(reply, now);
  assert.deepEqual([compass(w.from), compass(w.from + 180), compass(350), compass(-10)], ['northwest', 'southeast', 'north', 'north']);
  assert.deepEqual([w.rain24, w.rain7, (w.shift.t - now) / H], [12, 84, 4]);
  assert.equal(turn(350, 10), 20);
  reply.hourly.precipitation[170] = null;
  assert.equal(readWeather(reply, now).rain24, null);
  delete reply.current.wind_speed_10m;
  assert.throws(() => readWeather(reply, now));
});
test('address search rejects near misses', () => {
  const q = '1 Queen Street Auckland';
  assert.equal(sameAddress(q, '1, Ngātaringa Road, Vauxhall, Devonport, Auckland, 0624, New Zealand / Aotearoa'), false);
  assert.equal(sameAddress(q, '1, Queen Street, Auckland Central, Auckland, 1010, New Zealand / Aotearoa'), true);
  assert.equal(sameAddress(q, '10, Queen Street, Auckland Central, Auckland'), false);
  assert.equal(sameAddress('2/15 Seddon St Pukekohe', '15, Seddon Street, Pukekohe, Auckland'), true);
  assert.equal(sameAddress('Whangarei Heads Rd', 'Whangārei Heads Road, Parua Bay, Northland'), true);
});

test('reads dispatch-style and plain coordinates', () => {
  const near = (t, lat, lon) => { const p = readCoordinates(t); assert.ok(p && Math.abs(p.lat - lat) < 1e-5 && Math.abs(p.lon - lon) < 1e-5, `${t} gave ${JSON.stringify(p)}`); };
  const [lat, lon] = [-(37 + 46 / 60 + 49.08 / 3600), 175 + 15 / 60 + 7.2828 / 3600];
  for (const t of ['LL(175:15:07.2828,-37:46:49.0800)', ' ll( 175:15:07.2828 , -37:46:49.0800 ) ', 'LL(175:15:07.2828,-37:46:49.0800', '175:15:07.2828,-37:46:49.0800',
    `${lat}, ${lon}`, `${lon},${lat}`, `${lat} ${lon}`, `37°46'49.08"S, 175°15'7.2828"E`]) near(t, lat, lon);
  near('LL(-176:33:00,-43:57:00)', -43.95, -176.55);
  for (const t of ["38° 03.201'S 176° 27.280'E", "38° 03.201'S, 176° 27.280'E", "38°03.201'S176°27.280'E", '38° 03.201’ S 176° 27.280’ E', '38º 03.201′S 176º 27.280′E',
    "S38° 03.201' E176° 27.280'", 'S 38 03.201 E 176 27.280', '38 03.201 S 176 27.280 E', '-38 03.201 176 27.280', "176° 27.280'E 38° 03.201'S", `38°03'12.06"S 176°27'16.8"E`,
    `38°03'12.06''S 176°27'16.8''E`, '38° 03’ 12.06” S 176° 27’ 16.8” E', '−38.05335 176.454667', '- 38.05335, 176.454667', '- 38.05335 176.454667', '176.454667, - 38.05335', '176.454667 - 38.05335', '– 38 03.201 176 27.280', 'LL(176:27:16.8, - 38:03:12.06)', '38.05335S 176.454667E', '38.05335° S 176.454667° E']) near(t, -38.05335, 176.4546667);
  for (const t of ["38° 73.201'S 176° 27.280'E", "38° 03.201'N 176° 27.280'E", "38° 03.201'S 38° 03.201'S"]) assert.deepEqual(readCoordinates(t), { error: true }, t);
  for (const t of ['LL(175:15:07)', 'LL(-37:46:49.08,175:15:07.28)', 'LL(175:75:07,-37:46:49)', 'LL(0,0)', '51.5, -0.12', 'LL(garbage)']) assert.deepEqual(readCoordinates(t), { error: true }, t);
  for (const t of ['Pukekohe', '12 Main St', '15 Seddon Street, Pukekohe', 'Llandaff', 'LL Road', '1010', '12 34 56 78', '5 E', '027 123 4567']) assert.equal(readCoordinates(t), null, t);
});
test('quick check notices any change and refuses a bad reply', async () => {
  const L = { zones: { url: 'https://x/0', fields: ['OBJECTID', 'SEASON'], minimum: 2 } };
  const row = (OBJECTID, SEASON) => ({ attributes: { OBJECTID, SEASON } });
  const sign = (...replies) => signature(L, { fetchFn: async () => ({ ok: true, json: async () => replies.shift() }) });
  const base = await sign({ features: [row(1, 'Open'), row(2, 'Open')] });
  assert.equal(await sign({ features: [row(2, 'Open'), row(1, 'Open')] }), base, 'order does not matter');
  assert.equal(await sign({ features: [row(1, 'Open')], exceededTransferLimit: true }, { features: [row(2, 'Open')] }), base, 'pages are joined');
  assert.notEqual(await sign({ features: [row(1, 'Open'), row(2, 'Prohibited')] }), base);
  assert.notEqual(await sign({ features: [row(1, 'Open'), row(2, 'Open'), row(3, 'Open')] }), base);
  await assert.rejects(sign({ features: [row(1, 'Open')] }), /expected 2/);
  await assert.rejects(sign({ error: { message: 'nope' } }), /nope/);
  await assert.rejects(sign({ features: [], exceededTransferLimit: true }), /cut short/);
});
test('live summary carries the shares and every ban, mapped or not', async () => {
  const topo = { objects: { areas: { geometries: [{ properties: { name: 'A', banned: ['Fireworks'], start: null, end: 5 } }] } } };
  const s = liveSummary({ version: 2, builtAt: 1, generatedAt: 1, landShare: { Open: 100 }, bans: topo, unmapped: [{ layer: 'bans', name: 'B', banned: ['Bonfire'] }, { layer: 'zones', name: 'C' }] });
  assert.deepEqual(s.bans.map((b) => [b.name, b.fires, b.fireworks]), [['A', false, true], ['B', true, false]]);
});
test('a town uses its own locality or central suburb, once, even across councils', async () => {
  const f = (name, major_name, territorial_authority, x, y, w = 0.02) => ({ type: 'Feature', properties: { name, major_name, territorial_authority }, geometry: box(x, y, w) });
  const both = 'Auckland, Waikato District';
  const places = await preparePlaces([f('Pukekohe', 'Pukekohe', both, 174.89, -37.21), f('Patumāhoe', 'Pukekohe', 'Auckland', 174.82, -37.19), f('Kingseat', 'Pukekohe', 'Auckland', 174.8, -37.14),
    f('Hamilton Central', 'Hamilton', 'Hamilton City', 175.28, -37.79), f('Chartwell', 'Hamilton', 'Hamilton City', 175.2, -37.7), f('Rototuna', 'Hamilton', 'Hamilton City', 175.22, -37.72),
    f('Hutt Central', 'Lower Hutt', 'Lower Hutt City', 174.9, -41.21), f('Petone', 'Lower Hutt', 'Lower Hutt City', 174.87, -41.23),
    f('Auckland Central', 'Auckland', 'Auckland', 174.76, -36.85), f('Bombay', 'Auckland', both, 174.99, -37.19)]);
  for (const [q, x, y] of [['pukekohe', 174.89, -37.21], ['hamilton', 175.28, -37.79], ['lower hutt', 174.9, -41.21], ['auckland', 174.76, -36.85]]) {
    const found = findPlaces(places, q);
    assert.equal(found.length, 1, q);
    assert.ok(found[0][3] >= x && found[0][3] <= x + 0.02 && found[0][2] >= y && found[0][2] <= y + 0.02, `${q} is at ${found[0].slice(2)}`);
  }
});
test('each area name finds its one lines company', () => {
  const is = (v, want) => assert.equal(companyFor({ id: 3, name: v }), want, v);
  is('Auckland (Vector)', 'Vector'); is('Eastland (Eastland Network)', 'Firstlight Network'); is('Waipa (Waipa Networks)', 'Waipā Networks');
  is('King Country (The Lines Company)', 'The Lines Company'); is('Southland (The Power Company)', 'PowerNet'); is('Taranaki (Powerco)', 'Powerco');
  is('Ashburton (Electricity Ashburton)', 'EA Networks'); is('Waitaki (Network Waitaki)', 'Network Waitaki'); is('Wellington (Wellington Electricity)', 'Wellington Electricity');
  is('Marlborough (Marlborough Lines)', 'Marlborough Lines'); is('Otago (OtagoNet JV)', 'PowerNet'); is('Nowhere', null);
  for (const c of COMPANIES) { is(`Area (${c.name})`, c.name); assert.match(c.url, /^https:\/\//); }
});
test('areas of one company join up, and neighbours get different shades', async () => {
  const at = (name, x) => ({ type: 'Feature', properties: { name }, geometry: box(x, -38) });
  const t = await powerAreas({ features: [at('A (Vector)', 174), at('B (Vector)', 175), at('C (Powerco)', 176)] });
  const got = t.objects.areas.geometries.map((g) => g.properties);
  assert.deepEqual(got.map((g) => g.name).sort(), ['Powerco', 'Vector']);
  assert.notEqual(got[0].shade, got[1].shade);
  await assert.rejects(powerAreas({ features: [at('Mystery', 174)] }), /No single company/);
});
test('real places find their lines company, coast and close islands included', () => {
  const t = JSON.parse(readFileSync(new URL('../site/power-areas.json', import.meta.url), 'utf8'));
  const areas = feature(t, t.objects.areas).features;
  assert.deepEqual(areas.map((a) => a.properties.name).sort(), COMPANIES.map((c) => c.name).sort());
  const is = (lat, lon, name, near = false) => assert.deepEqual(companyAt(areas, [lon, lat]), name && { name, near }, `${lat}, ${lon}`);
  is(-37.2009, 174.901, 'Counties Energy'); is(-37.065, 174.943, 'Vector'); is(-38.008, 175.325, 'Waipā Networks');
  is(-41.273, 173.284, 'Network Tasman'); is(-42.117, 171.863, 'Westpower'); is(-46.412, 168.35, 'PowerNet');
  is(-46.6, 168.33, 'PowerNet', true); is(-36.42, 174.85, 'Vector', true); is(-37.58, 176.07, 'Powerco', true);
  is(-46.898, 168.128, null); is(-36.24, 175.47, null); // Stewart and Great Barrier have their own supply
});
test('the version is a short commit and its time, or nothing', () => {
  assert.deepEqual(readVersion(`d45890c${'0'.repeat(33)} 1798723272\n`), { commit: 'd45890c', at: 1798723272000 });
  for (const t of ['', 'fatal: not a git repository', 'd45890c 1798723272']) assert.equal(readVersion(t), null, t);
});
test('a point is written as LL() in decimal degrees and reads back the same', () => {
  const p = readCoordinates("38° 03.201'S 176° 27.280'E");
  assert.equal(writeLL(p.lat, p.lon), 'LL(176.454667,-38.053350)');
  assert.equal(writeLL(-43.95, 183.45), 'LL(-176.550000,-43.950000)');
  for (const [lat, lon] of [[-38.05335, 176.454667], [-43.95, -176.55]]) assert.deepEqual(readCoordinates(writeLL(lat, lon)), { lat, lon });
});
