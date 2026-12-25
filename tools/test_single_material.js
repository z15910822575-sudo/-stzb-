'use strict';
// 5★ 卡战法研究（76）回归 —— 用户 2026-12-25 核对官方口径：
//   官方战法研究一次可以放多张 5★ 卡（官方攻略举例：研究【深谋远虑】可一次消耗 3 个诸葛亮 / 18 张 4★），
//   按提交顺序逐张消耗，每张 5★ +30% 进度，整张卡按张数消耗（N 红 5★ = N+1 张 → 30%×(N+1)），
//   进度到 100 后停止，后面排队的卡不消耗（与客户端预览「将消耗N张武将卡提升X级战法研究等级」一致）。
//   （83 武将进阶的多张材料规则由 tools/test_hero_advance.js 覆盖）
// 跑法：NODE_PATH=/www/wwwroot/stzb-mock/node_modules node tools/test_single_material.js
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-single-material-'));
try {
  fs.cpSync(path.join(root, 'lib'), path.join(tmp, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'data'));
  if (fs.existsSync(path.join(root, 'config'))) fs.cpSync(path.join(root, 'config'), path.join(tmp, 'config'), { recursive: true });
  if (fs.existsSync(path.join(root, 'data', 'seasons'))) {
    fs.cpSync(path.join(root, 'data', 'seasons'), path.join(tmp, 'data', 'seasons'), { recursive: true });
  }
  const runtime = new Set(['characters', 'lands', 'battles', 'accounts', 'sessions', 'servers']);
  for (const f of fs.readdirSync(path.join(root, 'data'))) {
    if (!f.endsWith('.json')) continue;
    if (runtime.has(f.replace(/\.json$/, ''))) continue;
    const from = path.join(root, 'data', f);
    if (fs.statSync(from).size > 20 * 1024 * 1024) continue;
    fs.copyFileSync(from, path.join(tmp, 'data', f));
  }
  const schemaFile = path.join(root, 'data', 'table_schema_99991.txt');
  if (fs.existsSync(schemaFile)) fs.copyFileSync(schemaFile, path.join(tmp, 'data', 'table_schema_99991.txt'));
  fs.writeFileSync(path.join(tmp, 'data', 'characters.json'), '{}');

  const world = require(path.join(tmp, 'lib', 'world'));
  const sid = (require(path.join(tmp, 'lib', 'servers')).list()[0] || {}).id || 1;
  const main = (id) => world.heroInitialSkills(id);
  const mkHero = (id, heroId, extra) => Object.assign({
    id, heroId, level: 1, hp: 100, hpMax: 100, armyId: 0, advanceNum: 0,
    attrs: [0, 0, 0, 0], skills: main(heroId), getTime: 0,
  }, extra || {});

  // ---------- 76 战法研究：一次放 3 张 5★，3 张都要被识别消耗 ----------
  const skill = 200109; // normal_exp=10
  const U4 = 993004;
  const c4 = {
    userid: U4, serverId: sid, name: 'improve-multi-5star', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    researchedSkills: { [skill]: { num: 1, progress: 10 } },
    heroes: [
      mkHero(860001, 100002), mkHero(860002, 100003), mkHero(860003, 100004), // 三张 5★ 白板
      mkHero(860011, 100001), mkHero(860012, 100001), mkHero(860013, 100001), // 三张 4★
    ],
  };
  world.upsertCharacter(c4);

  // 3 张 5★ 白板一起发上来：10 → 40 → 70 → 100，三张全部消耗
  let r = world.improveSkill(U4, sid, skill, [860001, 860002, 860003]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.removed.length, 3, '3 张 5★ 一次全部识别并消耗');
  assert.deepEqual(r.removed.map((x) => x.uid), [860001, 860002, 860003]);
  assert.equal(r.progress, 100, '10% + 3×30% = 100%');
  let ch = world.getCharacter(U4, sid);
  assert(!ch.heroes.some((h) => [860001, 860002, 860003].includes(h.id)), '三张 5★ 都被吃掉');
  assert(ch.heroes.some((h) => h.id === 860011), '4★ 未动');

  // 进度 40（研究等级 Lv.4）+ 3 张 5★：40→70→100，吃到第 2 张就满，第 3 张不消耗
  // （对齐客户端预览「将消耗2张武将卡提升6级战法研究等级」）
  const U6 = 993006;
  world.upsertCharacter({
    userid: U6, serverId: sid, name: 'improve-multi-5star-cap', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    researchedSkills: { [skill]: { num: 1, progress: 40 } },
    heroes: [mkHero(861001, 100002), mkHero(861002, 100003), mkHero(861003, 100004)],
  });
  r = world.improveSkill(U6, sid, skill, [861001, 861002, 861003]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.removed.length, 2, '到 100 即停，只消耗 2 张');
  assert.equal(r.progress, 100);
  ch = world.getCharacter(U6, sid);
  assert(ch.heroes.some((h) => h.id === 861003), '第 3 张 5★ 留在背包');

  // 4★ 批量仍按客户端选择吃：3 张各 +10
  const U7 = 993007;
  world.upsertCharacter({
    userid: U7, serverId: sid, name: 'improve-4star-batch', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    researchedSkills: { [skill]: { num: 1, progress: 10 } },
    heroes: [mkHero(862001, 100001), mkHero(862002, 100001), mkHero(862003, 100001)],
  });
  r = world.improveSkill(U7, sid, skill, [862001, 862002, 862003]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.removed.length, 3, '4★ 批量不受限');
  assert.equal(r.progress, 40, '10% + 3×10% = 40%');

  // 满红 5★（6 张 = 180%）+ 1 张 4★：整张 5★ 直接封顶 100，后面的 4★ 不消耗
  const U8 = 993008;
  world.upsertCharacter({
    userid: U8, serverId: sid, name: 'improve-full-red', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    researchedSkills: { [skill]: { num: 1, progress: 70 } },
    heroes: [mkHero(863001, 100005, { advanceNum: 5 }), mkHero(863002, 100001)],
  });
  r = world.improveSkill(U8, sid, skill, [863001, 863002]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.removed.length, 1, '满红 5★ 一张卡就够，后面的 4★ 不消耗');
  assert.equal(r.removed[0].uid, 863001);
  assert.equal(r.refunded.length, 0, '整张消耗不返还');
  assert.equal(r.progress, 100);
  ch = world.getCharacter(U8, sid);
  assert(ch.heroes.some((h) => h.id === 863002), '4★ 未消耗');
  assert(!ch.heroes.some((h) => h.id === 863001), '满红 5★ 整张被吃掉');

  // 2 红 5★：整张消耗 = 3 张 → 30%×3 = 90%；再补 1 张 4★ 到 100
  const U5 = 993005;
  world.upsertCharacter({
    userid: U5, serverId: sid, name: 'improve-red-5star', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    researchedSkills: { [skill]: { num: 1, progress: 0 } },
    heroes: [mkHero(860031, 100002, { advanceNum: 2 }), mkHero(860032, 100003)],
  });
  r = world.improveSkill(U5, sid, skill, [860031]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.removed.length, 1);
  assert.equal(r.refunded.length, 0, '2 红 5★ 整张消耗不返还');
  assert.equal(r.progress, 90, '2 红 5★ = 3 张 × 30% = 90%');
  ch = world.getCharacter(U5, sid);
  assert(!ch.heroes.some((h) => h.id === 860031), '2 红 5★ 整张被吃掉');
  r = world.improveSkill(U5, sid, skill, [860032]);
  assert.equal(r.progress, 100);

  console.log('PASS 5★ multi-card research (76)：多张 5★ 同批识别消耗 / 100 即停 / 整张按张数折算');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(0); // world 模块带常驻句柄，跑完显式退出
