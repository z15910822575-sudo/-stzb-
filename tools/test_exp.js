'use strict';
/**
 * 武将经验规则单测
 *   node tools/test_exp.js
 *
 * 覆盖：阈值表、升级结转、40 级封顶、杀敌数平分、等级差衰减、
 *       hpMax 同步、真实 resolveBattle 战后经验落入存档。
 */
const assert = require('assert');
const w = require('../lib/world');

let passed = 0;
function ok(name, fn) {
  try { fn(); passed++; console.log(`  OK   ${name}`); }
  catch (e) { console.error(`  FAIL ${name}: ${e.message}`); process.exitCode = 1; }
}

console.log('== 武将经验单测 ==');

ok('阈值表：1→2=62、19→20=32000，40 级无下一级', () => {
  assert.strictEqual(w.expToNext(1), 62);
  assert.strictEqual(w.expToNext(10), 12160);
  assert.strictEqual(w.expToNext(19), 32000);
  assert.strictEqual(w.expToNext(40), Infinity);
});

ok('刚好够 62 → 升 2 级、经验清零', () => {
  const h = { level: 1, exp: 0, hp: 100 };
  const r = w.grantHeroExp(h, 62);
  assert.deepStrictEqual([r.from, r.to, r.levels, h.exp], [1, 2, 1, 0]);
});

ok('100 经验 → 连升 2 级（2→3 仅需 10）并结转 28', () => {
  const h = { level: 1, exp: 0, hp: 100 };
  const r = w.grantHeroExp(h, 100);
  assert.deepStrictEqual([h.level, h.exp, r.levels], [3, 28, 2]);
});

ok('2→3 只需 10（公开表值），连升路径正确', () => {
  const h = { level: 2, exp: 0, hp: 200 };
  w.grantHeroExp(h, 10);
  assert.strictEqual(h.level, 3);
  assert.strictEqual(h.exp, 0);
});

ok('大额经验可连升多级，结转小于下一级阈值', () => {
  const h = { level: 1, exp: 0, hp: 100 };
  const r = w.grantHeroExp(h, 100000);
  assert.ok(r.levels >= 5, `连升 ${r.levels} 级`);
  assert.ok(h.exp < w.expToNext(h.level), `结转 ${h.exp} 应小于 ${w.expToNext(h.level)}`);
});

ok('升级同步 hpMax = 等级×100，但不自动补兵', () => {
  const h = { level: 1, exp: 0, hp: 40, hpMax: 100 };
  w.grantHeroExp(h, 62);
  assert.strictEqual(h.level, 2);
  assert.strictEqual(h.hpMax, 200);
  assert.strictEqual(h.hp, 40, '升级不白送兵力');
});

ok('40 级封顶：不再获得经验，经验归零', () => {
  const h = { level: 40, exp: 1234, hp: 4000 };
  const r = w.grantHeroExp(h, 999999);
  assert.deepStrictEqual([r.levels, h.level, h.exp], [0, 40, 1234]);
  const h2 = { level: 39, exp: 0, hp: 3900 };
  w.grantHeroExp(h2, 999999);
  assert.strictEqual(h2.level, 40);
  assert.strictEqual(h2.exp, 0);
});

ok('平分：杀敌 100 / 3 人 = 每人 33', () => {
  const list = [{ id: 1, heroId: 1, level: 1 }, { id: 2, heroId: 2, level: 1 }, { id: 3, heroId: 3, level: 1 }];
  const g = w.battleExpGain(list, 100, 1);
  assert.deepStrictEqual(g.map((x) => x.gain), [33, 33, 33]);
});

ok('等级差 >5 衰减 50%', () => {
  const list = [{ id: 1, heroId: 1, level: 1 }, { id: 2, heroId: 2, level: 20 }, { id: 3, heroId: 3, level: 12 }];
  const g = w.battleExpGain(list, 3000, 4);
  // 地块 4 级：1 级差 3 不衰减；20 级差 16、12 级差 8 均衰减
  assert.deepStrictEqual(g.map((x) => x.gain), [1000, 500, 500]);
});

