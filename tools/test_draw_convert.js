'use strict';
// 招募「转化经验」自动转化测试（在临时副本上跑，不碰线上 data）
// 2026-12-23：勾选转化经验且上限≥星级时，3★及以下首次获得也应转化，不能只转重复卡。
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'draw-convert-'));
let pass = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { throw new Error(msg + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}
try {
  const root = path.resolve(__dirname, '..');
  for (const dir of ['lib', 'data', 'cfg', 'config']) if (fs.existsSync(path.join(root, dir))) fs.cpSync(path.join(root, dir), path.join(tmp, dir), { recursive: true });
  const file = path.join(tmp, 'data/characters.json');
  const all = JSON.parse(fs.readFileSync(file));
  const base = Object.values(all)[0];
  delete base.armies;
  base.heroes = [];
  base.cardExtractInfo = {};
  base.gachaPity = {};
  base.res = { ...(base.res || {}), hufu: 10000000, money: 10000000, skill: 0, wood: 10000000, iron: 10000000, food: 10000000 };
  delete base.recruitLetters;
  delete base.activityRecruitLetters;
  fs.writeFileSync(file, JSON.stringify({ [`${base.userid}:${base.serverId}`]: base }));
  const w = require(path.join(tmp, 'lib/world'));
  const sr = require(path.join(tmp, 'lib/season-rules'));
  const uid = base.userid, sid = base.serverId;
  const H3 = 100104; // 刘虞 3★（截图）
  const H3b = 100751; // 吕范 3★
  const H4 = 100068; // 张飞 4★
  const H5 = 100002; // 5★

  ok(sr.rulesForId(sid).recruitConvertMaxStar >= 3, '赛季允许 3★ 自动转化上限', sr.rulesForId(sid).recruitConvertMaxStar);

  console.log('\n[场景 1] 3★ 首次获得 + 转化上限 3 → 应自动转化');
  let r = w.drawHeroes(uid, sid, 1, [H3], undefined, { convertMaxStar: 3 });
  ok(r.ok, '抽卡成功', r.error);
  ok(r.rows.length === 1 && r.rows[0][0] === 0 && r.rows[0][1] === H3 && r.rows[0][2] > 0, '回转化行 [0,heroId,exp,...]', r.rows);
  ok(r.newHeroes.length === 0, '不产生新武将', r.newHeroes.length);
  let c = w.getCharacter(uid, sid);
  ok(c.heroes.length === 0, '武将未入库', c.heroes.length);
  const exp1 = r.rows[0][2];
  ok(Number(c.res.skill) === exp1, `战法经验入账 +${exp1}`, c.res.skill);

  console.log('\n[场景 2] 3★ 五连（含同卡重复）+ 转化上限 3 → 5 次全转化');
  r = w.drawHeroes(uid, sid, 5, [H3, H3b], undefined, { convertMaxStar: 3 });
  ok(r.ok && r.rows.length === 5, '五连成功', r.rows && r.rows.length);
  ok(r.rows.every(x => x[0] === 0 && x[2] > 0), '5 行全部为转化行', r.rows);
  c = w.getCharacter(uid, sid);
  ok(c.heroes.length === 0, '五连后无 3★ 入库', c.heroes.length);

  console.log('\n[场景 3] 未勾选转化（convertMaxStar=0）→ 3★ 正常入库');
  r = w.drawHeroes(uid, sid, 1, [H3], undefined, { convertMaxStar: 0 });
  ok(r.ok && r.rows[0][0] !== 0 && r.rows[0][2] === 0, '回新卡行 [uid,heroId,0,...]', r.rows);
  ok(r.newHeroes.length === 1, '返回新武将', r.newHeroes.length);
  c = w.getCharacter(uid, sid);
  ok(c.heroes.length === 1 && Number(c.heroes[0].heroId) === H3, '3★ 入库 1 张', c.heroes.length);

  console.log('\n[场景 4] 已有 3★ 再抽 + 未勾选 → 按原逻辑作为新卡入库（不误转）');
  r = w.drawHeroes(uid, sid, 1, [H3], undefined, { convertMaxStar: 0 });
  ok(r.ok && r.rows[0][0] !== 0 && r.rows[0][2] === 0, '未勾选不转化', r.rows);
  c = w.getCharacter(uid, sid);
  ok(c.heroes.length === 2, '入库 2 张', c.heroes.length);

  console.log('\n[场景 5] 勾选上限 3 → 4★ 不转化；勾选上限 4 → 4★ 首次也转化');
  r = w.drawHeroes(uid, sid, 1, [H4], undefined, { convertMaxStar: 3 });
  ok(r.ok && r.rows[0][0] !== 0 && r.rows[0][2] === 0, '上限3不转4★', r.rows);
  r = w.drawHeroes(uid, sid, 1, [H4], undefined, { convertMaxStar: 4 });
  ok(r.ok && r.rows[0][0] === 0 && r.rows[0][2] > 0, '上限4转4★', r.rows);

  console.log('\n[场景 6] 5★ 即使上限 4 也不自动转化');
  r = w.drawHeroes(uid, sid, 1, [H5], undefined, { convertMaxStar: 4 });
  ok(r.ok && r.rows[0][0] !== 0 && r.rows[0][2] === 0, '5★ 入库', r.rows);

  console.log(`\nPASS draw convert: ${pass} checks (3★首次/五连/未勾选/4★/5★)`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
