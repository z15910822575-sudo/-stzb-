'use strict';
/**
 * 2026-12-04 补的六个空协议：world 侧逻辑单测
 *   node tools/test_protocols.js
 *
 * 覆盖：
 *   64 部队立即返回（复用 callBackArmy）→ 已在 test 中验证位置回主城
 *   61 驻守 stayArmy：部队不存在/行军中拒绝、正常驻守改 resideWid 且不动 lastResideWid
 *   250 世界标记 addMark：同格同类型去重、文字截断、上限 200
 *   211 邮件全部已读 markAllRead：只改 read、不动 award（不影响可领取）
 *   514 头像 / 5193 归属：纯回包，e2e_probe 实测
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const w = require('../lib/world');
const mail = require('../lib/mail');

let passed = 0;
function ok(name, fn) {
  try { fn(); passed++; console.log(`  OK   ${name}`); }
  catch (e) { console.error(`  FAIL ${name}: ${e.message}`); process.exitCode = 1; }
}

console.log('== 六协议 world 侧单测 ==');

const CHAR_FILE = w.CHAR_FILE;
const MAIL_FILE = mail.FILE;
const charBackup = fs.readFileSync(CHAR_FILE);
const mailBackup = fs.existsSync(MAIL_FILE) ? fs.readFileSync(MAIL_FILE) : null;

const uid = 999666555;
const sid = 9996;

try {
  const { char: c } = w.ensureCharacter(uid, sid, 'proto-test');
  const cityWid = Number(c.cityWid);
  c.armies = [{ armyId: cityWid * 10 + 1, front: 0, middle: 0, base: 0, resideWid: cityWid, lastResideWid: cityWid, state: 0, formation: 0, morale: 100 }];
  c.marks = [];
  w.saveChars();

  /* ---------- 61 驻守 ---------- */
  ok('61 部队不存在 → army_not_found', () => {
    const r = w.stayArmy(uid, sid, 123456789, 3870470);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'army_not_found');
  });

  ok('61 行军中（state≠0）→ army_busy，位置不变', () => {
    const a = w.getCharacter(uid, sid).armies[0];
    a.state = 1;
    w.saveChars();
    const r = w.stayArmy(uid, sid, a.armyId, 3870470);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'army_busy');
    assert.strictEqual(Number(w.getCharacter(uid, sid).armies[0].resideWid), cityWid);
  });

  ok('61 正常驻守 → resideWid 改到目标，lastResideWid 仍是主城（列表仍归属主城）', () => {
    const cc = w.getCharacter(uid, sid);
    cc.armies[0].state = 0;
    w.saveChars();
    const r = w.stayArmy(uid, sid, cc.armies[0].armyId, 3870470);
    assert.strictEqual(r.ok, true);
    const after = w.getCharacter(uid, sid).armies[0];
    assert.strictEqual(Number(after.resideWid), 3870470);
    assert.strictEqual(Number(after.lastResideWid), cityWid);
    assert.strictEqual(Number(after.state), 0);
  });

  /* ---------- 250 世界标记 ---------- */
  ok('250 wid 为 0 → bad_wid', () => {
    const r = w.addMark(uid, sid, 0, false, 'x', 0);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'bad_wid');
  });

  ok('250 同格同类型去重（不堆叠）', () => {
    w.addMark(uid, sid, 3870470, false, '一', 1);
    w.addMark(uid, sid, 3870470, false, '二', 2);
    const marks = w.getCharacter(uid, sid).marks.filter((m) => Number(m.wid) === 3870470 && !Number(m.union));
    assert.strictEqual(marks.length, 1);
    assert.strictEqual(marks[0].text, '二', '同格同类型应被后一次覆盖');
  });

  ok('250 联盟标记与个人标记互不影响', () => {
    w.addMark(uid, sid, 3870470, true, '军团', 0);
    const all = w.getCharacter(uid, sid).marks.filter((m) => Number(m.wid) === 3870470);
    assert.strictEqual(all.length, 2);
  });

  ok('250 文字超 64 字被截断', () => {
    const long = 'x'.repeat(200);
    const r = w.addMark(uid, sid, 3870480, false, long, 0);
    assert.strictEqual(r.mark.text.length, 64);
  });

  ok('250 上限 200 条，超出丢最旧', () => {
    for (let i = 0; i < 250; i++) w.addMark(uid, sid, 3880000 + i, false, `m${i}`, 0);
    const marks = w.getCharacter(uid, sid).marks;
    assert.ok(marks.length <= 200, `标记数应 ≤200，实为 ${marks.length}`);
    assert.strictEqual(marks[marks.length - 1].text, 'm249', '最后一条应是最新写入的');
  });

  /* ---------- 211 邮件全部已读 ---------- */
  ok('211 只改 read、不动 award（已读≠已领取）', () => {
    const m1 = mail.send(uid, sid, {
      title: '测试信', body: 'x', from: '系统',
      reward: [[98, 100]],           // 资源域虎符
    });
    const before = mail.list(uid, sid).find((m) => Number(m.id) === Number(m1.id));
    assert.strictEqual(Number(before.read) || 0, 0, '新邮件应为未读');
    assert.strictEqual(Number(before.claimed) || 0, 0, '新邮件应为未领取');

    const ids = mail.markAllRead(uid, sid);
    assert.ok(ids.length >= 1, '应至少标记 1 封');

    const after = mail.list(uid, sid).find((m) => Number(m.id) === Number(m1.id));
    assert.strictEqual(Number(after.read), 1, '全部已读后 read 必须为 1');
    assert.strictEqual(Number(after.claimed) || 0, 0, '全部已读绝不能把 award 置 1（否则按钮变灰）');
  });

  ok('211 重复调用返回空（没有未读）', () => {
    const ids = mail.markAllRead(uid, sid);
    assert.strictEqual(ids.length, 0);
  });

  /* ---------- 700 排行榜 ---------- */
  ok('700 按 killCount 降序、名次从 1 开始、我的名次正确', () => {
    const mk = (u, name, kill, lose) => {
      const r = w.ensureCharacter(u, sid, name);
      r.char.killCount = kill;
      r.char.loseCount = lose;
      return r.char;
    };
    mk(999600001, '甲', 500, 10);
    mk(999600002, '乙', 900, 20);
    mk(999600003, '丙', 100, 5);
    w.saveChars();

    const p = w.rankList(sid, { selfUid: 999600001, limit: 10, type: 51 });
    assert.strictEqual(p[0], 51, 'rank_type 应回显 51');
    assert.strictEqual(p[1], 2, '甲 500 武勋应排第 2');
    assert.strictEqual(p[2].kill_count, 500);
    assert.strictEqual(p[2].user_id, 999600001);
    const order = p[4]
      .filter((x) => [999600001, 999600002, 999600003].includes(x[1].user_id))
      .map((x) => x[1].user_id);
    assert.deepStrictEqual(order, [999600002, 999600001, 999600003], '应按武勋降序');
    const ranks = p[4].map((x) => x[0]);
    assert.deepStrictEqual(ranks, ranks.map((_, i) => i + 1), '名次必须从 1 连续递增');
    assert.strictEqual(p[5], null, '末位恒为 None');
  });

  ok('700 未上榜玩家 myRank=-1，但 myInfo 带自己的数据', () => {
    const p = w.rankList(sid, { selfUid: 999600004, limit: 2, type: 51 });
    assert.strictEqual(p[1], -1);
    assert.strictEqual(p[2].user_id, 999600004);
    assert.strictEqual(p[2].kill_count, 0);
    assert.ok(p[4].length <= 2, 'limit 生效');
  });

  ok('战斗结算累加 killCount/loseCount（排行榜数据来源）', () => {
    const { char: c2 } = w.ensureCharacter(999600010, sid, '战功测试');
    c2.cityWid = 3870472;
    c2.killCount = 0;
    c2.loseCount = 0;
    c2.heroes = [1, 2, 3].map((i) => ({ id: 990200 + i, heroId: 100003, level: 1, exp: 0, hp: 1000, hpMax: 1000, skills: [] }));
    c2.armies = [{ armyId: 999600101, front: 990201, middle: 990202, base: 990203, resideWid: 3870472, formation: 0, morale: 100 }];
    c2.forts = [];
    w.saveChars();
    const r = w.resolveBattle(c2, c2.armies[0], 3870473, 2);
    const after = w.getCharacter(999600010, sid);
    assert.strictEqual(Number(after.killCount), Math.max(0, Math.floor(r.enemyLoss)), 'killCount 应等于打掉的守军兵力');
    assert.strictEqual(Number(after.loseCount), Math.max(0, Math.floor(r.myLoss)), 'loseCount 应等于自己的兵力损失');
    assert.ok(Number(after.killRefreshTime) > 0, 'refresh_time 应被刷新');
  });

  /* ---------- 建筑产出映射（依据 tb_cfg_build 实解） ---------- */
  ok('建筑名解出：21=伐木场 22=采石场 23=炼铁场 24=磨坊 13=民居 20=仓库 10=城主府', () => {
    assert.deepStrictEqual(
      [10, 13, 20, 21, 22, 23, 24].map((i) => w.buildName(i)),
      ['城主府', '民居', '仓库', '伐木场', '采石场', '炼铁场', '磨坊'],
    );
  });

  ok('只有 21/22/23/24 产出资源，且各归各的（旧表四个映射全错）', () => {
    const base = w.resRate({ builds: [] });
    const rate = w.resRate({
      builds: [
        { buildId: 21, level: 2, state: 0 },   // 伐木场 木 +1000
        { buildId: 22, level: 3, state: 0 },   // 采石场 石 +1500
        { buildId: 23, level: 4, state: 0 },   // 炼铁场 铁 +2000
        { buildId: 24, level: 5, state: 0 },   // 磨坊 粮 +2500
      ],
    });
    assert.strictEqual(rate.wood, base.wood + 1000);
    assert.strictEqual(rate.stone, base.stone + 1500);
    assert.strictEqual(rate.iron, base.iron + 2000);
    assert.strictEqual(rate.food, base.food + 2500);
  });

  ok('城主府/民居/仓库/兵营升级不产生任何资源（不再假装产出）', () => {
    const base = w.resRate({ builds: [] });
    const rate = w.resRate({
      builds: [10, 13, 20, 30, 61, 81].map((id) => ({ buildId: id, level: 9, state: 0 })),
    });
    assert.deepStrictEqual(rate, base, '非产出建筑必须零产出');
  });

  ok('建造中（state≠0）的产出建筑不产出', () => {
    const base = w.resRate({ builds: [] });
    const rate = w.resRate({ builds: [{ buildId: 21, level: 5, state: 1 }] });
    assert.strictEqual(rate.wood, base.wood);
  });

  /* ---------- 21 地块详情：字段类型必须与原服一致 ---------- */
  ok('21 回包 64 字段、每一列类型与原服模板完全一致', () => {
    const tpl = w.landInfoTemplate();
    const kind = (v) => (Array.isArray(v) ? 'array' : (v === null ? 'null' : typeof v));
    const { row } = w.landInfoRow(3870470);
    assert.strictEqual(row.length, 64);
    for (let i = 0; i < 64; i++) {
      assert.strictEqual(kind(row[i]), kind(tpl[i]),
        `第 ${i} 列类型应与原服一致（原服 ${kind(tpl[i])}，实为 ${kind(row[i])}）`);
    }
    assert.match(row[0], /^土地Lv\.\d+$/, '标题格式应为「土地Lv.N」');
  });

  ok('21 深拷贝：改一次不会污染模板（连点不同地块不串数据）', () => {
    const tpl = w.landInfoTemplate();
    const before = JSON.stringify(tpl);
    w.landInfoRow(3870470);
    w.landInfoRow(5000500);
    assert.strictEqual(JSON.stringify(tpl), before, '模板必须保持不变');
  });

  ok('21 无主地块绝不带出原服玩家名（模板 [1]/[2] 必须被清空）', () => {
    const { row } = w.landInfoRow(3870470);
    assert.strictEqual(row[1], '', '未占领地块的归属名必须为空');
    assert.strictEqual(row[2], '', '未占领地块的同盟名必须为空');
    assert.ok(!/荥阳马闲军|天神/.test(JSON.stringify(row)), '回包里不能出现原服模板里的名字');
  });

  ok('21 其他玩家主城/城区应回填归属名与耐久', () => {
    const { char: other } = w.ensureCharacter(uid + 1, sid, 'proto-other');
    const row = w.landInfoRow(Number(other.cityWid), sid, c).row;
    assert.strictEqual(row[1], other.name, '主城中心应显示归属玩家名');
    assert.ok(row[4] > 0 && row[5] > 0 && row[7] > 0, '主城耐久应回填');
    const x = Math.floor(Number(other.cityWid) / 10000), y = Number(other.cityWid) % 10000;
    const drow = w.landInfoRow((x + 1) * 10000 + y, sid, c).row;
    assert.strictEqual(drow[1], other.name, '主城城区也应显示归属玩家名');
  });
} finally {
  fs.writeFileSync(CHAR_FILE, charBackup);
  if (mailBackup) fs.writeFileSync(MAIL_FILE, mailBackup);
  else if (fs.existsSync(MAIL_FILE)) fs.unlinkSync(MAIL_FILE);
  w.reset();
  mail.reset ? null : null;
}

console.log(`通过 ${passed} 项；存档与 mail.json 已恢复`);
