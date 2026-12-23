'use strict';

const bClass = require('./b-class');
const tianxiaConfig = require('./tianxia-config');

// 客户端门禁是登录包里的 Tb_sys_user_config 布尔位，不是 871 的 state：
//   SysUserConfigType.USER_BLACK_MARKET   = 2  → 市井
//   SysUserConfigType.HERO_TYPE_OPEN_STATE = 5 → 兵种（含重骑兵）
// 官方口径：对应的天下大势阶段达成后置 1。市井看「太后饮鸩」(基础 id 4)，
// 兵种看「十八路诸侯」(基础 id 6)，都由客户端 getProgressCfgIdByActionType 反查得到。
const GATES = [
  { index: 2, progressBaseId: 4 },
  { index: 5, progressBaseId: 6 },
];

// 登录样本中，天下完成状态同时包含 26 号开关和 28 号完成列表。
// 26 号行在完成天下的原服样本中为 [26, 1, '']。
function configRow(openTime, serverId) {
  const rows = bClass.seasonProgress(openTime, serverId);
  const ids = [...new Set(rows
    .filter(p => Number(p.state) === 1)
    .map(p => Number(p.progress_id))
    .filter(id => Number.isInteger(id) && id > 0))];
  const t = Number(openTime) || Number(require('./servers').list()[0]?.openTime) || 0;
  const configs = ids.map(id => tianxiaConfig.byProgressId(id, t)).filter(Boolean);
  const byId = new Map(configs.map(c => [c.cfgId, c]));
  let mainEnd = configs[0];
  const visited = new Set();
  while (mainEnd && !visited.has(mainEnd.cfgId)) {
    visited.add(mainEnd.cfgId);
    const next = byId.get(mainEnd.next);
    if (!next) break;
    mainEnd = next;
  }
  // The client may check either base IDs or the season-specific config IDs.
  const completed = [...new Set([...ids, ...configs.map(c => c.cfgId)])];
  const prefix = ids.length ? Math.floor(ids[0] / 1000) * 1000 : 0;
  const mainId = mainEnd ? prefix + (Number(mainEnd.cfgId) % 1000) : 0;
  return [28, mainId, completed.join(',')];
}

function gateRows(openTime, serverId) {
  const finished = new Set(bClass.seasonProgress(openTime, serverId)
    .filter(p => Number(p.state) === 1)
    .map(p => Number(p.progress_id) % 1000));
  return GATES.filter(g => finished.has(g.progressBaseId)).map(g => [g.index, 1, '']);
}

function configRows(openTime, serverId) {
  const progress = configRow(openTime, serverId);
  const rows = [[26, progress[2] ? 1 : 0, ''], progress];
  return rows.concat(gateRows(openTime, serverId));
}

function updates(openTime, serverId) {
  return configRows(openTime, serverId).map(([id, num, str]) =>
    [2, 'Tb_sys_user_config', [0, id, 1, num, 2, str]]);
}

module.exports = { configRow, configRows, updates };
