'use strict';

// S1 洛阳显示测试。仅提供阵营外观，不改变城池归属和攻占规则。
const LUOYANG = 5010501;
const TSLH_DZ_AI = 48; // 客户端 UserForceType.TSLH_DZ_AI

function isS1(serverId) {
  const server = require('./servers').get(serverId);
  return require('./season-rules').rulesFor(server).npcFactionPreview;
}

function isPreviewCity(city, serverId) {
  return !!city && isS1(serverId) &&
    (Number(city.wid) === LUOYANG || Number(city.belong_city) === LUOYANG);
}

function forceFor(city, serverId, state) {
  if (!isPreviewCity(city, serverId) || Number(state?.ownerUid) ||
      Number(state?.unionId) || Number(state?.capturedAt)) return 0;
  return TSLH_DZ_AI;
}

module.exports = { LUOYANG, TSLH_DZ_AI, isPreviewCity, forceFor };
