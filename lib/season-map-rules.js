'use strict';
// Map layouts are shared. Each native profile supplies only its differing tables.
const scope = require('./land-scope');
const rules = require('./season-rules');
const nativeProfiles = { s2: require('../data/seasons/s2/defenders.json') };

function mapProfile(serverId) {
  const sid = Number(serverId) || scope.current();
  return rules.rulesForId(sid).mapProfile;
}
function nativeProfile(profile) {
  if (profile === 's1') return null;
  const data = nativeProfiles[profile];
  if (!data) throw new Error('Unknown season map profile: ' + profile);
  return data;
}
function isS2(serverId) { return mapProfile(serverId) === 's2'; }
function cityFor(city, serverId) {
  if (!city) return city;
  const profile = mapProfile(serverId), native = nativeProfile(profile);
  if (!native) return city;
  const override = native.cityOverrides[String(city.wid)];
  if (override && Number(city.city_type) === 8) {
    if (Number(city.param) !== override.originalParam && Number(city.param) !== override.param)
      throw new Error('Unexpected ' + profile + ' city parameter: ' + city.wid);
    return { ...city, param: override.param, durability_max: override.durabilityMax, defenderSeason: profile };
  }
  if (Number(city.city_type) === 7) {
    const parent = native.cityOverrides[String(city.belong_city)];
    if (parent) return { ...city, param: 80000 + parent.param % 100, defenderSeason: profile };
  }
  return { ...city, defenderSeason: profile };
}
function landWaves(level, serverId) {
  const native = nativeProfile(mapProfile(serverId));
  if (!native) return null;
  const profile = native.land[String(level)];
  return profile ? Array(profile.count).fill(profile.soldiers) : null;
}
module.exports = { isS2, mapProfile, nativeProfile, cityFor, landWaves };
