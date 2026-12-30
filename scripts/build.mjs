import mapshaper from 'mapshaper';
import { SIMPLIFY_METRES } from './config.mjs';
import { ACTIVITIES, DATA_VERSION, SEASONS, bansFires, bansFireworks, plainName } from '../site/logic.js';

const text = (v) => (v == null ? null
  : String(v).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() || null);

// The Chathams sit past 180 degrees. Shift them so the map is continuous.
const shift = (c) => (typeof c[0] === 'number' ? [c[0] < 0 ? c[0] + 360 : c[0], c[1]] : c.map(shift));

const season = (v) => {
  const s = text(v);
  if (SEASONS[s]) return s;
  console.warn(`Unrecognised season "${s}", shown as Unknown`);
  return 'Unknown';
};

const shape = {
  zones: (p) => ({ name: text(p.Zone_) ?? text(p.Name) ?? 'Unnamed zone', district: text(p.District),
    season: season(p.SEASON), updated: p.LAST_UPDATED }),
  temporary: (p) => ({ name: text(p.RestrictionID) ?? 'Temporary zone', season: season(p.SEASON),
    start: p.STARTDATE, end: p.ENDDATE }),
  bans: (p) => ({ name: text(p.ZoneName) ?? 'Unnamed area', district: text(p.FENZDistrictName), comment: text(p.Comment),
    start: p.StatusStartTime, end: p.StatusEndTime,
    banned: Object.keys(ACTIVITIES).filter((k) => p[k] === 0),
    unstated: Object.keys(ACTIVITIES).filter((k) => p[k] !== 0 && p[k] !== 1) }),
};

const collection = (features) => JSON.stringify({ type: 'FeatureCollection', features });

async function run(features, commands, out, extra = {}) {
  const input = { 'in.json': collection(features), ...extra };
  const result = await mapshaper.applyCommands(`-i in.json ${commands} -o ${out}`, input);
  return JSON.parse(Object.values(result)[0]);
}

// Simplify and measure before shifting: mapshaper only treats coordinates as degrees,
// and the interval as metres, while longitudes are within 180.
const simplify = async (features) => (await run(features,
  `snap -simplify interval=${SIMPLIFY_METRES} keep-shapes`, 'out.json format=geojson precision=0.00001')).features;

export async function toTopology(simple) {
  const shifted = simple.map((f) => ({ ...f,
    geometry: { ...f.geometry, coordinates: shift(f.geometry.coordinates) } }));
  return run(shifted, '-rename-layers areas', 'out.json format=topojson quantization=200000');
}

/** Merges DOC's thousands of overlapping parcels and drops specks. Slow, so it runs weekly. */
export async function prepareConservation(features) {
  const usable = features.filter((f) => f.geometry?.coordinates?.length)
    .map((f) => ({ type: 'Feature', properties: {}, geometry: f.geometry }));
  const merged = await run(usable, 'snap -dissolve2 -simplify interval=100 -explode -filter "this.area > 50000"',
    'out.json format=geojson precision=0.0001');
  return (merged.features ?? merged.geometries.map((geometry) => ({ type: 'Feature', geometry })))
    .map((f) => ({ type: 'Feature', properties: {}, geometry: f.geometry }));
}

/** Suburbs, localities and the towns they belong to, as [name, area, lat, lon]. */
export async function preparePlaces(features) {
  const usable = features.filter((f) => f.geometry?.coordinates?.length && text(f.properties.name));
  const inner = (await run(usable, '-points inner', 'out.json format=geojson precision=0.0001')).features;
  const places = [], towns = [];
  const split = (district) => (district ?? '').split(',').map((d) => d.trim());
  for (const { geometry, properties: p } of inner) {
    if (!geometry) continue;
    const [lon, lat] = geometry.coordinates;
    const name = text(p.name), town = text(p.major_name), district = text(p.territorial_authority);
    places.push([name, [...new Set([town, district])].filter((v) => v && v !== name).join(', '), lat, lon]);
    if (!town) continue;
    // One town can straddle councils ("Auckland" and "Auckland, Waikato District"), so join groups that share one.
    const mine = towns.filter((t) => t.town === town && split(district).some((d) => t.districts.has(d)));
    const joined = { town, districts: new Set([...mine.flatMap((t) => [...t.districts]), ...split(district)]),
      members: [...mine.flatMap((t) => t.members), [lat, lon, plainName(name)]] };
    towns.splice(0, towns.length, ...towns.filter((t) => !mine.includes(t)), joined);
  }
  // A town such as Hamilton has no suburb of the same name, so use its central suburb, or else its most central one.
  for (const { town, districts, members } of towns) {
    const plain = plainName(town);
    if (members.some((m) => m[2] === plain)) continue;
    const centres = [`${plain} central`, `${plain} city centre`, `${plain.split(' ').at(-1)} central`];
    const mean = (i) => members.reduce((sum, m) => sum + m[i], 0) / members.length;
    const [mLat, mLon] = [mean(0), mean(1)];
    const [lat, lon] = centres.map((c) => members.find((m) => m[2] === c)).find(Boolean)
      ?? members.toSorted((a, b) => Math.hypot(a[0] - mLat, a[1] - mLon) - Math.hypot(b[0] - mLat, b[1] - mLon))[0];
    places.push([town, [...districts].filter((d) => d && d !== town).join(', '), lat, lon]);
  }
  return places.sort((a, b) => a[0].localeCompare(b[0], 'en'));
}

