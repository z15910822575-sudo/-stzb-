'use strict';

/**
 * Client-driven handlers for the small-map protocol family.
 *
 * 262 MINI_MAP_REGION_INFO returns ten sections. The client caches these as
 * NPC city, NPC detail, union-member, seasonal-player and event overlays. Only
 * the NPC city ownership section has a local source of truth today; the other
 * sections must stay empty until their corresponding server models exist.
 */

// 客户端 db_data.common_data.MapAreaRelation。FREE_CAMP(9) 为蓝色阵营。
const MAP_RELATION = Object.freeze({ OWN_SELF: 1, FREE_ALLY: 2, FREE_ENEMY: 4 });

function emptyRegionInfo() {
  return [{}, {}, {}, {}, [], [], [], [], {}, []];
}

// 261 contains every named city center across the world, plus player cities.
// Districts, resource tiles and player-built forts are not world-map city icons.
function worldCityRows(world, serverId=1) {
  const states = world.mapCityState(serverId) || {};
  const rows = {};
  for (const city of world.mapCities()) {
    if (Number(city.city_type) !== 8 || !(Number(city.param) < 70000)) continue;
    const state = states[city.wid] || {};
    rows[city.wid] = [Number(state.union_id) || 0, city.name || '', 0, 0, Number(state.owner) || 0, ''];
  }
  return rows;
}

function regionInfo(stateId, world, bClass, serverId=1, viewerUid=0) {
  const payload = emptyRegionInfo();
  const id = Number(stateId) || 0;
  if (id < 1 || id > 13) return payload;

  const cityStates = world.mapCityState(serverId) || {};
  const unions = require('./union');
  const centers = new Map(world.mapCities()
    .filter(c => Number(c.city_type) === 8 && Number(c.param) < 70000)
    .map(c => [Number(c.wid), c]));
  for (const [wid, state] of Object.entries(cityStates)) {
    const unionId = Number(state?.union_id) || 0;
    const w = Number(wid);
    if (!unionId || !centers.has(w)) continue;
    if (world.regionAt(Math.floor(w / 10000), w % 10000).id !== id) continue;
    const union = unions.getUnion(unionId);
    if (!union || Number(union.serverId) !== Number(serverId)) continue;
    // Segment 0 contains NPC city ownership. Its second field is the union name.
    payload[0][w] = [unionId, union.name || '', 0, 0, Number(state.owner) || 0, ''];
  }

  // Native segment 2 is a map of player city wid to MapAreaRelation.
  // Segment 4 supplies the allied city labels used by the state view.
  const viewer = world.getCharacter(viewerUid, serverId);
  const viewerUnion = Number(viewer?.unionId) || 0;
  for (const c of world.listCharacters(serverId)) {
    const wid = Number(c.cityWid) || 0;
    if (!wid) continue;
    const sameUnion = viewerUnion > 0 && Number(c.unionId) === viewerUnion;
    // 在野玩家仍是其他玩家，不能使用蓝色 FREE_CAMP。
    const relation = Number(viewerUid) > 0 && Number(c.userid) === Number(viewerUid)
      ? MAP_RELATION.OWN_SELF : sameUnion ? MAP_RELATION.FREE_ALLY : MAP_RELATION.FREE_ENEMY;
    payload[2][wid] = relation;
    if (sameUnion) payload[4].push([wid, 1, c.name || '', 0]);
  }
  return payload;
}

module.exports = { emptyRegionInfo, worldCityRows, regionInfo };
