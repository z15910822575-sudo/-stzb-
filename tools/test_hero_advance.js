'use strict';
/**
 * 武将属性点 / 洗点 / 进阶 单测（协议 80 / 85 / 83）
 *
 * 硬证据部分（每点=100、列位、回包 None、83 吃同名卡）来自 8.3.8 原服会话日志：
 *   log_old_2 08:04:14 SEND [1017101,[1298400]] → 90005 删 1298400、目标卡 advance_num+1。
 * 自定义部分（每级 5 点、每阶 +10% 属性）从 data/hero_advance.json 读。
 * 私服 2026-12-09 16:42 曾因推送双层包装 Tb_user 更新让客户端抛 IndexError。
 *
 * 跑法：node tools/test_hero_advance.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CHARS = path.join(ROOT, 'data', 'characters.json');
const ADV = path.join(ROOT, 'data', 'hero_advance.json');

const w = require('../lib/world');
const schema = require('../lib/schema99991');

const charBackup = fs.readFileSync(CHARS);
const advBackup = fs.readFileSync(ADV);

let pass = 0;
let fail = 0;
function t(name, fn) {
  try { fn(); pass += 1; console.log(`  ✓ ${name}`); }
  catch (e) { fail += 1; console.log(`  ✗ ${name}\n      ${e.message}`); }
}

const all = JSON.parse(charBackup.toString());
const key = Object.keys(all)[0];
const c0 = all[key];
const UID = Number(c0.userid);
const SID = Number(c0.serverId);
if (!c0.heroes || !c0.heroes.length) {
  console.error('存档里没有武将，无法测试');
  process.exit(1);
}
const HERO_ID = c0.heroes[0].id;

console.log('== 武将属性点 / 进阶 ==');

// 测试不依赖存档历史状态：先把被测武将的属性点 / 进阶归零（finally 会恢复原文件）
{
  const ch = w.getCharacter(UID, SID);
  if (ch) for (const h of ch.heroes || []) { h.attrs = [0, 0, 0, 0]; h.advanceNum = 0; h.cleanPointTime = 0; }
}

try {
  t('配置读取：每级 5 点 / 每点 100 属性', () => {
    const c = w.heroAdvanceCfg();
    assert.strictEqual(c.pointPerLevel, 5);
    assert.strictEqual(c.statPerPoint, 100);
    assert.strictEqual(c.advance.maxTimes, 5);
  });

  t('每级给点、40 级封顶', () => {
    assert.strictEqual(w.heroPointTotal({ level: 1 }), 5);
    assert.strictEqual(w.heroPointTotal({ level: 8 }), 40);
    assert.strictEqual(w.heroPointTotal({ level: 99 }), 200);
  });

  t('新武将 point_left = 等级 × 5', () => {
    const h = w.getCharacter(UID, SID).heroes[0];
    assert.strictEqual(w.heroPointLeft(h), w.heroPointTotal(h));
  });

  t('分配 5 点谋略：attrs[2]=5，point_left 减 5', () => {
    const before = w.heroPointLeft(w.getCharacter(UID, SID).heroes[0]);
    const r = w.configHeroPoints(UID, SID, HERO_ID, [0, 0, 5, 0]);
    assert.strictEqual(r.ok, true, r.reason);
    assert.deepStrictEqual(r.attrs, [0, 0, 5, 0]);
    assert.strictEqual(r.left, before - 5);
  });

  t('90005 推送结构对齐原服：Tb_hero 列 15/17-20 + Tb_hero_temp 列 18', () => {
    w.resetHeroPoints(UID, SID, HERO_ID); // 上一条测试已用完点数
    const r = w.configHeroPoints(UID, SID, HERO_ID, [0, 1, 0, 0]);
    assert.strictEqual(r.ok, true, r.reason);
    const heroUp = r.pushes.find((p) => p[1] === 'Tb_hero');
    const tempUp = r.pushes.find((p) => p[1] === 'Tb_hero_temp');
    assert.ok(heroUp && tempUp, '缺推送');
    const cols = heroUp[2];
    const at = (n) => { const i = cols.indexOf(n); return i >= 0 ? cols[i + 1] : undefined; };
    assert.strictEqual(at(15), w.heroPointLeft(w.getCharacter(UID, SID).heroes[0]), '列15 point_left');
    assert.ok(at(17) > 0 && at(18) > 0 && at(19) > 0 && at(20) > 0, '列17-20 五维');
    assert.strictEqual(tempUp[2][1], HERO_ID);
    assert.strictEqual(tempUp[2][2], 18, 'temp 列18=config_points_plan');
    assert.strictEqual(tempUp[2][3], '0,0,1,0,0;', '方案串');
  });

  t('每点 100：谋略加成增加 500', () => {
    w.resetHeroPoints(UID, SID, HERO_ID);
    const h = w.getCharacter(UID, SID).heroes[0];
    const before = w.heroStatAdd(h, 2);
    const r = w.configHeroPoints(UID, SID, HERO_ID, [0, 0, 5, 0]);
    assert.strictEqual(r.ok, true, r.reason);
    const after = w.heroStatAdd(w.getCharacter(UID, SID).heroes[0], 2);
    assert.strictEqual(after - before, 500, `实际 ${after - before}`);
  });

  t('超额分配被拒，存档不变', () => {
    const before = w.heroPointLeft(w.getCharacter(UID, SID).heroes[0]);
    const r = w.configHeroPoints(UID, SID, HERO_ID, [9999, 0, 0, 0]);
    assert.strictEqual(r.ok, false);
    assert.match(r.reason, /不足/);
    assert.strictEqual(w.heroPointLeft(w.getCharacter(UID, SID).heroes[0]), before);
  });

  t('洗点：点数全退，方案串归零', () => {
    const r = w.resetHeroPoints(UID, SID, HERO_ID);
    assert.strictEqual(r.ok, true, r.reason);
    assert.deepStrictEqual(w.heroPointAttrs(w.getCharacter(UID, SID).heroes[0]), [0, 0, 0, 0]);
    assert.strictEqual(w.heroPointLeft(w.getCharacter(UID, SID).heroes[0]), w.heroPointTotal(w.getCharacter(UID, SID).heroes[0]));
    const tempUp = r.pushes.find((p) => p[1] === 'Tb_hero_temp');
    assert.strictEqual(tempUp[2][3], '0,0,0,0,0;');
  });

  // ★ 原服 83 的 p[0] 是目标卡、p[1] 是同名材料卡；材料卡被吃掉，不扣虎符。
  function ensureDuplicate() {
    const ch = w.getCharacter(UID, SID);
    const target = ch.heroes[0];
    let m = ch.heroes.find((x) => Number(x.id) !== Number(target.id)
      && Number(x.heroId) === Number(target.heroId) && !Number(x.armyId));
    if (!m) {
      m = { id: 990001, heroId: target.heroId, level: 1, hp: 100, hpMax: 100, armyId: 0 };
      ch.heroes.push(m);
    }
    return m.id;
  }

  t('进阶：吃同名卡、advance_num+1、属性按倍率提升', () => {
    const mid = ensureDuplicate();
    const h = w.getCharacter(UID, SID).heroes[0];
    h.advanceNum = 0;
    const beforeStat = w.heroStatAdd(h, 0);
    const r = w.advanceHero(UID, SID, HERO_ID, [mid]);
    assert.strictEqual(r.ok, true, r.reason);
    const h2 = w.getCharacter(UID, SID).heroes[0];
    assert.strictEqual(h2.advanceNum, 1);
    assert.strictEqual(w.heroStatAdd(h2, 0) > beforeStat, true);
    assert.strictEqual(r.removed[0], mid, '材料卡应被消耗');
    assert.ok(!w.getCharacter(UID, SID).heroes.some((x) => Number(x.id) === mid), '材料卡应从存档删除');
  });

  t('进阶推送对齐原服：删材料卡两张表 + 更新目标卡列29，无畸形 Tb_user', () => {
    const mid = ensureDuplicate();
    const r = w.advanceHero(UID, SID, HERO_ID, [mid]);
    assert.strictEqual(r.ok, true, r.reason);
    const dels = r.pushes.filter((p) => p[0] === 3);
    assert.ok(dels.some((p) => p[1] === 'Tb_hero' && p[2] === mid), '缺 Tb_hero 删除');
    assert.ok(dels.some((p) => p[1] === 'Tb_hero_temp' && p[2] === mid), '缺 Tb_hero_temp 删除');
    const up = r.pushes.find((p) => p[0] === 2 && p[1] === 'Tb_hero');
    assert.ok(up && up[2][up[2].indexOf(29) + 1] >= 2, '列29 advance_num 未推');
    const malformed = r.pushes.filter((p) => Array.isArray(p[2]) && p[2][0] === 2 && typeof p[2][1] === 'string');
    assert.strictEqual(malformed.length, 0, '出现双层包装，客户端 90005 会抛 IndexError');
  });

  t('不扣虎符（原服吃同名卡，不是虎符）', () => {
    const mid = ensureDuplicate();
    const before = Number(w.getCharacter(UID, SID).res.hufu || 0);
    const r = w.advanceHero(UID, SID, HERO_ID, [mid]);
    assert.strictEqual(r.ok, true, r.reason);
    assert.strictEqual(Number(w.getCharacter(UID, SID).res.hufu || 0), before);
  });

  t('多张材料一次进阶：一次放 5 张同名卡 → 直接 +5 阶并全部消耗', () => {
    const ch = w.getCharacter(UID, SID);
    ch.heroes[0].advanceNum = 0;
    const target = ch.heroes[0];
    const targetUid = target.id;
    const heroTypeId = target.heroId;
    const mids = [];
    for (let i = 0; i < 5; i++) {
      const id = 991000 + i;
      if (!ch.heroes.some((x) => Number(x.id) === id)) {
        ch.heroes.push({ id, heroId: heroTypeId, level: 1, hp: 100, hpMax: 100, armyId: 0 });
      }
      mids.push(id);
    }
    const r = w.advanceHero(UID, SID, targetUid, mids);
    assert.strictEqual(r.ok, true, r.reason);
    assert.strictEqual(r.steps, 5);
    assert.strictEqual(w.getCharacter(UID, SID).heroes.find((x) => Number(x.id) === targetUid).advanceNum, 5);
    assert.strictEqual(r.removed.length, 5);
    for (const id of mids) {
      assert.ok(!w.getCharacter(UID, SID).heroes.some((x) => Number(x.id) === id), `材料卡 ${id} 未消耗`);
    }
  });

  t('异名卡 / 上阵卡 / 目标卡自己 / 空材料均被拒', () => {
    const ch = w.getCharacter(UID, SID);
    const target = ch.heroes[0];
    const other = ch.heroes.find((x) => Number(x.heroId) !== Number(target.heroId));
    const inArmy = { id: 990002, heroId: target.heroId, level: 1, hp: 100, hpMax: 100, armyId: 38704721 };
    ch.heroes.push(inArmy);
    if (other) assert.match(w.advanceHero(UID, SID, HERO_ID, [other.id]).reason, /同名/);
    assert.match(w.advanceHero(UID, SID, HERO_ID, [inArmy.id]).reason, /上阵/);
    assert.match(w.advanceHero(UID, SID, HERO_ID, [HERO_ID]).reason, /自己/);
    assert.match(w.advanceHero(UID, SID, HERO_ID, []).reason, /未选择/);
    assert.match(w.advanceHero(UID, SID, HERO_ID, [999999]).reason, /不存在/);
  });

  t('进阶上限 5 阶', () => {
    const char = w.getCharacter(UID, SID);
    char.heroes[0].advanceNum = 5;
    const r = w.advanceHero(UID, SID, HERO_ID, [ensureDuplicate()]);
    assert.strictEqual(r.ok, false);
    assert.match(r.reason, /上限/);
  });

  t('99991 下发的 Tb_hero / Tb_hero_temp 与模型一致', () => {
    const char = w.getCharacter(UID, SID);
    char.heroes[0].advanceNum = 2;
    char.heroes[0].attrs = [1, 2, 3, 4];
    // build() 返回的是 JSON 字符串（tcp.send 直接透传），测试里要 parse
    const payload = JSON.parse(schema.build({ char, serverId: SID }));
    const group0 = payload[4] && payload[4][0];
    const heroTable = group0 && group0.find((x) => Array.isArray(x) && x[0] === 'Tb_hero');
    const tempTable = group0 && group0.find((x) => Array.isArray(x) && x[0] === 'Tb_hero_temp');
    assert.ok(heroTable && tempTable, '99991 缺 Tb_hero / Tb_hero_temp');
    const cols = schema.tableColumns('Tb_hero');
    const idx = (n) => cols.indexOf(n);
    const row = heroTable[1].find((r) => Number(r[idx('heroid_u')]) === Number(HERO_ID));
    assert.ok(row, '找不到该武将行');
    assert.strictEqual(row[idx('point_left')], w.heroPointLeft(char.heroes[0]));
    assert.strictEqual(row[idx('advance_num')], 2);
    assert.strictEqual(row[idx('intel_add')], w.heroStatAdd(char.heroes[0], 2));
    const tcols = schema.tableColumns('Tb_hero_temp');
    const trow = tempTable[1].find((r) => Number(r[tcols.indexOf('heroid_u')]) === Number(HERO_ID));
    assert.strictEqual(trow[tcols.indexOf('config_points_plan')], '0,1,2,3,4;');
  });

  t('配置热加载：改 pointPerLevel 下一次即生效', () => {
    const cfg = JSON.parse(advBackup.toString());
    cfg.pointPerLevel = 7;
    fs.writeFileSync(ADV, JSON.stringify(cfg));
    assert.strictEqual(w.heroAdvanceCfg().pointPerLevel, 7);
    assert.strictEqual(w.heroPointTotal({ level: 3 }), 21);
  });
} finally {
  fs.writeFileSync(CHARS, charBackup);
  fs.writeFileSync(ADV, advBackup);
  if (typeof w.reset === 'function') w.reset();
  if (typeof schema.reset === 'function') schema.reset();
}

console.log(`\n${fail ? '❌' : '✅'} ${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
