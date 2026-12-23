/**
 * 兵力上限单测：等级 × 100 + 兵营加成（2026-12-09 用户口径）
 *
 *   无兵营：每级 100 兵，1 级 100 / 50 级 5000
 *   兵营 1-10 级：每级 +200（10 级 = +2000）
 *   兵营 11-20 级：每级 +300（20 级 = +5000）
 *   上限 = 等级×100 + 兵营加成；50 级 + 20 级兵营 = 10000
 *
 * 只在内存/临时存档上跑，结束时还原 data/characters.json。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'data', 'characters.json');
const snap = fs.existsSync(FILE) ? fs.readFileSync(FILE) : null;

let pass = 0;
let fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (extra ? '  → ' + extra : '')); }
}

try {
  const world = require(path.join(ROOT, 'lib', 'world'));
  const s = require(path.join(ROOT, 'lib', 'schema99991'));

  console.log('== 1. 兵营加成表 ==');
  {
    const add = world.barracksHpAdd;
    ok(add(0) === 0, '0 级兵营 +0', String(add(0)));
    ok(add(1) === 200, '1 级 +200', String(add(1)));
    ok(add(5) === 1000, '5 级 +1000', String(add(5)));
    ok(add(10) === 2000, '10 级 +2000（1-10 每级 200）', String(add(10)));
    ok(add(11) === 2300, '11 级 +2300（拐点 +300）', String(add(11)));
    ok(add(15) === 3500, '15 级 +3500', String(add(15)));
    ok(add(20) === 5000, '20 级 +5000（11-20 每级 300）', String(add(20)));
    ok(add(25) === 5000, '超过 20 级不再叠加', String(add(25)));
  }

  console.log('\n== 2. 兵营等级取自主城 buildId 30 ==');
  {
    const mk = (builds) => ({ builds });
    ok(world.barracksLevel(mk([])) === 0, '没有兵营 → 0 级');
    ok(world.barracksLevel(mk([{ buildId: 30, level: 7, state: 0 }])) === 7, '7 级兵营 → 7');
    ok(world.barracksLevel(mk([{ buildId: 30, level: 7, state: 1 }])) === 0, '建造中（state=1）不计');
    ok(world.barracksLevel(mk([{ buildId: 30, level: 30, state: 0 }])) === 20, '超过 20 级钳到 20');
    ok(world.barracksLevel(mk([{ buildId: 10, level: 12, state: 0 }])) === 0, '城主府等级不算兵营');
    ok(world.barracksLevel(null) === 0, '空角色 → 0');
  }

  console.log('\n== 3. 上限 = 等级×100 + 兵营加成 ==');
  {
    const at = (lv, b) => world.heroHpMax({ level: lv }, b);
    ok(at(1, 0) === 100, '1 级 无兵营 = 100', String(at(1, 0)));
    ok(at(50, 0) === 5000, '50 级 无兵营 = 5000', String(at(50, 0)));
    ok(at(10, 0) === 1000, '10 级 无兵营 = 1000', String(at(10, 0)));
    ok(at(1, 1) === 300, '1 级 + 1 级兵营 = 300', String(at(1, 1)));
    ok(at(1, 10) === 2100, '1 级 + 10 级兵营 = 2100', String(at(1, 10)));
    ok(at(50, 10) === 7000, '50 级 + 10 级兵营 = 7000', String(at(50, 10)));
    ok(at(50, 11) === 7300, '50 级 + 11 级兵营 = 7300', String(at(50, 11)));
    ok(at(50, 20) === 10000, '50 级 + 20 级兵营 = 10000', String(at(50, 20)));
    ok(at(40, 20) === 9000, '40 级 + 20 级兵营 = 9000', String(at(40, 20)));
    // 传 char 与传等级两条路径必须同值
    const c = { builds: [{ buildId: 30, level: 12, state: 0 }] };
    ok(world.heroHpMax({ level: 30 }, c) === world.heroHpMax({ level: 30 }, 12),
      '传角色与传兵营等级结果一致');
    // 不传第二参：用卡上缓存的 barracksLv
    ok(world.heroHpMax({ level: 30, barracksLv: 12 }) === 30 * 100 + 2000 + 2 * 300,
      '未传 char 时按卡上 barracksLv 兜底');
  }

  console.log('\n== 4. 存档迁移（hpVer=3，上限变小要收兵）==');
  {
    const keys = Object.keys(JSON.parse(snap.toString()));
    const k = keys.find((x) => (JSON.parse(snap.toString())[x].heroes || []).length);
    const c = world.getCharacter(...k.split(':').map(Number));
    ok(Number(c.hpVer) === 3, '存档已标记 hpVer=3', String(c.hpVer));
    const bLv = world.barracksLevel(c);
    let bad = 0;
    let over = 0;
    for (const h of c.heroes || []) {
      if (Number(h.hpMax) !== world.heroHpMax(h, c)) bad++;
      if ((Number(h.hp) || 0) > Number(h.hpMax)) over++;
    }
    ok(bad === 0, `全部 ${c.heroes.length} 张卡 hpMax 与公式一致（兵营 ${bLv} 级）`, `不一致 ${bad}`);
    ok(over === 0, '没有卡超过自身上限（迁移已收兵）', `超限 ${over}`);
    ok(Number(c.barracksLv) === bLv, '角色上缓存了 barracksLv', String(c.barracksLv));
  }

  console.log('\n== 5. schema99991 下发值同源 ==');
  {
    const keys = Object.keys(JSON.parse(snap.toString()));
    const k = keys.find((x) => (JSON.parse(snap.toString())[x].heroes || []).length);
    const c = world.getCharacter(...k.split(':').map(Number));
    const cols = s.tableColumns('Tb_hero');
    const idx = cols.indexOf('hp_max');
    const rows = s.tableIndex(c).Tb_hero || [];
    const byId = new Map((c.heroes || []).map((h) => [Number(h.id), h]));
    let bad = 0;
    for (const r of rows) {
      const h = byId.get(Number(r[0]));
      if (!h) continue;
      if (Number(r[idx]) !== world.heroHpMax(h, c)) bad++;
    }
    ok(idx >= 0, 'Tb_hero 有 hp_max 列');
    ok(rows.length > 0 && bad === 0, `${rows.length} 行 hp_max 与 heroHpMax 一致`, `不一致 ${bad}`);
  }

  console.log('\n== 6. 兵营升级 → 立刻重推 hp_max ==');
  {
    const tcp = require(path.join(ROOT, 'lib', 'tcp'));
    const keys = Object.keys(JSON.parse(snap.toString()));
    const k = keys.find((x) => (JSON.parse(snap.toString())[x].heroes || []).length);
    const c = world.getCharacter(...k.split(':').map(Number));
    // 造一个 10 级兵营，并把卡上的上限退回「无兵营」状态（模拟升级前）
    c.builds = (c.builds || []).filter((b) => Number(b.buildId) !== 30);
    c.builds.push({ buildId: 30, level: 10, state: 0 });
    for (const h of c.heroes) { h.hpMax = 100; h.hp = Math.min(Number(h.hp) || 0, 100); }
    const frames = tcp.barracksHpPush(c);
    const ops = (frames[0] && frames[0][1]) || [];
    const maxCol = s.tableColumns('Tb_hero').indexOf('hp_max');
    ok(frames.length === 1 && frames[0][0] === 90005, '返回一帧 90005');
    ok(ops.length === c.heroes.length, '每张卡一条 hp_max 更新', `${ops.length}/${c.heroes.length}`);
    ok(Number(c.heroes[0].hpMax) === 2100, '1 级 + 10 级兵营 → 2100', String(c.heroes[0].hpMax));
    ok(Array.isArray(ops[0]) && ops[0][0] === 2 && ops[0][1] === 'Tb_hero'
      && ops[0][2][0] === 0 && ops[0][2][2] === maxCol, 'ops 形状 = [2,Tb_hero,[0,uid,hp_max列,值]]');
    ok(tcp.barracksHpPush(c).length === 0, '上限没变化时不重复推');
  }

  console.log('\n== 7. 兵营只加成同城部队（多城）==');
  {
    const MAIN = 1000001;
    const SUB = 2000002;
    const mk = () => ({
      userid: 1,
      cityWid: MAIN,
      builds: [
        { buildId: 30, level: 1, state: 0, cityWid: MAIN },
        { buildId: 30, level: 10, state: 0, cityWid: SUB },
        { buildId: 10, level: 5, state: 0, cityWid: MAIN },
      ],
      heroes: [
        { id: 1, level: 10, armyId: MAIN * 10 + 1 },        // 主城部队
        { id: 2, level: 10, armyId: SUB * 10 + 1 },         // 分城部队
        { id: 3, level: 10, armyId: 0 },                    // 未上阵
        { id: 4, level: 10, armyId: 9999999 * 10 + 1 },     // 脏 armyId：城不属于本角色
      ],
    });
    const c = mk();
    ok(world.barracksLevel(c, MAIN) === 1, '主城兵营 → 1 级', String(world.barracksLevel(c, MAIN)));
    ok(world.barracksLevel(c, SUB) === 10, '分城兵营 → 10 级（不串到主城）', String(world.barracksLevel(c, SUB)));
    ok(world.barracksLevel(c) === 1, '不传城池 → 默认主城 1 级', String(world.barracksLevel(c)));
    ok(world.barracksLevel(c, 3000003) === 0, '没有兵的城 → 0 级');

    ok(world.heroCityWid(c, c.heroes[0]) === MAIN, 'armyId=主城×10+1 → 主城');
    ok(world.heroCityWid(c, c.heroes[1]) === SUB, 'armyId=分城×10+1 → 分城');
    ok(world.heroCityWid(c, c.heroes[2]) === MAIN, '未上阵（armyId=0）→ 主城');
    ok(world.heroCityWid(c, c.heroes[3]) === MAIN, '脏 armyId（城不归自己）→ 回落主城');

    ok(world.heroHpMax(c.heroes[0], c) === 1000 + 200,
      '主城 10 级武将 = 1000 + 1 级兵营 200', String(world.heroHpMax(c.heroes[0], c)));
    ok(world.heroHpMax(c.heroes[1], c) === 1000 + 2000,
      '分城 10 级武将 = 1000 + 10 级兵营 2000', String(world.heroHpMax(c.heroes[1], c)));
    ok(world.heroHpMax(c.heroes[2], c) === 1200, '未上阵武将吃主城兵营');
    ok(world.heroHpMax({ level: 10, armyId: SUB * 10 + 2 }, c) === 3000,
      '分城第 2 队同样吃分城兵营');

    const mainLv = world.syncBarracksLv(c);
    ok(mainLv === 1 && c.barracksLv === 1, '角色缓存 barracksLv = 主城等级');
    ok(c.heroes[1].barracksLv === 10 && c.heroes[0].barracksLv === 1,
      '每张卡缓存各自城池的兵营等级');
    ok(world.heroHpMax(c.heroes[1]) === 3000, '不传 char 时用卡上缓存算出分城上限');

    // 分城兵营建造中（state≠0）不该被当成已建成
    const c2 = mk();
    c2.builds[1].state = 1;
    ok(world.barracksLevel(c2, SUB) === 0, '分城兵营建造中 → 0 级');

    // 历史行没有 cityWid：主城认领，分城不借
    const c3 = mk();
    c3.builds = [{ buildId: 30, level: 7, state: 0 }];
    ok(world.barracksLevel(c3, MAIN) === 7, '无 cityWid 的历史行被主城认领');
    ok(world.barracksLevel(c3, SUB) === 0, '无 cityWid 的历史行不被分城认领');

    // 建筑行必须按自身归属下发 city_wid
    ok(world.buildRow({ id: 1, cityWid: SUB, buildId: 30, level: 3, state: 0 }, c)[1] === SUB,
      'Tb_user_build.city_wid 下发建筑自身所属城');
    ok(world.buildRow({ id: 2, buildId: 30, level: 3, state: 0 }, c)[1] === MAIN,
      '历史建筑行（无 cityWid）回落主城');

    // 客户端传陌生 cityWid（脏值）不能造出幽灵城建筑
    ok(world.normalizeBuildCity(c, 0) === MAIN, 'cityWid=0 → 主城');
    ok(world.normalizeBuildCity(c, MAIN) === MAIN, '主城 wid → 主城');
    ok(world.normalizeBuildCity(c, SUB) === SUB, '已存在的分城 → 分城');
    ok(world.normalizeBuildCity(c, 3000003) === MAIN, '陌生 wid → 退回主城（不造幽灵城）');
  }

  console.log('\n== 8. 等级上限 50 ==');
  {
    const src = fs.readFileSync(path.join(ROOT, 'lib', 'world.js'), 'utf8');
    ok(/const HERO_MAX_LEVEL = 50;/.test(src), 'HERO_MAX_LEVEL = 50');
    ok(/const HERO_HP_VER = 3;/.test(src), 'HERO_HP_VER = 3');
  }

  console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
} catch (e) {
  fail++;
  console.log('  ✗ 异常：' + e.stack);
  console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
} finally {
  if (snap) fs.writeFileSync(FILE, snap);
  console.log('存档已还原');
}
process.exit(fail ? 1 : 0);
