import { compass, readWeather, weatherUrl } from './conditions.js';
import { ACTIVITIES, contains, DATA_VERSION, SEASONS, bansFires, bansFireworks, findPlaces, freshness, readCoordinates, sameAddress, inForce, lookup, wrapLon, writeLL } from './logic.js';
import { COMPANIES, SHADES, companyAt } from './power.js';

const { L, topojson } = window;
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null)); // text only, so FENZ comments can never inject markup
  return n;
};
const BAN = '#c5301f', GREY = '#8b9296', QUIET = '#aab6bb';
const NZ = [[-47.5, 166.3], [-34.2, 179.6]];
const TOWNS = [['Auckland', -36.85, 174.76], ['Wellington', -41.29, 174.78], ['Christchurch', -43.53, 172.64],
  ['Dunedin', -45.87, 170.5], ['Hamilton', -37.79, 175.28, 6], ['Queenstown', -45.03, 168.66], ['Napier', -39.49, 176.91],
  ['Gisborne', -38.66, 178.02], ['New Plymouth', -39.06, 174.07], ['Whangārei', -35.73, 174.32], ['Nelson', -41.27, 173.28],
  ['Invercargill', -46.41, 168.35], ['Tauranga', -37.69, 176.17, 7], ['Palmerston North', -40.36, 175.61, 7],
  ['Kaikōura', -42.4, 173.68, 7], ['Taupō', -38.69, 176.07, 7], ['Timaru', -44.4, 171.25, 7], ['Greymouth', -42.45, 171.21, 7],
  ['Rotorua', -38.14, 176.25, 8], ['Whanganui', -39.93, 175.05, 8], ['Blenheim', -41.51, 173.95, 8], ['Wānaka', -44.7, 169.13, 8]];

const MODES = ['season', 'fireworks', 'power'];
let mode = MODES.find((m) => location.hash === `#${m}`) ?? 'season';
let power = null; // lines company areas, fetched the first time they're wanted
let outdated = false;
let data = null, layers = null, state = 'stale', picked = null, drawn = [];

