'use strict';
// 全服首开 5~9 级地奖励（用户 2026-12-25 口径）：每个区服、每个土地等级，
// 第一个占领该等级土地的玩家获得「等级 × 1000」虎符。记录落 data/land-first-rewards.json。
const fs = require('fs'), path = require('path');
const FILE = path.join(__dirname, '../data/land-first-rewards.json');
const LEVELS = [5, 6, 7, 8, 9];
const AMOUNT_PER_LEVEL = 1000;

function load() {
  const cached = require('./db-state').get(FILE);
  if (cached !== undefined) return cached;
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
}
function save(data) {
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(data, null, 2));
  fs.renameSync(FILE + '.tmp', FILE);
  require('./db-state').set(FILE, data);
}

// 返回 {uid,serverId,level,amount,mail} 表示本次触发了全服首开；否则 null。
function award(world, serverId, wid, level, uid) {
  const lv = Number(level) || 0;
  if (!LEVELS.includes(lv)) return null;
  const key = Number(serverId) + ':' + lv;
  const data = load();
  if (data[key]) return null;
  const c = world.getCharacter(Number(uid), Number(serverId));
  if (!c) return null;
  const amount = lv * AMOUNT_PER_LEVEL;
  data[key] = { uid: Number(uid), name: String(c.name || ''), wid: Number(wid),
    time: Math.floor(Date.now() / 1000), amount };
  save(data);
  const mail = require('./mail');
  const m = mail.send(Number(uid), Number(serverId), {
    sourceKey: 'land-first:' + key,
    title: '全服首开高级地奖励', from: '系统',
    body: '恭喜您全服首开 Lv' + lv + ' 土地，奖励 ' + amount + ' 虎符。',
    reward: [[98, amount]],
  });
  try { mail.flush && mail.flush(); } catch (_) { /* 落盘失败下次启动兜底 */ }
  return { uid: Number(uid), serverId: Number(serverId), level: lv, amount, mail: m };
}

module.exports = { award, load, LEVELS, AMOUNT_PER_LEVEL, FILE };
