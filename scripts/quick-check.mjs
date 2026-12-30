import { createHash } from 'node:crypto';

/**
 * Reads every layer's fields without its shapes, a few small requests, and returns a hash that changes when any record,
 * status, ban or date does. Throws if a layer fails or comes back short, so a bad reply never counts as "no change".
 */
export async function signature(layers, { fetchFn = fetch } = {}) {
  const parts = [];
  for (const [name, layer] of Object.entries(layers)) {
    const rows = [];
    for (let more = true; more;) {
      const params = { where: '1=1', outFields: layer.fields.join(','), returnGeometry: 'false', f: 'json' };
      if (!layer.whole) Object.assign(params, { orderByFields: 'OBJECTID', resultOffset: String(rows.length) });
      const res = await fetchFn(`${layer.url}/query?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
      const body = await res.json();
      if (body.error) throw new Error(`${name}: ${body.error.message ?? 'ArcGIS error'}`);
      if (!Array.isArray(body.features)) throw new Error(`${name}: response has no features`);
      more = body.exceededTransferLimit === true;
      if (more && (layer.whole || !body.features.length)) throw new Error(`${name}: reply was cut short`);
      rows.push(...body.features.map((f) => JSON.stringify(layer.fields.map((k) => f.attributes?.[k] ?? null))));
    }
    if (rows.length < layer.minimum) throw new Error(`${name}: only ${rows.length} records, expected ${layer.minimum}+`);
    parts.push([name, rows.sort()]);
  }
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