const map = L.map('map', { preferCanvas: true, minZoom: 4, maxZoom: 16, zoomSnap: 0.25 }).fitBounds(NZ);
map.attributionControl.setPrefix('').addAttribution('Fire and Emergency New Zealand, Department of Conservation');
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { minZoom: 10, maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
map.createPane('reserves').style.zIndex = 450; // above the areas, below town names
map.getPane('reserves').style.pointerEvents = 'none';
const towns = L.layerGroup().addTo(map);
const pin = L.circleMarker([0, 0], { radius: 9, color: '#fff', weight: 3, fillColor: '#10191e', fillOpacity: 1, interactive: false });

const stale = () => state === 'stale';
const active = (list) => list.filter((f) => inForce(f.properties, Date.now()));
const ago = (t) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.floor(m / 60)} h ${m % 60} min ago` : `${Math.floor(m / 1440)} days ago`;
};
const when = (t) => new Date(t).toLocaleString('en-NZ', { timeZone: 'Pacific/Auckland', dateStyle: 'medium', timeStyle: 'short' });

function drawTowns() {
  towns.clearLayers();
  const z = map.getZoom();
  if (z >= 10) return; // street map takes over
  for (const [name, lat, lon, from = 0] of TOWNS) {
    if (z >= from) L.marker([lat, lon], { interactive: false, keyboard: false,
      icon: L.divIcon({ className: '', iconSize: [0, 0], html: el('span', { className: 'town', textContent: name }) }) }).addTo(towns);
  }
}

function drawPower() {
  if (!power) return;
  const fillOpacity = map.getZoom() >= 10 ? 0.35 : 0.9;
  drawn.push(L.geoJSON({ type: 'FeatureCollection', features: power }, { interactive: false,
    style: (f) => ({ weight: 1.2, color: '#ffffff', fillOpacity, fillColor: SHADES[f.properties.shade] }) }).addTo(map));
  if (picked) pin.bringToFront();
}

async function loadPower() {
  if (power || mode !== 'power') return;
  try {
    const t = await remember('power', 720, () => json('power-areas.json'));
    power = topojson.feature(t, t.objects.areas).features;
  } catch { $('#message').textContent = "Couldn't load the lines company areas. They're all listed below."; }
  render();
}

const outside = (href, text, className = '') => el('a', { href, className, target: '_blank', rel: 'noopener', textContent: text });

function drawPowerSummary(box) {
  box.append(el('p', { className: 'big', textContent: 'Power off?' }),
    el('p', {}, el('b', { textContent: "This map doesn't show where the power is off. " }), 'It shows who runs the power lines. Tap your place, then check that company\u2019s own page.'),
    el('p', {}, outside('https://sitrep.nz/outages', 'Live cuts on Sitrep'), ', for the companies that let others show them. An area with nothing there may still have cuts.'));
}

function copyLL() {
  const text = writeLL(picked.lat, picked.lon);
  const code = el('span', { textContent: text });
  const button = el('button', { type: 'button', textContent: 'Copy', ariaLabel: `Copy ${text}`, onclick: async () => {
    try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; }
    catch { getSelection().selectAllChildren(code); button.textContent = 'Selected'; } // not allowed to copy, so leave it ready to
    setTimeout(() => { button.textContent = 'Copy'; }, 2000);
  } });
  return el('div', { className: 'll' }, code, button);
}

function drawPowerResult(box) {
  box.replaceChildren();
  if (!power) { box.hidden = true; return; }
  const found = companyAt(power, [picked.lon, picked.lat]);
  const company = found && COMPANIES.find((c) => c.name === found.name);
  const body = el('div', { className: 'body' });
  box.append(company ? banner(company.name, found.near ? 'The closest lines company to this spot.' : 'Runs the power lines here.', '#34506f') : banner('No lines company listed here', 'Some islands have their own power supply.', GREY), body);
  if (picked.label) body.append(el('h2', { textContent: picked.label }));
  body.append(copyLL());
  if (company) body.append(outside(company.url, `Check ${company.name} for power cuts`, 'go'));
  body.append(el('p', { className: 'quiet', textContent: 'Boundaries are approximate. Near an edge, check the company next door too.' }),
    el('p', {}, el('b', { textContent: 'In an emergency, call 111.' })));
}

function drawAreas() {
  drawn.forEach((l) => l.remove());
  drawn = [];
  if (mode === 'power') { drawPower(); return; }
  if (!layers) return;
  const fillOpacity = map.getZoom() >= 10 ? 0.45 : 1;
  const add = (features, style) => drawn.push(L.geoJSON({ type: 'FeatureCollection', features }, {
    interactive: false, style: (f) => ({ weight: 0.6, color: '#ffffff', fillOpacity, ...style(f.properties) }) }).addTo(map));
  const seasonStyle = (p) => ({ fillColor: stale() ? GREY : SEASONS[p.season].colour });
  if (mode === 'season') {
    add(layers.zones, seasonStyle);
    if (!stale()) {
      add(layers.conservation, (p) => ({ ...seasonStyle(p), stroke: false }));
      add(active(layers.temporary), seasonStyle);
      add(active(layers.bans).filter((f) => bansFires(f.properties)), () => ({ fillColor: BAN, color: '#fff', weight: 2, dashArray: '5 4' }));
    }
  } else {
    add(layers.zones, () => ({ fillColor: stale() ? GREY : QUIET, weight: 0.3 }));
    if (!stale()) add(active(layers.bans).filter((f) => bansFireworks(f.properties)), () => ({ fillColor: BAN }));
  }
  if (picked) pin.bringToFront();
}

const keyRow = (colour, label, value, dash) => {
  const dot = el('span', { className: `dot${dash ? ' dash' : ''}` });
  dot.style.setProperty('--c', colour);
  return el('li', {}, dot, label, value == null ? null : el('b', { textContent: value }));
};

function drawSummary() {
  const box = $('#summary');
  box.replaceChildren();
  if (mode === 'power') { drawPowerSummary(box); return; }
  if (!data) return;
  if (stale()) {
    box.append(el('p', { className: 'big', textContent: 'Status unknown' }),
      el('p', {}, 'This data is too old to rely on. Check ', el('a', { href: 'https://www.checkitsalright.nz/', textContent: 'checkitsalright.nz' }), '.'));
    return;
  }
  if (mode === 'season') {
    const shares = Object.entries(data.landShare).sort(([a], [b]) => SEASONS[b].rank - SEASONS[a].rank);
    const bar = el('div', { className: 'bar', ariaHidden: 'true' });
    for (const [s, pct] of shares) {
      const part = el('span');
      part.style.cssText = `width:${pct}%;background:${SEASONS[s].colour}`;
      bar.append(part);
    }
    const list = el('ul', { className: 'key' }, ...shares.map(([s, pct]) =>
      keyRow(SEASONS[s].colour, SEASONS[s].label, pct < 1 ? '<1%' : `${Math.round(pct)}%`)));
    if (active(layers.bans).some((f) => bansFires(f.properties))) list.append(keyRow(BAN, 'Extra fire ban', null, true));
    box.append(el('p', { className: 'quiet', textContent: 'Share of land in each fire season' }), bar, list);
  } else {
    const n = active(layers.bans).filter((f) => bansFireworks(f.properties)).length;
    box.append(el('p', { className: 'big', textContent: n ? `Fireworks banned in ${n} area${n === 1 ? '' : 's'}` : 'No FENZ firework bans listed' }),
      el('ul', { className: 'key' }, keyRow(BAN, 'Fireworks banned'), keyRow(QUIET, 'No FENZ ban listed')));
  }
}

function drawList() {
  const box = $('#list > div');
  box.replaceChildren();
  $('#list summary').textContent = mode === 'power' ? 'All lines companies' : 'All areas';
  if (mode === 'power') {
    box.append(el('ul', { className: 'companies' }, ...COMPANIES.toSorted((a, b) => a.name.localeCompare(b.name, 'en-NZ')).map((c) => el('li', {}, outside(c.url, c.name)))));
    return;
  }
  if (!layers || stale()) return;
  const groups = new Map();
  const put = (group, line) => groups.set(group, [...(groups.get(group) ?? []), line]);
  if (mode === 'season') {
    for (const { properties: p } of layers.zones) put(p.district ?? 'Other', [p.name, SEASONS[p.season]]);
    for (const { properties: p } of active(layers.temporary)) put('Temporary zones', [p.name, SEASONS[p.season]]);
    for (const { properties: p } of active(layers.bans)) if (bansFires(p)) put('Extra fire bans', [p.name, { colour: BAN, label: 'Some fires banned' }]);
    if (layers.conservation.length) put('Conservation land', ['Inside open zones', SEASONS.Restricted]);
  } else {
    for (const { properties: p } of active(layers.bans)) if (bansFireworks(p)) put(p.district ?? 'Other', [p.name, { colour: BAN, label: 'Banned' }]);
  }
  for (const [group, lines] of [...groups].sort(([a], [b]) => a.localeCompare(b, 'en-NZ'))) {
    box.append(el('h3', { textContent: group }), el('ul', { className: 'key' },
      ...lines.sort(([a], [b]) => a.localeCompare(b, 'en-NZ')).map(([name, s]) => keyRow(s.colour, name, s.label))));
  }
  const lost = data.unmapped.map((u) => u.name);
  if (lost.length) box.append(el('p', { textContent: `FENZ published these without a shape, so they aren't on the map: ${lost.join(', ')}.` }));
}

