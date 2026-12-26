'use strict';
// Synthetic characters only. No live character or account files are copied.
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gacha-pity-'));
(async () => {
  try {
  fs.cpSync(path.join(root,'config'),path.join(tmp,'config'),{recursive:true});
    fs.cpSync(path.join(root, 'lib'), path.join(tmp, 'lib'), { recursive: true });
    // 2026-12-25：MySQL 已是生产权威源，临时副本里把 mysql-store 换成无副作用桩，
    // 否则 flushChars/saveChars 会把测试角色 777777 写进生产 players 表。
    fs.writeFileSync(path.join(tmp, 'lib/mysql-store.js'), `'use strict';
const emp = async () => {};
module.exports = {
  healthy: async () => false,
  savePlayer: emp, savePlayers: emp, loadPlayers: async () => ({}), maxUpdatedAt: async () => null,
  loadCollection: async () => null, saveCollection: emp, loadCollections: async () => ({}),
  queueCollectionSave: () => {}, flushCollections: async () => [],
  _reset: () => {},
  isDown: () => true, nextSaveStamp: () => 1, creds: () => ({}),
};
`);
    // 整份 data 复制（跳过真人存档），否则 lib/hero-exchanges 之类新增的 seasons/* 依赖会 MODULE_NOT_FOUND
    fs.cpSync(path.join(root, 'data'), path.join(tmp, 'data'), {
      recursive: true,
      filter: (src) => path.basename(src) !== 'characters.json',
    });
    const charFile = path.join(tmp, 'data/characters.json');
    const c = { userid: 777777, serverId: 1, name: '测试', createTime: 1,
      res: { hufu: 500000, money: 500000 }, heroes: [], armies: [], builds: [] };
    fs.writeFileSync(charFile, JSON.stringify({ '777777:1': c }));
    const g = require(path.join(tmp, 'lib/gacha-pity'));
    const w = require(path.join(tmp, 'lib/world'));
    const live = w.getCharacter(777777, 1);
    const pool = { big: [11], core: [22], material: [33] };
    assert.deepEqual(g.drawCosts(5, 2, 570), [0, 0, 190, 190, 190]);
    assert.equal(g.choose(pool, { small: 29, spent: 0 }, 0, () => 33, () => .99).tier, 'core');
    assert.equal(g.config.bigCost, 50000);
    // 天下卡包(901-907) 必须比名将系更低，且核心档占比不超过 5★ 的一半
    assert(g.confFor(907).fiveStarRate < g.confFor(801).fiveStarRate, 'tianxia packs must roll lower');
    // 红颜卡包(520)：10 次保底必出一张 5★（raw[6]=10，overrides.smallLimit=10）
    assert.equal(g.confFor(520).smallLimit, 10, '红颜包 10 次保底');
    let hp = { small: 0, spent: 0 };
    const hconf = g.confFor(520);
    for (let i = 1; i <= 9; i++) {
      const r = g.choose(pool, hp, 0, () => 33, () => .99, hconf);
      assert.equal(r.tier, 'material', '红颜前9抽不该出5星 i=' + i);
      hp = r.progress;
    }
    assert.equal(hp.small, 9);
    const hit = g.choose(pool, hp, 0, () => 33, () => .99, hconf);
    assert(['core','five'].includes(hit.tier), '红颜第10抽必须保底5星');
    assert.equal(hit.progress.small, 0, '保底后计数清零');
    assert.equal(g.choose(pool, { small: 0, spent: 9 }, 0, () => 33, () => .99, hconf).tier, 'material');
    const cp520 = require(path.join(tmp, 'data/card_pack.json'))['520'];
    assert.equal(cp520.raw[6], 10, '红颜卡包客户端保底文案 raw[6]=10');

    for (const pid of [520, 727, 801, 901, 907]) {
      const conf = g.confFor(pid);
      assert(conf.fiveStarRate > 0 && conf.fiveStarRate <= 0.08, 'five star rate out of range ' + pid);
      assert(conf.coreShare > 0 && conf.coreShare <= 0.5, 'core share out of range ' + pid);
    }
    // 大核心按卡包配置：907 文鸯 / 903 赵云 / 901 公孙瓒，张角、诸葛亮不再是大核心
    const t901 = g.tiersFor(901), t903 = g.tiersFor(903), t907 = g.tiersFor(907);
    assert(t901.big.has(100677) && !t901.big.has(100008), '901 大核心应为公孙瓒');
    assert(t901.core.has(100008), '901 张角降为普通核心档');
    assert(t903.big.has(100021) && t903.big.has(100027), '903 赵云应进大核心');
    assert(!t903.core.has(100021), '903 赵云不再留在普通核心档');
    assert(t907.big.has(100704) && !t907.big.has(100017), '907 大核心应为文鸯');
    assert(t907.core.has(100017), '907 诸葛亮降为普通核心档');
    // 红颜 520 / 诸子 727(729 沿用)：主推 5★ 王异/刘徽 为大核心，原大核心关银屏/张机降为核心档
    const t520 = g.tiersFor(520), t727 = g.tiersFor(727);
    assert(t520.big.has(100028) && t520.big.size === 1, '520 大核心应为王异');
    assert(t520.core.has(100072) && t520.core.has(100015) && t520.core.has(100029) && t520.core.has(100494), '520 核心档含关银屏/甄洛/张春华/祝融夫人');
    assert(t727.big.has(100814) && t727.big.size === 1, '727 大核心应为刘徽');
    assert(t727.core.has(100526) && t727.core.has(100022) && t727.core.has(100031) && t727.core.has(100741), '727 核心档含张机/张飞/周瑜/鲁肃');
    assert.deepEqual(g.choose(pool, { small: 2, spent: 49950 }, 200, () => 33, () => .99),
      { id: 11, tier: 'big', progress: { small: 0, spent: 150 } });
    const pending = g.choose(pool, { small: 2, spent: 99950 }, 200, () => 33, () => .99);
    assert.deepEqual(pending.progress, { small: 0, spent: 50150 });
    assert.deepEqual(g.choose(pool, pending.progress, 0, () => 33, () => .99).progress,
      { small: 0, spent: 150 });
    assert.equal(g.choose(pool, { small: 0, spent: 0 }, 0, () => 33, () => .99).tier, 'material');
    assert.equal(g.choose(pool, { small: 0, spent: 0 }, 0, () => 33, () => 0).tier, 'core');
    const stars = require(path.join(tmp, 'data/hero_star.json'));
    const all = Object.keys(stars).map(Number).filter(w.isRealHero);
    for (const [pid, expectBig] of [[520, [100028]], [727, [100814]], [901, [100677]], [903, [100021, 100027]], [907, [100704]]]) {
      const pack = w.cardPack(pid);
      const tierPool = g.splitPool(pack.heroes.filter(w.isRealHero), stars, pid);
      assert.deepEqual(tierPool.big.slice().sort((a, b) => a - b), expectBig.slice().sort((a, b) => a - b), 'pack big pool mismatch ' + pid);
    }
    for (const id of [520, 727, 801, 901, 902, 903, 904, 905, 906, 907, 1902, 1903, 1904, 1905, 1910]) {
      const p = w.cardPack(id);
      const ids = p.heroes?.length ? p.heroes.filter(w.isRealHero) : all.filter(i => stars[i] >= 3);
      const tiers = g.splitPool(ids, stars);
      assert(tiers.big.length && tiers.core.length && tiers.material.length, 'empty tier ' + id);
    }
    live.card801DoubleCount = 0;
    live.gachaPity = { '1902': { small: 0, spent: 99900 }, '1903': { small: 29, spent: 10 } };
    let r = w.drawHeroes(777777, 1, 5, 801, 1902);
    assert(r.ok); assert.equal(r.gachaTiers[0], 'big');
    // 801 在保底池里也必须保留「名将爽玩」：每个 5★ 都附赠一张同池 5★(is_double)
    const dbl = r.rows.filter((x) => x[5] === 1).length;
    assert(dbl >= 1, '保底池下爽玩必须触发');
    assert.equal(r.rows.length, 5 + dbl);
    assert.equal(live.card801DoubleCount, dbl);
    assert(r.rows.filter((x) => x[5] === 1).every((x) => w.heroStarOf(x[1]) === 5));
    assert.equal(live.res.hufu, 499050);
    assert.equal(live.gachaPity['1902'].spent, 850);
    assert.deepEqual(live.gachaPity['1903'], { small: 29, spent: 10 });
    r = w.drawHeroes(777777, 1, 1, 801, 1903);
    // 硬保底只保证出 5★（核心/普通按 coreShare 分），不再直接发核心档
    assert(r.ok); assert(['core', 'five'].includes(r.gachaTiers[0]), 'pity must yield a 5-star tier');
    assert.equal(w.heroStarOf(r.rows[0][1]), 5, 'pity draw must be a five-star hero');
    assert.equal(live.gachaPity['1903'].spent, 210);
    live.recruitLetters = 2;
    const before = live.gachaPity['1903'].spent;
    r = w.drawHeroes(777777, 1, 5, 801, 1903);
    assert(r.ok); assert.equal(live.gachaPity['1903'].spent, before + 570);
    const balance = live.res.hufu;
    assert.equal(w.drawHeroes(777777, 1, 1, 902, 1902).error, 'invalid_pool');
    assert.equal(live.res.hufu, balance);
    // 诸子父包 729（无武将列表）：池子取子包并集（=727 的 29 将），不能掉进主卡池抽出 3★/无关武将，
    // 概率与保底进度沿用子包 727 的 gacha 口径。
    assert.equal((w.cardPack(729).heroes || []).length, 0, '729 仍是父包（无武将列表）');
    live.res.hufu = 500000;
    live.res.yufu = 500000; // 2026-12-26 起诸子 727/729 用四通玉符结算
    const spent727 = (live.gachaPity['727'] && live.gachaPity['727'].spent) || 0;
    for (let i = 0; i < 60; i++) {
      const rr = w.drawHeroes(777777, 1, 1, 729, 729);
      assert(rr.ok, '729 抽卡应成功：' + (rr.error || ''));
      const hid = rr.rows[0][1];
      assert(w.heroStarOf(hid) >= 4, '729 不能抽到 3★：' + hid);
      assert(w.cardPack(727).heroes.includes(hid), '729 只能出诸子子包武将：' + hid);
      assert(['big', 'core', 'five', 'material'].includes(rr.gachaTiers[0]), '729 应走 gacha 分池');
    }
    assert(live.gachaPity['727'].spent === spent727 + 60 * 398, '729 保底进度记在子包 727 上');
    live.res.hufu = 0;
    const state = JSON.stringify(live.gachaPity);
    assert.equal(w.drawHeroes(777777, 1, 1, 801, 1902).error, 'hufu_not_enough');
    assert.equal(JSON.stringify(live.gachaPity), state);
    await w.flushChars();
    const saved = JSON.parse(fs.readFileSync(charFile))['777777:1'];
    assert.deepEqual(saved.gachaPity, live.gachaPity);
    console.log('PASS 分池、大小保底、五连、招募信、余额不足与持久化');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
