'use strict';
/**
 * 主线/系统任务直接赠送战法的奖励编码解析。
 * 官方原生任务 rewards 中，直接赠送的已解锁战法以 itemId = skillId * 1000 + 19 编码
 * （如冲车 skillId=200187 -> 奖励 ID 200187019，突击 200638019，谋攻 200639019）。
 * 严格校验 skill_table.json 与 skill_research.json 中均存在该 skillId，避免把其它道具/武将编码误当战法发放。
 */
const fs = require('fs');
const path = require('path');

let cache = null;
function tables(dataDir) {
  if (cache && cache.dataDir === dataDir) return cache;
  const load = (name) => {
    try { return JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8')); } catch (_) { return {}; }
  };
  cache = { dataDir, skillTable: load('skill_table.json'), research: load('skill_research.json') };
  return cache;
}

/** 返回可入库的 skillId；不是已知战法奖励编码则返回 0（继续走原有兜底逻辑，绝不误吞）。 */
function parseSkillRewardId(itemId, dataDir = path.join(__dirname, '..', 'data')) {
  const n = Number(itemId);
  if (!Number.isSafeInteger(n) || n <= 0 || n % 1000 !== 19) return 0;
  const skillId = Math.floor(n / 1000);
  if (skillId < 100000 || skillId >= 1000000) return 0;
  const t = tables(dataDir);
  if (!t.skillTable[String(skillId)]) return 0;
  const rc = t.research[String(skillId)];
  if (!rc || !(Number(rc.research_num) > 0)) return 0;
  return skillId;
}

module.exports = { parseSkillRewardId };