function banner(title, detail, colour) {
  const n = el('div', { className: 'status' }, el('strong', { textContent: title }), detail);
  n.style.cssText = `--c:${colour};--t:${colour === SEASONS.Restricted.colour ? '#1d2b33' : colour === GREY ? '#10191e' : '#fff'}`;
  return n;
}

const memo = new Map();
function remember(key, minutes, make) { // one request per spot, and none repeated while fresh
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < minutes * 60_000) return hit.value;
  const value = make().catch((err) => { memo.delete(key); throw err; });
  memo.set(key, { at: Date.now(), value });
  return value;
}
const json = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};
const reserves = () => remember('reserves', 720, async () => {
  const t = await json('data/conservation.json');
  return topojson.feature(t, t.objects.areas).features;
});

async function drawConditions() {
  const box = $('#conditions');
  const spot = picked;
  box.hidden = !spot || mode === 'power';
  if (box.hidden) return;
  const rows = el('dl');
  const place = `${spot.lat.toFixed(3)},${spot.lon.toFixed(3)}`;
  const slot = (label) => { const dd = el('dd', { textContent: 'Loading' }); rows.append(el('dt', { textContent: label }), dd); return dd; };
  const [wind, next, air, rain, land] = ['Wind', 'Next 12 hours', 'Air', 'Rain', 'Conservation land'].map(slot);
  const note = el('p', { className: 'quiet' });
  box.replaceChildren(el('h2', { textContent: 'Conditions here' }), rows, note,
    el('p', {}, el('a', { href: 'https://fireweather.earthsciences.nz/nationalmaps', target: '_blank', rel: 'noopener', textContent: "See FENZ's official fire danger ratings" })),
    el('p', { className: 'quiet', textContent: 'General information, not a fire risk rating. If you see a fire, call 111.' }));
  const still = () => picked === spot;
  const hour = (t) => new Date(t).toLocaleTimeString('en-NZ', { timeZone: 'Pacific/Auckland', hour: 'numeric' });
  const mm = (v) => (v == null ? 'unknown' : v < 0.1 ? 'none' : `${v < 10 ? v.toFixed(1) : Math.round(v)} mm`);

  remember(`w${place}`, 10, () => json(weatherUrl(spot.lat, spot.lon))).then((reply) => {
    if (!still()) return;
    const w = readWeather(reply, Date.now());
    const arrow = el('span', { className: 'arrow', textContent: '\u2191', ariaHidden: 'true' });
    arrow.style.transform = `rotate(${w.from + 180}deg)`; // points where the wind is going
    wind.replaceChildren(arrow, `${Math.round(w.wind)} km/h from the ${compass(w.from)}, blowing ${compass(w.from + 180)}. Gusts ${Math.round(w.gust)} km/h.`);
    next.textContent = (w.shift ? `Wind turns to come from the ${compass(w.shift.from)} about ${hour(w.shift.t)}. ` : 'No big wind change forecast. ')
      + (w.peak ? `Strongest gusts ${Math.round(w.peak.gust)} km/h about ${hour(w.peak.t)}.` : '');
    air.textContent = `${Math.round(w.temperature)}\u00b0C, ${Math.round(w.humidity)}% humidity`;
    rain.textContent = `${mm(w.rain24)} in 24 hours, ${mm(w.rain7)} in 7 days`;
    note.textContent = `Weather is a computer model for ${when(w.time)}, not a local reading. Hills and coasts can differ a lot.`;
  }).catch(() => { if (still()) for (const d of [wind, next, air, rain]) d.textContent = 'Unavailable'; });

  reserves().then((features) => {
    if (still()) land.textContent = features.some((f) => contains(f.geometry, [spot.lon, spot.lat])) ? 'Yes, managed by DOC' : 'No, or too small to show';
  }).catch(() => { if (still()) land.textContent = 'Unavailable'; });
}

