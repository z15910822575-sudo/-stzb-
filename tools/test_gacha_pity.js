'use strict';
// Synthetic characters only. No live character or account files are copied.
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gacha-pity-'));
(async () => {
  try {
  fs.cpSync(path.join(root,'config'),path.join(tmp,'config'),{recursive:true});
    fs.cpSync(path.join(root, 'lib'), path.join(tmp, 'lib'), { recursive: true });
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
    assert(r.ok); assert.equal(r.gachaTiers[0], 'core');
    assert.equal(live.gachaPity['1903'].spent, 210);
    live.recruitLetters = 2;
    const before = live.gachaPity['1903'].spent;
    r = w.drawHeroes(777777, 1, 5, 801, 1903);
    assert(r.ok); assert.equal(live.gachaPity['1903'].spent, before + 570);
    const balance = live.res.hufu;
    assert.equal(w.drawHeroes(777777, 1, 1, 902, 1902).error, 'invalid_pool');
    assert.equal(live.res.hufu, balance);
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
