'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const trackedData = new Set(execFileSync('git', ['ls-files', '-z', 'data'], { cwd: root })
  .toString().split('\0').filter(Boolean));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'redface-currency-'));
try {
  for (const dir of ['lib', 'data']) {
    fs.cpSync(path.join(root, dir), path.join(tmp, dir), {
      recursive: true,
      filter: source => {
        if (path.basename(source) === 'characters.json') return false;
        const rel = path.relative(root, source).split(path.sep).join('/');
        return !rel.startsWith('data/') || trackedData.has(rel);
      },
    });
  }
  const changedLib = execFileSync('git', ['diff', '--name-only', 'HEAD', '--', 'lib'], { cwd: root })
    .toString().trim().split('\n').filter(Boolean);
  for (const file of changedLib) {
    const content = execFileSync('git', ['show', ':' + file], { cwd: root });
    fs.writeFileSync(path.join(tmp, file), content);
  }
  fs.mkdirSync(path.join(tmp, 'config'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'data/seasons/s2'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'data/seasons/s2/hero-exchanges.json'), JSON.stringify({ exchanges: [] }));
  fs.writeFileSync(path.join(tmp, 'config/qunxiong-zhulu.json'), JSON.stringify({ factions: [], legacyRegions: {}, fourthPlace: {}, zhouScore: 0, junScore: 0, conquestScore: 0 }));
  fs.writeFileSync(path.join(tmp, 'config/season-rules.json'), JSON.stringify({defaults:{freeCreation:false,nextSeason:null,inheritSkillMode:'transfer',cityRecovery:'fixed',taishiCampServerIds:[]},seasons:{s1:{freeCreation:true,nextSeason:null}}}));
  const cards = JSON.parse(fs.readFileSync(path.join(tmp, 'data/card_pack.json'), 'utf8'));
  const stars = JSON.parse(fs.readFileSync(path.join(tmp, 'data/hero_star.json'), 'utf8'));
  const fiveStarIds = cards['701'].heroes.filter(id => Number(stars[String(id)]) === 5);
  assert(fiveStarIds.length >= 2, 'red pack needs two five-star candidates for the pity check');
  fs.writeFileSync(path.join(tmp, 'data/gacha_pity.json'), JSON.stringify({bigCore:[fiveStarIds[0]],core:[fiveStarIds[1]],packs:[701],coreChance:0,smallLimit:30,bigCost:1000}));
  fs.writeFileSync(path.join(tmp, 'data/custom_heroes.json'), JSON.stringify({yingzheng:{clientHeroId:990001,clientSkillId:990002,name:'测试',base:{atk:0,def:0,siege:0,spd:0},growth:{atk:0,def:0,siege:0,spd:0}}}));
  const char = { userid: 876543, serverId: 1, name: '测试角色', createTime: 1,
    res: { hufu: 0, yufu: 2000 }, heroes: [], armies: [], builds: [] };
  fs.writeFileSync(path.join(tmp, 'data/characters.json'), JSON.stringify({ '876543:1': char }));
  const activeFile = path.join(tmp, 'data/card_pack_active.json');
  const active = { ids: [701], scopes: { '701': 'all' } };
  fs.writeFileSync(activeFile, JSON.stringify(active, null, 2));
  const world = require(path.join(tmp, 'lib/world'));
  const tcpSource = fs.readFileSync(path.join(root, 'lib/tcp.js'), 'utf8');
  assert(tcpSource.includes('四通玉符不足，无法招募红颜卡包'), 'low-balance response should say Fourtong Yufu is insufficient');
  const redIds = [518, 519, 520, 527, 701, 708, 709, 711, 715, 716, 725, 728];
  for (const id of redIds) {
    const pack = world.cardPack(id);
    assert(pack, 'missing red-face pack ' + id);
    assert.equal(world.isRedBeautyPack(id), true);
    assert.equal(Number(pack.raw?.[7]?.[0]?.[0]), 98, 'client keeps its supported tiger-talisman display id ' + id);
    const price = world.drawCost(pack, 1);
    assert.deepEqual(price, { num: 398, cur: 96, resourceKey: 'yufu' }, 'wrong currency ' + id);
  }
  assert.equal(world.isRedBeautyPack(801), false);
  assert.equal(world.drawCost(world.cardPack(517), 1), null, 'existing free red-face pack stays free');
  const common = world.drawCost(world.cardPack(801), 1);
  assert.equal(common.resourceKey, 'hufu', 'other packs retain tiger talisman');
  assert.equal(common.cur, 5);
  const result = world.drawHeroes(876543, 1, 1, 701);
  assert(result.ok, result.error);
  assert.equal(result.currencyKey, 'yufu');
  assert.equal(result.currencyUsed, 398);
  assert.equal(result.char.res.yufu, 1602);
  assert.equal(result.char.res.hufu, 0);
  assert.equal(result.cost.cur, 96);
  assert.equal(result.gachaProgress.spent, 398, 'paid Fourtong Yufu advances paid-draw pity');
  const low = result.char;
  low.res.yufu = 397;
  low.res.hufu = 10000;
  const failed = world.drawHeroes(876543, 1, 1, 701);
  assert.equal(failed.error, 'yufu_not_enough');
  assert.equal(low.res.yufu, 397);
  assert.equal(low.res.hufu, 10000);
  console.log('Red-face card currency checks passed');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
