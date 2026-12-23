'use strict';

// Tb_sys_junxian 的 id=1 供客户端立国条件和郡县归属查询。
function countyRow(sid) {
  const world = require('./world');
  const siege = require('./npc-siege');
  const protection = require('./nation-protection');
  const groups = protection.countyGroups();
  const owners = new Map(siege.owned(sid).map(s => [Number(s.wid), Number(s.unionId) || 0]));
  const protectedIds = new Set();
  for (const nation of require('./nation').activeNations(sid)) {
    for (const id of protection.protectedCountyIds(nation)) protectedIds.add(Number(id));
  }
  const entries = [];
  for (const j of world.mapJunxian()) {
    const id = Number(j.junxian_id);
    const center = Number(j.center[0]) * 10000 + Number(j.center[1]);
    const owner = owners.get(center) || 0;
    const cities = groups.get(id) || [];
    const all = owner && cities.length && cities.every(c => owners.get(Number(c.wid)) === owner) ? 1 : 0;
    entries.push([id, owner, all, 0, protectedIds.has(id) && all ? 1 : 0].join(','));
  }
  return [1, entries.join(';') + ';'];
}

module.exports = { countyRow };
