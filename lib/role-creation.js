'use strict';

const world = require('./world');
const servers = require('./servers');
const { classicSeasonNumber } = require('./card-pack-seasons');

/** Native 99991 new-user packet, consumed by LoginData._dealLoginData and
 * CreateRoleData._setLoginPacket. Normal-role packets use a different layout.
 * Index 2 selects new-user flow; index 23 disables automatic province selection.
 */
function selectionPacket(userid, serverId, now = Math.floor(Date.now() / 1000)) {
  const server = servers.get(serverId);
  const characters = world.listCharacters(serverId).filter(c => c.createTime);
  const regions = world.birthRegions(serverId).map(region => ({
    region_id: Number(region.region_id),
    state: 0,
    member_count: characters.filter(c => Number(c.regionId) === Number(region.region_id)).length,
    bandit_state: 0,
    dongzhuo_state: 0,
  }));
  return [1, [Number(userid), now, now, 28800], 0, 0, '', 0, 0,
    // The installed client has map_game_data/1. Index 2 requests missing map assets.
    classicSeasonNumber(server), 2001, 0, regions, [], 0, 0, [[], [], []], '', '', '', 0, '',
    Number(serverId), 0, 0, '1'];
}

module.exports = { selectionPacket };
