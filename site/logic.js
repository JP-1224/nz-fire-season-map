// Shared by the page, the build script and the tests. No DOM in here.

// Raise this whenever data.json changes shape or meaning, so an older cached page refuses it.
export const DATA_VERSION = 2;

export const plainName = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const GENERIC = new Set(['street', 'st', 'road', 'rd', 'avenue', 'ave', 'drive', 'dr', 'lane', 'ln', 'place', 'pl', 'crescent', 'cres',
  'terrace', 'tce', 'highway', 'hwy', 'court', 'ct', 'close', 'cl', 'way', 'parade', 'pde', 'new', 'zealand', 'nz', 'unit', 'flat']);
/** The address service returns near misses. Every distinctive word typed must appear, and a house number must agree. */
export function sameAddress(query, found) {
  const have = plainName(found).split(' ');
  const words = plainName(query).split(' ').filter((w) => w && !GENERIC.has(w));
  const number = /^\s*(?:\d+\s*\/\s*)?(\d+)/.exec(query)?.[1];
  const foundNumber = /^\s*(\d+)/.exec(found)?.[1];
  return words.filter((w) => !/^\d+[a-z]?$/.test(w)).every((w) => have.includes(w)) && !(number && foundNumber && number !== foundNumber);
}

/** Exact place-name matches. "Pukekohe" and "Pukekohe, Auckland" both work. */
export function findPlaces(places, query) {
  const [first, ...rest] = query.split(',').map(plainName).filter((p) => p && p !== 'new zealand' && p !== 'nz');
  if (!first) return [];
  const hits = places.filter(([name, area]) => plainName(name) === first && rest.every((r) => plainName(area).includes(r)));
  return [...new Map(hits.map((h) => [`${h[0]}|${h[1]}`, h])).values()];
}

