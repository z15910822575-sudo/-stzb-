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
function canCreate(server, seasonTransfer = false) {
  return !!server && (isInitialSeason(server) || seasonTransfer === true);
}
module.exports = { isInitialSeason, hasRole, visible, canCreate };
