import { BATCH, SERVER_OFFSET } from './config.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, fetchFn, retryMs) {
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await wait(retryMs * 2 ** (attempt - 1));
    try {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (body.error) throw new Error(`ArcGIS: ${body.error.message ?? JSON.stringify(body.error)}`);
      return body; // ArcGIS reports errors with HTTP 200, hence the check above
    } catch (err) { last = err; }
  }
  throw new Error(`${last.message} for ${url}`);
}

/** Downloads a whole layer, or throws. Never returns a partial layer. */
export async function fetchLayer(name, layer, { fetchFn = fetch, retryMs = 2000 } = {}) {
  const query = (params) => getJson(`${layer.url}/query?${new URLSearchParams(params)}`, fetchFn, retryMs);

  const found = await query({ where: '1=1', returnIdsOnly: 'true', f: 'json' });
  if (!('objectIds' in found)) throw new Error(`${name}: no objectIds in response`);
  const ids = found.objectIds ?? [];
  if (ids.length < layer.minimum) throw new Error(`${name}: only ${ids.length} records, expected ${layer.minimum}+`);

  const features = [];
  const step = layer.whole ? Infinity : layer.batch ?? BATCH;
  for (let i = 0; i < ids.length; i += step) {
    const page = await query({
      ...(layer.whole ? { where: '1=1' } : { objectIds: ids.slice(i, i + step).join(',') }), outFields: layer.fields.join(','), outSR: '4326',
      maxAllowableOffset: String(layer.offset ?? SERVER_OFFSET), geometryPrecision: '5', f: 'geojson',
    });
    if (!Array.isArray(page.features)) throw new Error(`${name}: response has no features`);
    features.push(...page.features);
  }

  const got = new Set(features.map((f) => f.properties?.OBJECTID));
  const missing = layer.whole ? ids.length - features.length : ids.filter((id) => !got.has(id)).length;
  if (missing > 0) throw new Error(`${name}: ${missing} of ${ids.length} records missing`);
  for (const field of layer.fields) {
    if (features.length && !(field in features[0].properties)) throw new Error(`${name}: field ${field} has gone`);
  }
  return features;
}