let reserveLayer = null;
$('#reserves').addEventListener('change', async (e) => {
  reserveLayer?.remove();
  reserveLayer = null;
  if (!e.target.checked) return;
  try {
    const features = await reserves();
    if (!e.target.checked) return;
    reserveLayer = L.geoJSON({ type: 'FeatureCollection', features }, { interactive: false, renderer: L.canvas({ pane: 'reserves' }),
      style: { color: '#0b3d2e', weight: 1.2, fillColor: '#0b3d2e', fillOpacity: 0.25 } }).addTo(map);
  } catch { e.target.checked = false; $('#message').textContent = "Couldn't load conservation land."; }
});

function drawResult() {
  const box = $('#result');
  box.hidden = !picked || !(layers || mode === 'power');
  if (box.hidden) return;
  if (mode === 'power') { drawPowerResult(box); return; }
  const r = lookup(layers, picked.lat, picked.lon, Date.now());
  const body = el('div', { className: 'body' });
  box.replaceChildren();
  if (stale()) {
    box.append(banner('Status unknown', 'This data is too old to rely on.', GREY), body);
  } else if (!r.found) {
    box.append(banner('No fire zone here', 'This spot is outside every FENZ zone. That does not mean fires are allowed.', GREY), body);
  } else {
    const s = SEASONS[r.season];
    const fire = r.fireBan && s.rank < 4
      ? banner('Extra fire ban', `The season is ${s.label.toLowerCase()}, but a separate FENZ ban also applies here.`, BAN)
      : banner(s.label === 'Defence area' || s.rank === 4 && r.season !== 'Prohibited' ? s.label : `${s.label} fire season`, s.meaning, s.colour);
    const works = r.fireworksBan ? banner('Fireworks banned', 'Under a FENZ ban.', BAN)
      : banner('No FENZ fireworks ban listed', 'Your council or landowner may still ban them.', QUIET_BANNER);
    box.append(...(mode === 'season' ? [fire, works] : [works, fire]), body);
    if (r.nearEdge) body.append(el('p', {}, el('b', { textContent: 'Close to a boundary. ' }), 'The rules change within about 300 m, so check the exact address with FENZ.'));
    if (r.conservation) body.append(el('p', {}, el('b', { textContent: 'Conservation land. ' }), 'The zone around it is open, but conservation land is restricted all year.'));
    const seen = new Set();
    for (const b of r.bans) {
      const banned = b.banned.map((k) => ACTIVITIES[k]).join(', ');
      if (seen.has(banned + b.comment)) continue;
      seen.add(banned + b.comment);
      body.append(el('p', {}, el('b', { textContent: `Ban: ${b.name}. ` }), banned ? `Not allowed: ${banned}.` : 'FENZ lists no specific activities.',
        b.end ? ` Until ${when(b.end)}.` : ''));
      if (b.comment) body.append(el('p', { className: 'quiet', textContent: "FENZ's note (its dates can lag behind the listing):" }), el('blockquote', { textContent: b.comment }));
    }
    for (const t of r.temporary) body.append(el('p', { textContent: `Temporary zone: ${t.name}, ${SEASONS[t.season].label.toLowerCase()}${t.end ? ` until ${when(t.end)}` : ''}.` }));
  }
  body.prepend(copyLL());
  const place = [picked.label, r.zones.map((z) => [z.name, z.district].filter(Boolean).join(', ')).join(' / ')].filter(Boolean);
  if (place.length) body.prepend(el('h2', { textContent: place[0] }), ...place.slice(1).map((p) => el('p', { className: 'quiet', textContent: `Zone: ${p}` })));
  body.append(el('p', {}, el('a', { href: 'https://www.checkitsalright.nz/', textContent: 'Confirm or get a permit at checkitsalright.nz' })));
}
const QUIET_BANNER = GREY;

