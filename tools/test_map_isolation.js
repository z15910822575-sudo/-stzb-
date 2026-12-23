'use strict';
// Runs against a disposable copy. Production player files are never copied.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawnSync } = require('child_process');
const root = path.resolve(__dirname, '..');
const config = path.resolve(process.env.STZB_TEST_CONFIG_DIR || path.join(root, 'data'));
if (process.argv[2] === '--reopen') {
  const w = require(path.join(process.argv[3], 'lib/world'));
  const wid = 4000500;
  assert.equal(w.getLand(wid, 1).owner, 901);
  assert.equal(w.getLand(wid, 2).owner, 902);
  assert.equal(w.landCount(901, 2), 0);
  process.exit(0);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-map-test-'));
try {
  fs.cpSync(path.join(root, 'lib'), path.join(dir, 'lib'), { recursive: true });
  const data = path.join(dir, 'data'); fs.mkdirSync(data);
  fs.mkdirSync(path.join(data,'seasons','s2'),{recursive:true});
  for(const f of ['map-rules.json','defenders.json'])
    fs.copyFileSync(path.join(root,'data','seasons','s2',f),path.join(data,'seasons','s2',f));
  const configs = ['hero_exp_need','city_siege_config','garrison_city_cfg','fort_native','fort_levels',
    'land_defenders','city_defenders','policy_cfg','hero_cfg','hero_skills','hero_ref','hero_star',
    'world','build_cfg','build_cost','build_res','land_production','power_value','skill_table',
    'affair_cfg','alliance-city-production','card_pack','custom_heroes','economy_market','gacha_pity',
    'game_asset_catalog','hero_type_features','hero_type_innate','login_rewards','nation_strategy_config',
    'recruit_timing','renown_native','scenic_map','skill_periodic','tianxia_cfg','world_event_tags',
    'battle_skill_rules','land_info_template','game_config','hero_hp','hero_type_cfg','city_siege_config'];
  for (const name of new Set(configs)) {
    const src = path.join(config, name + '.json');
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(data, name + '.json'));
  }
  fs.mkdirSync(path.join(data, 'map'));
  for (const name of ['layers','template']) {
    const src = path.join(config, 'map', name);
    if (fs.existsSync(src)) fs.symlinkSync(src, path.join(data, 'map', name), 'dir');
  }
  fs.mkdirSync(path.join(data, 'map', 'instance'));
  fs.writeFileSync(path.join(data, 'servers.json'), JSON.stringify([
    {id:1,name:'S1',season:'s1'}, {id:2,name:'S2',season:'s2'}
  ]));
  fs.writeFileSync(path.join(data,'characters.json'),'{}');
  const wid=4000500;
  fs.writeFileSync(path.join(data,'lands.json'), JSON.stringify({[wid]:{owner:901,level:5,serverId:1}}));
  const cityFile=path.join(config,'map','template','city.json');
  const city=Object.values(JSON.parse(fs.readFileSync(cityFile))).find(x=>Number(x.city_type)===8);
  const time=Math.floor(Date.now()/1000);
  fs.writeFileSync(path.join(data,'npc_sieges.json'),JSON.stringify({version:1,states:{
    ['1:'+city.wid]:{wid:Number(city.wid),serverId:1,ownerUid:0,unionId:88,
      durability:Number(city.durability_max),durabilityTime:time,recoverAt:0,
      enemy:null,defenderStates:[],guard:null,guardExpires:0,protectEnd:0,contributions:{},revision:1,capturedAt:time}
  }}));
  const w = require(path.join(dir,'lib/world'));
  const gateRule=Object.entries(require(path.join(dir,'data/seasons/s2/map-rules.json')).gateLevels).find(([,r])=>r.originalParam%100===6);
  assert(gateRule);
  const [gateWid,rule]=gateRule;
  assert.equal(w.npcCityAt(Number(gateWid),1).param,rule.originalParam);
  assert.equal(w.npcCityAt(Number(gateWid),2).param%100,5);
  assert.equal(w.defenderOf(Number(gateWid),6,2).waves.length,12);
  assert.equal(w.defenderOf(Number(gateWid),6,1).waves.length,16);
  assert.deepEqual(w.defenderOf(4000500,3,2).waves,[2550]);
  assert.deepEqual(w.defenderOf(4000500,3,1).waves,[2100]);
  assert.equal(w.defenderOf(4000500,3,2).lineups[0].heroes.length,3);
  assert.equal(w.defenderOf(4000500,3,1).lineups[0].heroes.length,2);
  assert.equal(w.mapCityState(1)[city.wid].union_id,88);
  assert(!w.mapCityState(2)[city.wid]);
  assert.equal(w.getLand(wid,1).owner,901);
  assert.equal(w.getLand(wid,2),null);
  const scope = require(path.join(dir,'lib/land-scope'));
  scope.run(2, () => {
    assert.equal(w.getLand(wid),null);
    w.lands()[wid]={owner:902,level:6,serverId:2};
    w.saveLands();
    assert.equal(w.landCount(901),0);
    assert.equal(w.landCount(902),1);
    assert.equal(w.landLevel(wid),6);
  });
  assert.equal(w.landLevel(wid,1),5);
  assert.equal(w.landLevel(wid,2),6);
  assert.equal(w.landCount(902,1),0);
  assert.equal(Number(w.sceneChange(wid,902,6,{serverId:2})[14][wid][0][2]),902);
  const a=w.scenePayload(399,499,401,501,1), b=w.scenePayload(399,499,401,501,2);
  assert.equal(Number(a[14][wid][0][2]),901);
  assert.equal(Number(b[14][wid][0][2]),902);
  scope.run(2,()=>{delete w.lands()[wid];w.saveLands();});
  assert.equal(w.getLand(wid,1).owner,901);
  assert.equal(w.getLand(wid,2),null);
  scope.run(2,()=>{w.lands()[wid]={owner:902,level:6,serverId:2};w.saveLands();});
  const c1=w.ensureCharacter(903,1).char, c2=w.ensureCharacter(903,2).char;
  c1.renownCur=1200000; c2.renownCur=1200000;
  const secondWid=4300520;
  assert.equal(w.conquerLand(secondWid,903,5,1).owner,903);
  assert.equal(w.getLand(secondWid,2),null);
  assert.equal(w.conquerLand(secondWid,903,6,2).owner,903);
  assert.equal(w.getLand(secondWid,1).level,5);
  assert.equal(w.getLand(secondWid,2).level,6);
  assert.equal(w.landCount(903,1),1);
  assert.equal(w.landCount(903,2),1);
  const now=Math.floor(Date.now()/1000);
  w.getLand(secondWid,2).abandonEndTime=now-1;
  const abandoned=w.settleAbandonedLands(now+10);
  assert(abandoned.some(x=>x.wid===secondWid&&x.char.serverId===2));
  assert.equal(w.getLand(secondWid,2),null);
  assert.equal(w.getLand(secondWid,1).owner,903);
  w.conquerLand(secondWid,903,6,2);
  w.getLand(secondWid,1).npcDefenderRecoverAt=now+500;
  w.getLand(secondWid,2).npcDefenderRecoverAt=now-1;
  const recovered=w.settleLandDefenderRecovery(now+10);
  assert(recovered.some(x=>x.wid===secondWid&&x.serverId===2));
  assert(!w.getLand(secondWid,1).npcDefenderRecoveryDone);
  w.saveLands(); w.flushChars();
  const r=spawnSync(process.execPath,[__filename,'--reopen',dir],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr||r.stdout);
  console.log('地图隔离测试通过，含旧档兼容、同坐标、视野、计数、删除和重启');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