/** Phones and other maps use curly quotes and look-alike signs, and some put a space after the minus: "- 37.78". */
const plainMarks = (s) => s.replace(/[º˚]/g, '°').replace(/[\u2018\u2019′]/g, "'").replace(/[\u201c\u201d″]|''/g, '"').replace(/[−–]/g, '-').replace(/(^|[\s,;(:])-\s+(?=\d)/g, '$1-');

/** Two angles with no comma: split at the N/S/E/W letters, or halve the numbers. "38° 03.201'S 176° 27.280'E" */
function splitPair(s) {
  const lettered = /^([^NSEW]+[NSEW])\s*([^NSEW]+[NSEW])$/i.exec(s) ?? /^([NSEW][^NSEW]+)([NSEW][^NSEW]+)$/i.exec(s);
  if (lettered) return lettered.slice(1);
  const words = s.split(/\s+/);
  const half = words.length / 2;
  return half === 1 || (Number.isInteger(half) && half <= 3 && /^[+-]|°/.test(s)) ? [words.slice(0, half).join(' '), words.slice(half).join(' ')] : words;
}

const angle = (text) => {
  const s = text.trim().replace(/^([NSEW])\s*(.+)$/i, '$2$1'); // S38 03.201 is 38 03.201S
  const m = /^([+-]?)(\d+(?:\.\d+)?)(?:[:°\s]+(\d+(?:\.\d+)?))?(?:[:'′\s]+(\d+(?:\.\d+)?))?[°'"′″\s]*([NSEW]?)$/i.exec(s);
  if (!m || +(m[3] ?? 0) >= 60 || +(m[4] ?? 0) >= 60) return null;
  const size = +m[2] + (m[3] ?? 0) / 60 + (m[4] ?? 0) / 3600;
  return { value: m[1] === '-' || /[SW]/i.test(m[5]) ? -size : size, axis: /[NS]/i.test(m[5]) ? 'lat' : /[EW]/i.test(m[5]) ? 'lon' : null };
};
/**
 * Reads LL(175:15:07.2828,-37:46:49.0800), longitude first, and pairs such as "-37.78, 175.25" or
 * "38° 03.201'S 176° 27.280'E" in either order.
 * Returns null if the text isn't coordinates, { error } if it is but can't be used, otherwise { lat, lon }.
 */
export function readCoordinates(typed) {
  const text = plainMarks(typed);
  const wrapped = /^\s*LL\s*\(?(.*?)\)?\s*$/i.exec(text);
  const isLL = wrapped && /^\s*LL\s*[(\d+-]/i.test(text);
  const body = isLL ? wrapped[1] : text;
  if (!isLL && !/^[\d\s.,:;+\-°'"′″NSEW]+$/i.test(body)) return null;
  let parts = body.split(/[,;]/);
  if (parts.length === 1) parts = splitPair(body.trim());
  if (parts.length !== 2) return isLL ? { error: true } : null;
  const [a, b] = parts.map(angle);
  if (!a || !b) return isLL || parts.every((p) => /\d[:.]\d/.test(p)) ? { error: true } : null;
  const isLat = (v) => v.axis !== 'lon' && v.value <= -29 && v.value >= -53;
  const isLon = (v) => v.axis !== 'lat' && ((v.value >= 160 && v.value <= 185) || (v.value >= -180 && v.value <= -175));
  if (isLon(a) && isLat(b)) return { lat: b.value, lon: a.value };
  if (isLat(a) && isLon(b) && !isLL) return { lat: a.value, lon: b.value };
  return { error: true };
}

/** A point as LL(longitude,latitude) in decimal degrees, to about 10 cm. The Chathams go back to minus. */
export const writeLL = (lat, lon) => `LL(${(lon > 180 ? lon - 360 : lon).toFixed(6)},${lat.toFixed(6)})`;

export const SEASONS = {
  Prohibited: { rank: 4, colour: '#c5301f', label: 'Prohibited', meaning: 'Total ban on lighting fires in the open. FENZ exempts a few fire types.' },
  'Prohibition in Open Air': { rank: 4, colour: '#c5301f', label: 'Fires prohibited', meaning: 'FENZ has prohibited fires in the open here.' },
  Unknown: { rank: 3, colour: '#8b9296', label: 'Unknown', meaning: 'Status not available. Check with FENZ before lighting anything.' },
  Defence: { rank: 2, colour: '#8b9296', label: 'Defence area', meaning: 'FENZ marks this as Defence land and publishes no season for it.' },
  Restricted: { rank: 1, colour: '#f0b429', label: 'Restricted', meaning: 'You need a permit from FENZ for most open fires.' },
  Open: { rank: 0, colour: '#4a9a5a', label: 'Open', meaning: 'No FENZ permit needed, unless a separate ban applies.' },
};

export const ACTIVITIES = {
  Fireworks: 'fireworks', Bonfire: 'bonfires', Campfire: 'campfires', Cultural_Cooking_Fire: 'cultural cooking fires',
  Pizza_Ovens: 'pizza ovens and chimineas', Fire_Pits: 'fire pits and braziers', Gas_BBQ: 'gas BBQs and heaters',
  Charcoal_BBQ: 'charcoal BBQs and heaters', Incinerators: 'incinerators', Fire_Land_Management: 'land management fires',
  Hot_Works: 'hot works', Machinery: 'mowers, chainsaws and scrubcutters', Vehicles: 'tractors, 4WDs and motorbikes',
};
const NOT_FIRE = new Set(['Fireworks', 'Hot_Works', 'Machinery', 'Vehicles']);

export const bansFireworks = (ban) => ban.banned.includes('Fireworks');
export const bansFires = (ban) => ban.banned.some((k) => !NOT_FIRE.has(k));

export const inForce = (p, now) => (p.start == null || p.start <= now) && (p.end == null || now <= p.end);

const HOUR = 3_600_000;
/** fresh, late (warn) or stale (statuses must be hidden) */
export function freshness(generatedAt, now) {
  const age = now - generatedAt;
  return !(age <= 6 * HOUR) ? 'stale' : age > 2 * HOUR ? 'late' : 'fresh';
}

export const strictest = (seasons) => seasons.reduce(
  (a, b) => (a == null || SEASONS[b].rank > SEASONS[a].rank ? b : a), null) ?? 'Unknown';

function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inPolygon = (pt, rings) => inRing(pt, rings[0]) && !rings.slice(1).some((r) => inRing(pt, r));
export function contains(geometry, pt) {
  if (geometry?.type === 'Polygon') return inPolygon(pt, geometry.coordinates);
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates.some((p) => inPolygon(pt, p));
  return false;
}

export const wrapLon = (lon) => (lon < 0 ? lon + 360 : lon); // the Chathams

function at(layers, pt, now) {
  const hits = (list) => list.filter((f) => contains(f.geometry, pt)).map((f) => f.properties);
  const zones = hits(layers.zones);
  const reserve = hits(layers.conservation);
  const temporary = hits(layers.temporary).filter((p) => inForce(p, now));
  const bans = hits(layers.bans).filter((p) => inForce(p, now));
  return {
    zones, temporary, bans, conservation: reserve.length > 0,
    season: strictest([...zones, ...reserve, ...temporary].map((p) => p.season)),
    fireBan: bans.some(bansFires),
    fireworksBan: bans.some(bansFireworks),
  };
}

/** Everything known about a point. `nearEdge` is true if the answer differs within about 300 m. */
export function lookup(layers, lat, lon, now) {
  const pt = [wrapLon(lon), lat];
  const here = at(layers, pt, now);
  const key = (r) => `${r.season}|${r.fireBan}|${r.fireworksBan}`;
  const dLat = 300 / 111_320, dLon = dLat / Math.cos((lat * Math.PI) / 180);
  let nearEdge = false;
  for (let i = 0; i < 8 && !nearEdge; i++) {
    const a = (i * Math.PI) / 4;
    const there = at(layers, [pt[0] + dLon * Math.cos(a), pt[1] + dLat * Math.sin(a)], now);
    if (there.zones.length || there.bans.length) nearEdge = key(there) !== key(here); // ignore the sea
  }
  return { ...here, found: here.zones.length + here.temporary.length + here.bans.length > 0, nearEdge };
}
