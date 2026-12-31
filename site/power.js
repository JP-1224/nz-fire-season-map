import { contains } from './logic.js';

// Lines companies: how the Electricity Authority's area names spell each one, and its own page about power cuts.
// The map never shows where the power is off. Most companies don't allow their outage data to be reused.
export const COMPANIES = [
  ['Top Energy', /top energy/i, 'https://outages.topenergy.co.nz/'],
  ['Northpower', /northpower/i, 'https://outages.northpower.nz/'],
  ['Vector', /vector|united networks/i, 'https://help.vector.co.nz/map'],
  ['Counties Energy', /counties/i, 'https://www.countiesenergy.co.nz/outages'],
  ['WEL Networks', /\bwel\b/i, 'https://www.wel.co.nz/outages/'],
  ['Waipā Networks', /waip[aā] /i, 'https://waipanetworks.co.nz/outages/'],
  ['The Lines Company', /the lines company/i, 'https://outages.thelinescompany.co.nz/'],
  ['Powerco', /powerco/i, 'https://outages.powerco.co.nz/'],
  ['Horizon Networks', /horizon/i, 'https://horizonnetworks.nz/'],
  ['Firstlight Network', /eastland|firstlight/i, 'https://firstlightnetwork.co.nz/tell-me-about/outages'],
  ['Unison Networks', /unison/i, 'https://www.unison.co.nz/outages'],
  ['Centralines', /centralines/i, 'https://www.centralines.co.nz/outages'],
  ['Scanpower', /scanpower/i, 'https://scanpower.co.nz/outages/'],
  ['Electra', /electra\b/i, 'https://electra.co.nz/outages/'],
  ['Wellington Electricity', /wellington electricity/i, 'https://www.welectricity.co.nz/outages'],
  ['Network Tasman', /network tasman|nelson electricity/i, 'https://networktasman.co.nz/no-power/'],
  ['Marlborough Lines', /marlborough lines/i, 'https://www.marlboroughlines.co.nz/network-status'],
  ['Buller Electricity', /buller electricity/i, 'https://bullerelectricity.co.nz/outages-overview/'],
  ['Westpower', /westpower/i, 'https://outages.westpower.co.nz/'],
  ['MainPower', /main ?power/i, 'https://outages.mainpower.co.nz/'],
  ['Orion', /orion/i, 'https://www.oriongroup.co.nz/customers/power-outages/current'],
  ['EA Networks', /electricity ashburton|ea networks/i, 'https://www.eanetworks.co.nz/power/outages/'],
  ['Alpine Energy', /alpine/i, 'https://www.alpineenergy.co.nz/customers/outages'],
  ['Network Waitaki', /network waitaki/i, 'https://www.networkwaitaki.co.nz/customers/power-outages/'],
  ['Aurora Energy', /aurora/i, 'https://www.auroraenergy.co.nz/power-outages/'],
  ['PowerNet', /powernet|the power company|otagonet|electricity invercargill|electricity southland|lakeland/i, 'https://powernet.co.nz/outages/current-and-planned-outages/'],
].map(([name, match, url]) => ({ name, match, url }));

// Nelson Electricity merged into Network Tasman on 31 March 2026. The area data still has its old name.

/** Told apart from their neighbours, and nothing like the fire season colours, so no area looks "on" or "off". */
export const SHADES = ['#5b7fa6', '#8f7fb0', '#4f9296', '#a3b4c6', '#6a6f9c', '#b7a6c9'];

/** The company an area belongs to, from any of its fields. Null unless exactly one matches. */
export function companyFor(properties) {
  const words = Object.values(properties).filter((v) => typeof v === 'string').join(' | ') + ' ';
  const hits = COMPANIES.filter((c) => c.match.test(words));
  return hits.length === 1 ? hits[0].name : null;
}

const NEAR_KM = 5;

/** Kilometres from a point to the nearest edge of a shape. */
function kmToEdge(geometry, [lon, lat]) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180), ky = 110.57;
  let best = Infinity;
  for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
    for (const ring of polygon) {
      for (let i = 1; i < ring.length; i++) {
        const ax = (ring[i - 1][0] - lon) * kx, ay = (ring[i - 1][1] - lat) * ky;
        const dx = (ring[i][0] - lon) * kx - ax, dy = (ring[i][1] - lat) * ky - ay;
        const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
        best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
      }
    }
  }
  return best;
}

/** Who runs the lines at a point. The outlines miss some coast and close islands (Bluff, Kawau), so take the closest there. */
export function companyAt(areas, pt) {
  const inside = areas.find((f) => contains(f.geometry, pt));
  if (inside) return { name: inside.properties.name, near: false };
  const [closest] = areas.map((f) => ({ name: f.properties.name, near: true, km: kmToEdge(f.geometry, pt) })).sort((a, b) => a.km - b.km);
  return closest?.km <= NEAR_KM ? { name: closest.name, near: true } : null;
}
