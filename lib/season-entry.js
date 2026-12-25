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
// 维护白名单：区服维护时名单内的 sdkuid 仍可看到并进入。名单在 data/maintenance_whitelist.json，改后需重启。
let MAINT_WHITELIST = null;
function maintenanceWhitelist() {
  if (!MAINT_WHITELIST) {
    try {
      const arr = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'data', 'maintenance_whitelist.json'), 'utf8'));
      MAINT_WHITELIST = new Set((Array.isArray(arr) ? arr : []).map(String));
    } catch (e) { MAINT_WHITELIST = new Set(); }
  }
  return MAINT_WHITELIST;
}
function maintenanceBypass(sdkuid) {
  return !!sdkuid && maintenanceWhitelist().has(String(sdkuid));
}
function entryError(server, sdkuid) {
  if (!server) return '区服不存在，请重新选择';
  if (!isMaintenance(server)) return '';
  return maintenanceBypass(sdkuid) ? '' : '区服维护中，请稍后再试';
}
function canCreate(server, seasonTransfer = false) {
  return !!server && (isInitialSeason(server) || seasonTransfer === true);
}
// The classic client parses everything after S as an integer.
// Servers in the same season share a group and retain their individual IDs.
function classicListGroupName(server) {
  const number = require('./card-pack-seasons').classicSeasonNumber(server);
  if (number <= 1) return '';
  return `S${number}`;
}
module.exports = { isInitialSeason, hasRole, visible, canCreate, isMaintenance, maintenanceBypass, entryError, classicListGroupName };
