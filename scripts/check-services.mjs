// Checks that a browser on the live site may read the third-party services, and that replies still parse.
import { landUrl, readLand, readWeather, weatherUrl } from '../site/conditions.js';

const origin = 'https://jp-1224.github.io';
const checks = {
  weather: [weatherUrl(-37.2, 174.9), (b) => readWeather(b, Date.now())],
  land: [landUrl(-37.2, 174.9), readLand],
  forest: [landUrl(-38.6, 176.6), readLand],
  address: ['https://nominatim.openstreetmap.org/search?q=1+Queen+Street+Auckland&countrycodes=nz&format=jsonv2&limit=1', (b) => b[0]?.display_name],
};
let failed = false;
for (const [name, [url, read]] of Object.entries(checks)) {
  try {
    const res = await fetch(url, { headers: { Origin: origin, Referer: `${origin}/nz-fire-season-map/`, 'User-Agent': 'nz-fire-season-map service check' } });
    const allowed = res.headers.get('access-control-allow-origin');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (allowed !== '*' && allowed !== origin) throw new Error(`browsers are not allowed (${allowed})`);
    console.log(`${name}: OK`, JSON.stringify(read(await res.json())));
  } catch (err) { failed = true; console.log(`::warning::${name}: ${err.message}`); }
}
process.exit(failed ? 1 : 0);
