# NZ Fire Season Map

New Zealand's fire season status and firework bans at a glance.

**Unofficial.** Not run or endorsed by Fire and Emergency New Zealand (FENZ). Before lighting anything, check
[checkitsalright.nz](https://www.checkitsalright.nz/).

## Put it online

1. Push this to a public GitHub repo with `main` as the default branch.
2. Go to **Settings > Pages** and set **Source** to **GitHub Actions**.
3. Go to **Actions > Update map > Run workflow**.

The site appears at `https://<user>.github.io/nz-fire-season-map/`. If you pushed before step 2, that first run
will have failed; step 3 fixes it.

## How it works

Several times an hour a GitHub Action downloads three public FENZ layers, simplifies the boundaries to about 60 m and
deploys a static page. Visitors never query FENZ directly.

| Layer | Used for |
| --- | --- |
| Zone Status | Fire season for each zone |
| Temporary Zone Status | Short-term zones, shown only between their dates |
| Section 52 bans | Firework bans and extra fire bans |

Public conservation land comes from the Department of Conservation (DOC) and is refreshed weekly, as is
the Land Information New Zealand (LINZ) list of suburbs and localities used for place search.

Service addresses and requested fields are in `scripts/config.mjs`.

## Searching

Search takes a suburb or town, a street address, or coordinates: `LL(175:15:07.2828,-37:46:49.0800)` (longitude first) or
`-37.7803, 175.2520`. Coordinates are read in the browser and never sent to the address service. The weather request uses
the location rounded to about 1 km, and street map tiles show OpenStreetMap roughly which area is being viewed.

## Power

The Power view shows which lines company runs each area and links to its own page about power cuts. It doesn't show where the
power is off: most companies don't allow their outage data to be reused. Areas come from the Electricity Authority's network
reporting regions (CC BY 4.0). `scripts/make-power-areas.mjs` says how to refresh them. Links are in `site/power.js`.

## Conditions here

Checking a place also shows wind, forecast wind changes, humidity, recent rain and whether it is
conservation land. These are read by the visitor's browser when they pick a place. There is deliberately no combined
score, and it isn't for operational decisions. FENZ's fire danger ratings aren't shown because the
[Fire Weather site's terms](https://fireweather.earthsciences.nz/terms) don't allow republishing; the page links to them.

## When things go wrong

- If any layer fails or comes back short, nothing is published and the last good map stays up.
- After 2 hours without an update the page shows a warning. After 6 hours it hides every status.
- A season value the code doesn't recognise shows as Unknown, never Open.
- Where layers overlap, the strictest status wins.

GitHub can delay scheduled runs, so a change that takes effect at 8am may take a while to appear.

## Limits

- Conservation land is restricted all year, so it's shown as Restricted inside open zones. Pieces under 5 ha and
  narrow riverside strips are dropped.
- Council bylaws and the daily fire danger level aren't included.
- FENZ sometimes leaves a ban listed after the dates in its own note. The map shows the ban and quotes the note.
- Boundaries are approximate. The page warns when a spot is within about 300 m of a different status.

`status-log.json` is updated by the Action whenever a status changes, so its git history is a record of the season.

## Develop

Needs Node 20 or later.

```sh
npm ci
npm test
npm run demo     # made-up data, labelled DEMO on the page
npm run update:reference   # DOC land and place names, needed once before the next command
npm run update             # real data from FENZ
npm run serve
```

### Near-live updates on your own server

GitHub often runs the schedule late. On a server, run `npm run watch` every couple of minutes and serve the `site` folder.
Each pass asks FENZ for the statuses without the shapes (a few small requests). If nothing has changed it only moves on the
time in `site/data/live.json`; if something has, or every 30 minutes, it downloads everything and rebuilds. It also refreshes
the weekly layers. Open pages read `live.json` once a minute, so a change shows within a few minutes of FENZ publishing it.
KeyHub sets this up for `firecom.nz/fire-season/`.

## Data and licences

- Code: MIT.
- Section 52 bans: © Fire and Emergency New Zealand, listed as CC BY-NC 4.0 (non-commercial).
- Fire seasons: © Fire and Emergency New Zealand. The layer states no licence, so confirm reuse with FENZ.
- Conservation land: Crown Copyright: Department of Conservation Te Papa Atawhai 2026, CC BY 4.0.
- Weather: [Open-Meteo](https://open-meteo.com/), CC BY 4.0. Free for non-commercial use, up to 10,000 calls a day.
- Place names: Toitū Te Whenua Land Information New Zealand, CC BY 4.0.
- Street map and street addresses: © OpenStreetMap contributors (ODbL). Address searches go to OpenStreetMap's
  Nominatim, whose [usage policy](https://operations.osmfoundation.org/policies/nominatim/) caps the whole site at one
  request a second and bans search-as-you-type. If the site gets busy, switch to another address service.
- Leaflet (BSD-2-Clause) and topojson-client (ISC) are in `site/vendor`.

The FENZ service addresses were found through [thecolab-ai/.skills](https://github.com/thecolab-ai/.skills).
