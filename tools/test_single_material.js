'use strict';
// 5★ 卡整张消耗回归（用户 2026-12-24 口径）：
//   76 战法进阶：一次只处理一张 5★ 卡，这一张卡整张消耗（每张按星级给进度：5★=30%，2 红=3 张→90%），
//                同一次请求里其余 5★ 卡不消耗；3★/4★ 仍可批量。
//   83 武将进阶：一次只吃材料列表第一张卡，整张消耗（2 红同名卡=3 张→+3 阶，上限内加满，超额退卡）。
// 跑法：node tools/test_single_material.js （隔离 tmp 目录，不碰线上存档）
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

  // ---------- 83 武将进阶：多张材料只吃第一张，整张卡按张数加阶 ----------
  const U1 = 993001;
  const c1 = {
    userid: U1, serverId: sid, name: 'single-adv', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    heroes: [mkHero(850001, 100002), mkHero(850002, 100002), mkHero(850003, 100002)],
  };
  world.upsertCharacter(c1);
  let r = world.advanceHero(U1, sid, 850001, [850002, 850003]);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.steps, 1, '白板材料卡只加 1 阶');
  assert.equal(r.removed.length, 1, '一次只能吃 1 张材料卡');
  assert.equal(r.removed[0], 850002, '只吃列表第一张');
  let ch = world.getCharacter(U1, sid);
  assert.equal(ch.heroes.find((h) => h.id === 850001).advanceNum, 1);
  assert(ch.heroes.some((h) => h.id === 850003), '第二张材料卡必须原样留在背包');
  assert.equal(r.skipped, 1);

  // 2 红素材卡：整张消耗 = 3 张 → 目标一次 +3 阶，不返还
  const U2 = 993002;
  const c2 = {
    userid: U2, serverId: sid, name: 'single-adv-red', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    heroes: [mkHero(850011, 100003), mkHero(850012, 100003, { advanceNum: 2 })],
  };
  world.upsertCharacter(c2);
  r = world.advanceHero(U2, sid, 850011, [850012]);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.steps, 3, '2 红同名卡 = 3 张 → 一次 +3 阶');
  assert.equal(r.refund, null, '整张消耗不返还');
  ch = world.getCharacter(U2, sid);
  assert.equal(ch.heroes.find((h) => h.id === 850011).advanceNum, 3);
  assert(!ch.heroes.some((h) => h.id === 850012), '2 红素材卡整张被吃掉');

  // 满红（5 红 = 6 张）素材卡：目标 0→5 阶到顶，多出的 1 张退回 0 红卡
  const U3 = 993003;
  const c3 = {
    userid: U3, serverId: sid, name: 'single-adv-full', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    heroes: [mkHero(850021, 100004), mkHero(850022, 100004, { advanceNum: 5 })],
  };
  world.upsertCharacter(c3);
  r = world.advanceHero(U3, sid, 850021, [850022]);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.steps, 5, '满红 6 张，上限 5 阶，一次加满');
  assert(r.refund && r.refund.advanceNum === 0, '超出上限的 1 张退回 0 红同名卡');
  ch = world.getCharacter(U3, sid);
  assert.equal(ch.heroes.find((h) => h.id === 850021).advanceNum, 5);

  // ---------- 76 战法进阶 ----------
  const U4 = 993004;
  const skill = 200109; // normal_exp=10
  const c4 = {
    userid: U4, serverId: sid, name: 'single-improve', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    researchedSkills: { [skill]: { num: 1, progress: 10 } },
    heroes: [
      mkHero(860001, 100002), mkHero(860002, 100003), mkHero(860003, 100004), // 三张 5★ 白板
      mkHero(860011, 100001), mkHero(860012, 100001), mkHero(860013, 100001), mkHero(860014, 100001), // 四张 4★
      mkHero(860021, 100005, { advanceNum: 5 }), // 满红 5★（6 张）
    ],
  };
  world.upsertCharacter(c4);

  // 3 张 5★ 白板一起发上来 → 只吃第一张（整张=1 张）+30，progress 10→40，另两张不动
  r = world.improveSkill(U4, sid, skill, [860001, 860002, 860003]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.removed.length, 1, '同一次 76 只能处理 1 张 5★ 卡');
  assert.equal(r.removed[0].uid, 860001);
  assert.equal(r.progress, 40, '5★ 一张 +30');
  ch = world.getCharacter(U4, sid);
  assert(ch.heroes.some((h) => h.id === 860002) && ch.heroes.some((h) => h.id === 860003), '剩余 5★ 不消耗');

  // 4★ 批量仍按客户端选择吃：3 张各 +10
  r = world.improveSkill(U4, sid, skill, [860011, 860012, 860013]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.removed.length, 3, '4★ 批量不受限');
  assert.equal(r.progress, 70);

  // 满红 5★（6 张 = 180%）+ 1 张 4★：一张 5★ 卡整张吃掉直接封顶 100，4★ 不再消耗
  r = world.improveSkill(U4, sid, skill, [860021, 860014]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.removed.length, 1, '满红 5★ 一张卡就够，后面的 4★ 不消耗');
  assert.equal(r.removed[0].uid, 860021);
  assert.equal(r.refunded.length, 0, '整张消耗不返还');
  assert.equal(r.progress, 100);
  ch = world.getCharacter(U4, sid);
  assert(ch.heroes.some((h) => h.id === 860014), '4★ 未消耗');
  assert(!ch.heroes.some((h) => h.id === 860021), '满红 5★ 整张被吃掉');

  // 2 红 5★：整张消耗 = 3 张 → 30%×3 = 90%
  const U5 = 993005;
  const c5 = {
    userid: U5, serverId: sid, name: 'single-improve-red', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    researchedSkills: { [skill]: { num: 1, progress: 0 } },
    heroes: [mkHero(860031, 100002, { advanceNum: 2 }), mkHero(860032, 100003)],
  };
  world.upsertCharacter(c5);
  r = world.improveSkill(U5, sid, skill, [860031]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.removed.length, 1);
  assert.equal(r.refunded.length, 0, '2 红 5★ 整张消耗不返还');
  assert.equal(r.progress, 90, '2 红 5★ = 3 张 × 30% = 90%');
  ch = world.getCharacter(U5, sid);
  assert(!ch.heroes.some((h) => h.id === 860031), '2 红 5★ 整张被吃掉');
  r = world.improveSkill(U5, sid, skill, [860032]);
  assert.equal(r.progress, 100);

  console.log('PASS whole-card consumption (76 improve 5★ 30%/张 + 83 advance 整张按张数)');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
