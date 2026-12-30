// Public FENZ services. Only the fields named here are ever requested: the zone layer
// also has a staff-name field, and the same service lists permit and fire layers.
const SEASONS =
  'https://utility.arcgis.com/usrsvcs/servers/b381ba9bdd4046c2b71a6b1a1e39da78/rest/services/FENZ/MapServer';

export const LAYERS = {
  zones: {
    url: `${SEASONS}/27`,
    fields: ['OBJECTID', 'Name', 'Zone_', 'District', 'SEASON', 'LAST_UPDATED'],
    minimum: 150, // 203 zones in December 2026. Far fewer means a broken response.
  },
  temporary: {
    url: `${SEASONS}/26`,
    whole: true, // its row IDs are generated (ESRI_OID), so fetch in one request and check the count
    fields: ['RestrictionID', 'SEASON', 'STARTDATE', 'ENDDATE'],
    minimum: 0,
  },
  bans: {
    url: 'https://services1.arcgis.com/dcVyucRsXCQAi3GL/arcgis/rest/services/Section_52_Localities_v2_view/FeatureServer/0',
    fields: ['OBJECTID', 'ZoneName', 'FENZDistrictName', 'Section52', 'Comment', 'StatusStartTime', 'StatusEndTime',
      'Bonfire', 'Campfire', 'Cultural_Cooking_Fire', 'Pizza_Ovens', 'Fire_Pits', 'Gas_BBQ', 'Charcoal_BBQ',
      'Incinerators', 'Fire_Land_Management', 'Hot_Works', 'Machinery', 'Vehicles', 'Fireworks'],
    minimum: 0,
  },
};

// DOC's public conservation land is in a restricted fire season all year, and FENZ's zones don't include that.
export const CONSERVATION = {
  url: 'https://services1.arcgis.com/3JjYDyG3oajxU6HO/arcgis/rest/services/DOC_Public_Conservation_Land/FeatureServer/0',
  fields: ['OBJECTID'],
  minimum: 5000,
  batch: 100,
  offset: 0.0003,
};

// LINZ suburbs and localities, for searching by place name.
export const PLACES = {
  url: 'https://services.arcgis.com/xdsHIIxuCWByZiCB/arcgis/rest/services/LINZ_NZ_Suburbs_and_Localities/FeatureServer/0',
  fields: ['OBJECTID', 'name', 'major_name', 'territorial_authority'],
  minimum: 2000,
  batch: 200,
  offset: 0.001,
};

// Raise the number when preparePlaces changes, so servers rebuild the list now, not at the weekly refresh.
export const PLACES_CACHE = 'places-2';

export const BATCH = 10;              // features per request
export const SERVER_OFFSET = 0.0001;  // degrees, about 10 m: trims the download
export const SIMPLIFY_METRES = 60;    // final boundary simplification
