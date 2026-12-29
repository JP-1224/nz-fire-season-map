import mapshaper from 'mapshaper';
import { SIMPLIFY_METRES } from './config.mjs';
import { ACTIVITIES, SEASONS } from '../site/logic.js';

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

async function run(features, commands, out) {
  const input = { 'in.json': JSON.stringify({ type: 'FeatureCollection', features }) };
  const result = await mapshaper.applyCommands(`-i in.json ${commands} -o ${out}`, input);
  return JSON.parse(Object.values(result)[0]);
}

// Simplify and measure before shifting: mapshaper only treats coordinates as degrees,
// and the interval as metres, while longitudes are within 180.
async function toTopology(features) {
  const simple = await run(features, `snap -simplify interval=${SIMPLIFY_METRES} keep-shapes`,
    'out.json format=geojson precision=0.00001');
  const shifted = simple.features.map((f) => ({ ...f,
    geometry: { ...f.geometry, coordinates: shift(f.geometry.coordinates) } }));
  return run(shifted, '-rename-layers areas', 'out.json format=topojson quantization=200000');
}

async function landArea(features) {
  if (!features.length) return 0;
  const rows = await run(features, 'snap -dissolve2 -each "a=this.area"', 'out.json format=json');
  return rows.reduce((sum, r) => sum + r.a, 0);
}

export async function build(raw, now = Date.now()) {
  const out = { version: 1, generatedAt: now, unmapped: [] };
  const clean = {};
  for (const [name, convert] of Object.entries(shape)) {
    const active = name === 'bans' ? raw.bans.filter((f) => f.properties.Section52 === 1) : raw[name];
    clean[name] = [];
    for (const f of active) {
      const properties = convert(f.properties);
      if (!f.geometry?.coordinates?.length) { out.unmapped.push({ layer: name, ...properties }); continue; }
      clean[name].push({ type: 'Feature', properties,
        geometry: { type: f.geometry.type, coordinates: f.geometry.coordinates } });
    }
    out[name] = clean[name].length ? await toTopology(clean[name]) : null;
  }
  if (out.unmapped.length) console.warn(`${out.unmapped.length} records have no shape`);

  const total = await landArea(clean.zones);
  const share = async (features) => (total ? (100 * await landArea(features)) / total : 0);
  out.landShare = {};
  for (const s of new Set(clean.zones.map((f) => f.properties.season))) {
    out.landShare[s] = await share(clean.zones.filter((f) => f.properties.season === s));
  }
  return out;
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