function drawFreshness() {
  const alert = $('#alert');
  state = data ? freshness(data.generatedAt, Date.now()) : 'stale';
  $('#updated').textContent = data ? `Checked with FENZ ${ago(data.generatedAt)}` : 'No data loaded';
  if (mode === 'power') $('#updated').textContent = 'Lines company areas';
  const text = mode === 'power' && !data?.demo && !outdated ? '' : outdated ? 'This page is out of date. Close it and open it again in a few minutes.' : !data ? 'Fire season data could not be loaded. Check checkitsalright.nz.'
    : data.demo ? 'DEMO: made-up boundaries and statuses. Do not use.'
    : state === 'stale' ? `Updates have stopped. Last checked ${when(data.generatedAt)}, so statuses are hidden.`
    : state === 'late' ? 'Updates are running late. Recent changes may be missing.' : '';
  alert.hidden = !text;
  if (alert.textContent !== text) alert.textContent = text;
}

function render() {
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  for (const s of ['#notify', '#overlay']) $(s).hidden = mode === 'power';
  if (mode === 'power') { reserveLayer?.remove(); reserveLayer = null; $('#reserves').checked = false; }
  drawFreshness(); drawSummary(); drawAreas(); drawList(); drawResult();
}

async function load() {
  try {
    const res = await fetch('data/data.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const next = await res.json();
    outdated = next.version !== DATA_VERSION;
    if (outdated) { data = null; layers = null; throw new Error('page and data versions differ'); }
    if (data && next.builtAt === data.builtAt && next.generatedAt <= data.generatedAt) return;
    const features = (t) => (t ? topojson.feature(t, t.objects.areas).features : []);
    layers = { zones: features(next.zones), temporary: features(next.temporary), bans: features(next.bans), conservation: features(next.conservation) };
    data = next;
  } catch (err) { console.error(err); } // keep what we have; the age check deals with it
  render();
}

/** Every minute: a tiny file says when FENZ was last checked, and whether the map itself needs downloading again. */
async function check() {
  if (data) {
    try {
      const res = await fetch('data/live.json', { cache: 'no-cache' });
      const live = res.ok ? await res.json() : null;
      if (live && live.version === DATA_VERSION && live.builtAt === data.builtAt) {
        const was = state;
        data.generatedAt = Math.max(data.generatedAt, live.generatedAt);
        drawFreshness();
        if (was !== state) render();
        return;
      }
    } catch { /* fall back to the full file */ }
  }
  await load();
}

function pick(lat, lon, label, zoom) {
  picked = { lat, lon: wrapLon(lon), label };
  pin.setLatLng([lat, picked.lon]).addTo(map).bringToFront();
  if (zoom) map.setView([lat, picked.lon], Math.max(map.getZoom(), zoom));
  $('#message').textContent = '';
  drawResult();
  drawConditions();
  if (layers || power) $('#result').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

map.on('click', (e) => pick(e.latlng.lat, e.latlng.lng));
let close = false;
map.on('zoomend', () => {
  drawTowns();
  if (close !== (map.getZoom() >= 10)) { close = !close; drawAreas(); }
});
document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
  mode = b.dataset.mode;
  history.replaceState(null, '', mode === 'season' ? location.pathname + location.search : `#${mode}`);
  render();
  drawConditions();
  loadPower();
}));