/** Conservation land that would otherwise show as Open. */
async function conservationInOpenZones(conservation, zones) {
  const open = zones.filter((f) => f.properties.season === 'Open');
  if (!conservation.length || !open.length) return [];
  const cut = await run(conservation, '-clip open.json -explode -filter "this.area > 50000"',
    'out.json format=geojson precision=0.00001', { 'open.json': collection(open) });
  return (cut.features ?? cut.geometries.map((geometry) => ({ geometry })))
    .map((f) => ({ type: 'Feature', properties: { season: 'Restricted' }, geometry: f.geometry }));
}

async function landArea(features) {
  if (!features.length) return 0;
  const rows = await run(features, 'snap -dissolve2 -each "a=this.area"', 'out.json format=json');
  return rows.reduce((sum, r) => sum + r.a, 0);
}

export async function build(raw, now = Date.now()) {
  const out = { version: DATA_VERSION, generatedAt: now, builtAt: now, unmapped: [] };
  const clean = {};
  const simple = {};
  for (const [name, convert] of Object.entries(shape)) {
    const active = name === 'bans' ? raw.bans.filter((f) => f.properties.Section52 === 1) : raw[name];
    clean[name] = [];
    for (const f of active) {
      const properties = convert(f.properties);
      if (!f.geometry?.coordinates?.length) { out.unmapped.push({ layer: name, ...properties }); continue; }
      clean[name].push({ type: 'Feature', properties,
        geometry: { type: f.geometry.type, coordinates: f.geometry.coordinates } });
    }
    simple[name] = clean[name].length ? await simplify(clean[name]) : [];
    out[name] = simple[name].length ? await toTopology(simple[name]) : null;
  }
  const reserves = await conservationInOpenZones(raw.conservation, simple.zones);
  out.conservation = reserves.length ? await toTopology(reserves) : null;
  if (out.unmapped.length) console.warn(`${out.unmapped.length} records have no shape`);

  const total = await landArea(clean.zones);
  const share = async (features) => (total ? (100 * await landArea(features)) / total : 0);
  out.landShare = {};
  for (const s of new Set(clean.zones.map((f) => f.properties.season))) {
    out.landShare[s] = await share(clean.zones.filter((f) => f.properties.season === s));
  }
  const reserved = await share(reserves);
  if (reserved) {
    out.landShare.Open = Math.max(0, out.landShare.Open - reserved);
    out.landShare.Restricted = (out.landShare.Restricted ?? 0) + reserved;
  }
  return out;
}

/** The headline facts, small enough to check every minute. `builtAt` says which data.json it belongs to. */
export function liveSummary(data) {
  const bans = [...(data.bans?.objects.areas.geometries.map((g) => g.properties) ?? []), ...data.unmapped.filter((u) => u.layer === 'bans')];
  return { version: data.version, builtAt: data.builtAt, generatedAt: data.generatedAt, ...(data.demo && { demo: true }), landShare: data.landShare,
    bans: bans.map((b) => ({ name: b.name, start: b.start, end: b.end, fires: bansFires(b), fireworks: bansFireworks(b) })) };
}

/** A small, diffable record of every status, committed when it changes. */
export function statusLog(data, previous, now = Date.now()) {
  const props = (topo) => (topo ? topo.objects.areas.geometries.map((g) => g.properties) : []);
  const sorted = (entries) => Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b, 'en')));
  const zones = sorted(props(data.zones).map((p) => [`${p.district}/${p.name}`, p.season]));
  const bans = sorted(props(data.bans).map((p) => [`${p.district ?? '-'}/${p.name}`, p.banned.join(', ')]));
  const changed = JSON.stringify([zones, bans]) !== JSON.stringify([previous?.zones, previous?.bans]);
  // GitHub pauses schedules on public repos after 60 days without activity, so refresh monthly regardless.
  const due = !previous || now - Date.parse(previous.recorded) > 30 * 86_400_000;
  return changed || due ? { recorded: new Date(now).toISOString(), zones, bans } : null;
}
