'use strict';
/**
 * 寻找地点：协议 5196（客户端 GET_FIELD_NO_OWNER）。
 * 客户端在本地附近候选地块（按等级/资源类型筛选、按距离排序）基础上，
 * 把 [目标等级, 是否仅无主, 候选 wid 列表, [[资源类型...]]] 发给服务端；
 * 服务端按真实归属/地形确认后，原样回传 [等级, 仅无主, 命中 wid(最多10), [资源类型列表]]。
 * 客户端拿到 packet[2] 后逐个 locateCoordinate 定位。
 */
const world = require('./world');
const RES_ID = { '木': 1, '石': 2, '铁': 3, '粮': 4 };

function reply(serverId, p) {
  if (!Array.isArray(p) || p.length < 3) {
    return { reply: [5196, null], note: '寻找地点参数无效' };
  }
  const level = Number(p[0]) || 0;
  const onlyFree = Number(p[1]) === 1;
  const candidates = Array.isArray(p[2]) ? p[2] : [];
  const resArg = Array.isArray(p[3]) && Array.isArray(p[3][0]) ? p[3][0] : [];
  const resSet = new Set(resArg.map(Number).filter(n => n > 0));
  const out = [];
  const seen = new Set();
  for (let i = 0; i < candidates.length && out.length < 10; i++) {
    const wid = Number(candidates[i]) || 0;
    if (!wid || seen.has(wid)) continue;
    seen.add(wid);
    const info = world.landInfo(wid);
    if (!info || info.city || info.road || info.empty || info.terrain === '水域') continue;
    const land = world.getLand(wid, serverId);
    const effLevel = Number((land && land.level) || info.level || 0);
    if (level && effLevel !== level) continue;
    if (resSet.size && !resSet.has(RES_ID[info.resType] || 0)) continue;
    if (onlyFree && Number(land && land.owner) > 0) continue;
    out.push(wid);
  }
  return { reply: [5196, [p[0], p[1], out, p[3]]], note: '寻找地点命中 ' + out.length + ' 个' };
}

module.exports = { reply };
