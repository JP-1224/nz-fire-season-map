// Weather, vegetation and conservation land for one spot. Facts only: no score, no rating.
// FENZ's fire danger ratings can't be republished under its terms, so the page links to them instead.

export const unwrapLon = (lon) => (lon > 180 ? lon - 360 : lon);

export function weatherUrl(lat, lon) {
  const wind = 'wind_speed_10m,wind_direction_10m,wind_gusts_10m';
  return `https://api.open-meteo.com/v1/forecast?${new URLSearchParams({
    latitude: lat.toFixed(3), longitude: unwrapLon(lon).toFixed(3), current: `temperature_2m,relative_humidity_2m,${wind}`,
    hourly: `precipitation,${wind}`, past_days: '7', forecast_days: '2', timeformat: 'unixtime', timezone: 'Pacific/Auckland' })}`;
}
export function landUrl(lat, lon) {
  return `https://arcgis.mfe.govt.nz/server1/rest/services/Unrestricted/MfE_LUCAS_LUM_NZ_Mainland_2020_v005_feature/FeatureServer/0/query?${new URLSearchParams({
    geometry: `${unwrapLon(lon).toFixed(5)},${lat.toFixed(5)}`, geometryType: 'esriGeometryPoint', inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects', outFields: 'LUCID_2020', returnGeometry: 'false', f: 'json' })}`;
}

const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
export const compass = (deg) => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
export const turn = (a, b) => Math.abs(((b - a + 540) % 360) - 180);

/** Turns an Open-Meteo reply into the few numbers the page shows. Throws if anything needed is missing. */
export function readWeather(reply, now) {
  const c = reply.current, h = reply.hourly;
  const out = { time: c.time * 1000, temperature: c.temperature_2m, humidity: c.relative_humidity_2m,
    wind: c.wind_speed_10m, from: c.wind_direction_10m, gust: c.wind_gusts_10m };
  if (Object.values(out).some((v) => !Number.isFinite(v))) throw new Error('weather reply is incomplete');
  const times = h.time.map((t) => t * 1000);
  const rain = (hours) => {
    const slots = times.map((t, i) => [t, h.precipitation[i]]).filter(([t]) => t > now - hours * 3_600_000 && t <= now);
    return slots.length >= hours - 1 && slots.every(([, v]) => Number.isFinite(v)) ? slots.reduce((sum, [, v]) => sum + v, 0) : null;
  };
  out.rain24 = rain(24);
  out.rain7 = rain(168);
  const ahead = times.map((t, i) => ({ t, wind: h.wind_speed_10m[i], from: h.wind_direction_10m[i], gust: h.wind_gusts_10m[i] }))
    .filter((s) => s.t > now && s.t <= now + 12 * 3_600_000 && [s.wind, s.from, s.gust].every(Number.isFinite));
  out.shift = ahead.find((s) => s.wind >= 15 && turn(out.from, s.from) >= 60) ?? null;
  out.peak = ahead.reduce((a, s) => (!a || s.gust > a.gust ? s : a), null);
  return out;
}

const COVER = { 71: ['Native forest or tall scrub', 'forest or scrub'], 72: ['Planted forest', 'forest'], 73: ['Forest planted or grown since 1990', 'forest'],
  74: ['Grassland with scrub or trees', 'scrub and grass'], 75: ['Pasture', 'grass'], 76: ['Rough or tussock grassland', 'grass'],
  77: ['Orchard or vineyard', null], 78: ['Cropland', 'grass'], 79: ['Open water', null], 80: ['Wetland vegetation', 'scrub'],
  81: ['Built-up area', null], 82: ['Bare or other land', null] };
/** [description, which FENZ danger rating suits it] or null */
export function readLand(reply) {
  if (reply.error || !Array.isArray(reply.features)) throw new Error('land use reply is broken');
  return COVER[parseInt(reply.features[0]?.attributes.LUCID_2020, 10)] ?? null;
}