let places = null;
const addresses = new Map();
async function searchAddress(q) { // only on submit, never as you type: OpenStreetMap's usage policy
  if (!addresses.has(q)) {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, countrycodes: 'nz', format: 'jsonv2', limit: '10' })}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    addresses.set(q, (await res.json()).find((hit) => sameAddress(q, hit.display_name)) ?? null);
  }
  return addresses.get(q);
}
function pickPlace([name, area, lat, lon]) {
  pick(lat, lon, [name, area].filter(Boolean).join(', '), 11);
  $('#message').textContent = `Showing one spot in ${name}. Other parts can differ, so tap the exact place.`;
}

$('#search').addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = $('#search button');
  const q = $('#q').value.trim();
  const point = readCoordinates(q); // handled here, so coordinates never go to the address service
  button.disabled = true;
  $('#message').textContent = 'Searching';
  picked = null; // never leave the last place's answer under a new search
  pin.remove();
  drawResult();
  drawConditions();
  if (point) {
    if (point.error) $('#message').textContent = "Those coordinates don't look right for New Zealand. Use -37.7803, 175.2520 or 37° 46.818'S 175° 15.121'E or LL(175:15:07.28,-37:46:49.08).";
    else pick(point.lat, point.lon, `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}`, 14);
    button.disabled = false;
    return;
  }
  try {
    places ??= await fetch('data/places.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const found = findPlaces(places ?? [], q);
    if (found.length === 1) pickPlace(found[0]);
    else if (found.length) {
      $('#message').replaceChildren('Which one?', ...found.slice(0, 8).map((p) =>
        el('button', { type: 'button', className: 'choice', textContent: p[1] ? `${p[0]}, ${p[1]}` : p[0], onclick: () => pickPlace(p) })));
    } else {
      const hit = await searchAddress(q);
      if (hit) {
        pick(+hit.lat, +hit.lon, hit.display_name.split(',').slice(0, 4).join(','), 14);
        $('#message').textContent = 'Check this is the right address before relying on it.';
      } else $('#message').textContent = 'No match for that address. Add the suburb, try just the suburb or town, or tap the map.';
    }
  } catch { $('#message').textContent = 'Street address search is unavailable. Try just the suburb or town, or tap the map.'; }
  button.disabled = false;
});

$('#locate').addEventListener('click', () => {
  if (!navigator.geolocation) { $('#message').textContent = 'This browser has no location service. Tap the map instead.'; return; }
  $('#message').textContent = 'Finding you';
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => pick(coords.latitude, coords.longitude, 'Your location', 11),
    () => { $('#message').textContent = "Couldn't get your location. Tap the map or search instead."; },
    { timeout: 10_000, maximumAge: 60_000 });
});

drawTowns();
load().then(check);
loadPower();
setInterval(check, 60_000);

async function showVersion() {
  try {
    const v = await fetch('data/version.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null));
    if (!v?.commit || !v.at) return;
    $('#version').textContent = `Version ${v.commit}, updated ${when(v.at)}`;
    $('#version').hidden = false;
  } catch { /* the page works without it */ }
}
showVersion();
// Age and start/end times move on even when the data doesn't.
setInterval(() => { if (data) { const was = state; drawFreshness(); if (was !== state) render(); } }, 60_000);
setInterval(() => { render(); drawConditions(); }, 15 * 60_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); check(); showVersion(); } });