ok('40 级武将不获得战斗经验', () => {
  const g = w.battleExpGain([{ id: 1, heroId: 1, level: 40 }], 1000, 5);
  assert.strictEqual(g[0].gain, 0);
});

ok('无杀敌不给经验（0 兵平局）', () => {
  assert.deepStrictEqual(w.battleExpGain([{ id: 1, level: 1 }], 0, 1), []);
});

/* --- 真实战斗链路：临时角色，测后恢复存档 --- */
const fs = require('fs');
const path = require('path');
const CHAR_FILE = w.CHAR_FILE;
const backup = fs.readFileSync(CHAR_FILE);
try {
  const uid = 999888777;
  const sid = 9998;
  const { char: c } = w.ensureCharacter(uid, sid, 'exp-test');
  c.cityWid = 3870472;
  c.heroes = [1, 2, 3].map((i) => ({ id: 990100 + i, heroId: 100003, level: 1, exp: 0, hp: 1000, hpMax: 1000, skills: [] }));
  c.armies = [{ armyId: 999880001, front: 990101, middle: 990102, base: 990103, resideWid: 3870472, formation: 0, morale: 100 }];
  c.forts = [];
  w.saveChars();
  const r = w.resolveBattle(c, c.armies[0], 3870473, 2);
  ok('真实战斗：战后 expGains 非空且经验写入存档本体', () => {
    assert.ok(Array.isArray(r.expGains) && r.expGains.length === 3, '应有 3 条经验记录');
    const sum = r.expGains.reduce((a, g) => a + g.gain, 0);
    assert.ok(sum > 0, `杀敌经验应 > 0，实为 ${sum}`);
    assert.strictEqual(sum, Math.floor(r.enemyLoss / 3) * 3, '经验总和应等于杀敌数平分');
    for (const h of c.heroes) {
      assert.ok((Number(h.exp) || 0) > 0 || h.level > 1, `武将 ${h.id} 经验应写入存档`);
    }
  });
  ok('真实战斗：升级后 hpMax 与 level 一致', () => {
    for (const h of c.heroes) assert.strictEqual(h.hpMax, Math.max(100, h.level * 100));
  });

  // 续战（首轮平局后走 resumeDueBattles）同样要给经验
  const PENDING_FILE = path.join(path.dirname(CHAR_FILE), 'pending_battles.json');
  const pendingBackup = fs.existsSync(PENDING_FILE) ? fs.readFileSync(PENDING_FILE) : null;
  try {
    w.addPendingBattle({ userid: uid, serverId: sid, wid: 3870474, level: 2,
      armyId: c.armies[0].armyId, aRemain: 500, bRemain: 200 });
    const done = w.resumeDueBattles(Math.floor(Date.now() / 1000) + 1000)
      .filter((x) => Number(x.userid) === uid);
    ok('续战同样按杀敌给经验并回传 expGains/heroIds', () => {
      assert.ok(done.length >= 1, '应处理到该续战');
      const g = done[0].expGains;
      assert.ok(Array.isArray(g) && g.length === 3, '应有 3 条经验记录');
      assert.ok(g.some((x) => x.gain > 0), '续战杀敌应产生经验');
      assert.strictEqual((done[0].heroIds || []).length, 3);
    });
  } finally {
    if (pendingBackup) fs.writeFileSync(PENDING_FILE, pendingBackup);
    else if (fs.existsSync(PENDING_FILE)) fs.unlinkSync(PENDING_FILE);
    w.reset();
  }
} finally {
  fs.writeFileSync(CHAR_FILE, backup);
  w.reset();
}

console.log(`通过 ${passed} 项；存档已恢复 ${path.basename(CHAR_FILE)}`);
