'use strict';
process.env.STZB_BATTLE_WORKERS = '4';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-battle-workers-'));
const copy = (src, dst) => fs.cpSync(path.join(root, src), path.join(tmp, dst || src), { recursive: true });
async function main() {
  copy('lib'); copy('config'); copy('data/map');
  const names = 'affair_cfg alliance-city-production appearance_skins army_upkeep b_class battle_report_skeleton battle_skill_rules build_cfg build_cost build_facade_cfg build_res card_pack card_pack_active city-first-rewards city_defenders city_siege_config city_skins client_item_cfg cosmetic-resource-index custom_heroes economy_market fort_config fort_levels fort_native game_config garrison_city_cfg gear_config hero_achieve_cfg hero_advance hero_cfg hero_exp_need hero_hp hero_pool hero_ref hero_skills hero_star hero_type_cfg hero_type_features hero_type_innate icon_shop_cfg item_whitelist land_defenders land_info_template land_production login_rewards map_born map_cities map_junxian march_rules market_settings nation_strategy_config orig_scrub_rules policy_cfg power-rewards power_value recruit_cost recruit_timing renown_native scenic_map season_presentation_assets season_settlement_config skill_periodic skill_protocol skill_research skill_table star_weight taishi_army_profiles taishi_camps_s1 taishi_native_armies taishi_s1 tasks tasks_native tianxia_cfg tpl5026 tpl_gl40_5026 world world_event_tags'.split(' ');
  fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
  for (const name of names) {
    const file = 'data/' + name + '.json';
    if (fs.existsSync(path.join(root, file))) copy(file);
  }
  if (fs.existsSync(path.join(root, 'data/seasons'))) copy('data/seasons');
  fs.writeFileSync(path.join(tmp, 'data/servers.json'), '[{"id":3,"season":"s1","status":"smooth","openTime":1797985839}]');
  fs.writeFileSync(path.join(tmp, 'data/unions.json'), '{"seq":1001,"unions":{"1001":{"id":1001,"serverId":3,"leaderUid":9000001,"name":"test"}}}');
  for (const name of ['characters','lands','battles','accounts','tcp_session_state','pending_battles','mail'])
    fs.writeFileSync(path.join(tmp, 'data', name + '.json'), '{}');
  const load = name => require(path.join(tmp, 'lib', name));
  const world = load('world'), siege = load('npc-siege'), pool = load('battle-worker-pool');
  // Compare isolated computation with the normal simulator using the same random stream.
  const battle = load('battle'), computeWaves = load('battle-compute').computeWaves;
  const team = offset => battle.sideStats([0,1,2].map((i) => ({
    id: offset+i, heroId: [100013,100023,100027][i], level: 40, hp: 8000,
    pos: ['base','middle','front'][i], skills: [],
  })), 0, 100);
  const fixture = { A: team(10), Bs: [team(20),team(30)], opts: {maxRounds:8,damageK:0.18} };
  const random = Math.random;
  const seeded = () => { let x=123456; Math.random=()=>{x=(1664525*x+1013904223)>>>0;return x/4294967296;}; };
  try {
    seeded();
    const actual = computeWaves(structuredClone(fixture));
    seeded();
    let A=structuredClone(fixture.A);
    const expected=[];
    for(const B of structuredClone(fixture.Bs)) {
      const input=structuredClone({A,B,opts:fixture.opts});
      const result=battle.simulate(A,B,fixture.opts);
      expected.push({input,result:structuredClone(result)});
      if(result.result!=='win')break;
      A=result.aStats;
      A.troops=A.heroes.reduce((n,h)=>n+(Number(h.troops)||0),0);
      A.heroes=A.heroes.map(h=>({...h,troops:Number(h.troops)||0,wounded:Number(h.wounded)||0,dead:0}));
    }
    assert.deepEqual(actual,expected);
  } finally { Math.random=random; }

  assert(pool.stats().size > 0, 'Enable workers for this test');
  const cities = world.mapCities().filter(c => c.city_type === 8 && siege.allowed(c,3,9000001,1001).ok).slice(40,43);
  assert.equal(cities.length, 3);
  const now = Math.floor(Date.now()/1000);
  function add(i, city) {
    const uid = 9000001+i, aid = 100000+i;
    const hero = { id: uid, heroId: 100013, level: 40, hp: 8000, hpMax: 8000, skills: [] };
    const army = { armyId: aid, base: uid, front: 0, middle: 0, state: 1, resideWid: 5150816, lastResideWid: 5150816, shiqi: 100 };
    const c = { userid: uid, serverId: 3, name: 'test'+i, unionId: 1001, cityWid: 5150816,
      createTime: now, resTime: now, res: {}, heroes: [hero], armies: [army], builds: [],
      marches: [{ id: now+i, armyId: aid, targetWid: city.wid, lastWid: 5150816,
        originWid: 5150816, marchType: 1, beginTime: now-1, endTime: now }] };
    world.allChars()[uid+':3'] = c;
    return c;
  }
  const a = add(0,cities[0]), b = add(1,cities[1]), c = add(2,cities[0]);
  const steps = [];
  for await (const step of world.dueMarchWorkerSteps(now)) steps.push(step);
  assert.deepEqual(steps.map(s => s.char.userid), [a.userid,b.userid,c.userid]);
  for (const step of steps) {
    assert.equal(step.result.ok, true);
    assert(step.result.battleIds.length > 0);
    for (const id of step.result.battleIds) {
      const report = world.getBattle(id);
      assert.equal(report.userid, step.char.userid);
      assert.equal(report.wid, step.march.targetWid);
      assert(['win','lose','draw','invalid'].includes(report.outcome));
    }
  }
  assert.equal(siege.view(cities[0],3).revision, 2);
  assert.equal(siege.view(cities[1],3).revision, 1);
  assert(pool.stats().applied > 0, 'Worker results used');
  // Simulate a concurrent change while computation is in flight.
  const d = add(3,cities[2]), compute = pool.compute;
  pool.compute = async job => {
    const result = await compute(job);
    d.heroes[0].hp = 4000;
    return result;
  };
  for await (const step of world.dueMarchWorkerSteps(now)) assert.equal(step.result.ok,true);
  assert(pool.stats().stale > 0, 'Changed inputs must fall back to authoritative calculation');
  const e = add(4,cities[2]);
  pool.compute = async () => null;
  for await (const step of world.dueMarchWorkerSteps(now)) assert.equal(step.result.ok,true);
  assert(world.listBattles(e.userid,1,3).length, 'Worker failure falls back to synchronous calculation');

  // Retention still removes complete old groups after the per-user limit.
  const reportIds = [];
  for (let i = 0; i < 310; i++)
    reportIds.push(world.saveBattle(9000999,123,{win:true,result:'win'},{serverId:3,deferSave:true}));
  assert.equal(world.listBattles(9000999, 400, 3).length, 300);
  assert.equal(new Set(reportIds).size, reportIds.length);
  assert.equal(world.getBattle(reportIds[0]), null);
  const lastReport = world.getBattle(reportIds[309]);
  assert.equal(world.battleDisplayJoinId(lastReport), lastReport.id);

  console.log('PASS ordered city settlement, reports, worker application and stale-input fallback', pool.stats());
}
function cleanup() {
  try { require(path.join(tmp, 'lib/npc-siege')).flush(); }
  finally { fs.rmSync(tmp,{recursive:true,force:true}); }
}
main().then(cleanup, e => { console.error(e); cleanup(); process.exitCode=1; });
