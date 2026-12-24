'use strict';
// 5★ 卡「一次只用一张」回归：76 战法进阶 5★ 最多吃 1 张；83 武将进阶一次只加 1 阶、只吃 1 张。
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

  // ---------- 83 武将进阶 ----------
  const U1 = 993001;
  const c1 = {
    userid: U1, serverId: sid, name: 'single-adv', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    heroes: [mkHero(850001, 100002), mkHero(850002, 100002), mkHero(850003, 100002)],
  };
  world.upsertCharacter(c1);

  let r = world.advanceHero(U1, sid, 850001, [850002, 850003]);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.steps, 1, '一次只能进阶 1 阶');
  assert.equal(r.removed.length, 1, '一次只能吃 1 张材料卡');
  assert.equal(r.removed[0], 850002, '只吃列表第一张');
  let ch = world.getCharacter(U1, sid);
  assert.equal(ch.heroes.find((h) => h.id === 850001).advanceNum, 1);
  assert(ch.heroes.some((h) => h.id === 850003), '第二张材料卡必须原样留在背包');
  assert.equal(r.skipped, 1);

  // 已进阶素材卡：2 红卡当材料 → 只扣 1 张，目标 +1 阶，返还 1 红卡
  const U2 = 993002;
  const c2 = {
    userid: U2, serverId: sid, name: 'single-adv-red', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    heroes: [mkHero(850011, 100003), mkHero(850012, 100003, { advanceNum: 2 })],
  };
  world.upsertCharacter(c2);
  r = world.advanceHero(U2, sid, 850011, [850012]);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.steps, 1);
  assert.equal(r.removed.length, 1);
  assert(r.refund && r.refund.advanceNum === 1, '2 红素材卡扣 1 张应返还 1 红卡');
  ch = world.getCharacter(U2, sid);
  assert.equal(ch.heroes.find((h) => h.id === 850011).advanceNum, 1, '只加 1 阶，不能一次吃 2 红');
  const back = ch.heroes.find((h) => h.id === r.refund.id);
  assert(back && back.advanceNum === 1 && Number(back.heroId) === 100003, '返还卡应为 1 红同名卡');

  // 满红（5 红）素材卡 → 扣 1 张，返还 4 红
  const U3 = 993003;
  const c3 = {
    userid: U3, serverId: sid, name: 'single-adv-full', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    heroes: [mkHero(850021, 100004), mkHero(850022, 100004, { advanceNum: 5 })],
  };
  world.upsertCharacter(c3);
  r = world.advanceHero(U3, sid, 850021, [850022]);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.steps, 1);
  assert(r.refund && r.refund.advanceNum === 4, '满红素材卡只扣 1 张应返还 4 红卡');
  ch = world.getCharacter(U3, sid);
  assert.equal(ch.heroes.find((h) => h.id === 850021).advanceNum, 1);

  // ---------- 76 战法进阶 ----------
  const U4 = 993004;
  const skill = 200109;
  const c4 = {
    userid: U4, serverId: sid, name: 'single-improve', cityWid: 3870472,
    res: { skill: 0 }, armies: [], builds: [],
    researchedSkills: { [skill]: { num: 1, progress: 10 } },
    heroes: [
      mkHero(860001, 100002), mkHero(860002, 100003), mkHero(860003, 100004), // 三张 5★
      mkHero(860011, 100001), mkHero(860012, 100001), mkHero(860013, 100001), mkHero(860014, 100001), // 四张 4★
      mkHero(860021, 100005, { advanceNum: 5 }), // 满红 5★
    ],
  };
  world.upsertCharacter(c4);

  // 3 张 5★ 一起发上来 → 只吃第一张 +30，progress 10→40，另两张不动
  r = world.improveSkill(U4, sid, skill, [860001, 860002, 860003]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.removed.length, 1, '同一次 76 只能消耗 1 张 5★');
  assert.equal(r.removed[0].uid, 860001);
  assert.equal(r.progress, 40, '5★ 一张 +30');
  ch = world.getCharacter(U4, sid);
  assert(ch.heroes.some((h) => h.id === 860002) && ch.heroes.some((h) => h.id === 860003), '剩余 5★ 不消耗');

  // 混合：满红 5★ + 1 张 4★ → 5★ 只扣 1 张（返 4 红）+30，4★ 按该战法 normal_exp(200109=10) +10
  r = world.improveSkill(U4, sid, skill, [860021, 860014]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.removed.length, 2);
  assert.equal(r.refunded.length, 1);
  assert.equal(r.refunded[0].advanceNum, 4, '满红 5★ 只扣 1 张，返 4 红');
  assert.equal(r.progress, 80);

  // 4★ 批量仍按客户端选择吃：3 张各 +10 → 封顶 100
  r = world.improveSkill(U4, sid, skill, [860011, 860012, 860013]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.removed.length, 2, '进度 80 时第 3 张 4★ 不再消耗（到 100 封顶）');
  assert.equal(r.progress, 100);

  console.log('PASS single-material rules (76 improve + 83 advance)');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
