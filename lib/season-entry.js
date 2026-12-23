'use strict';

// 后续赛季的角色由赛季结算转入。
function isInitialSeason(server) {
  return !!server && require('./season-rules').rulesFor(server).freeCreation;
}
function hasRole(char) {
  return Number(char?.createTime) > 0;
}
function visible(server, char) {
  return isInitialSeason(server) || (!!server && hasRole(char));
}
function isMaintenance(server) {
  return server?.status === 'maintenance';
}
function entryError(server) {
  if (!server) return '区服不存在，请重新选择';
  return isMaintenance(server) ? '区服维护中，请稍后再试' : '';
}
function canCreate(server, seasonTransfer = false) {
  return !!server && (isInitialSeason(server) || seasonTransfer === true);
}
// The classic client groups servers by the S<number> prefix of combine_name.
// Keep the name unique per server so separate servers never become one group.
function classicListGroupName(server) {
  const number = require('./card-pack-seasons').classicSeasonNumber(server);
  if (number <= 1) return '';
  return `S${number} ${server.id}区 ${server.name || ''}`.trim();
}
module.exports = { isInitialSeason, hasRole, visible, canCreate, isMaintenance, entryError, classicListGroupName };
