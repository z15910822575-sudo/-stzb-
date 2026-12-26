'use strict';
const assert = require('assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const root = path.resolve(__dirname, '..');
const config = process.env.STZB_TEST_CONFIG_DIR || path.join(root, 'data');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-s2-inherit-'));
try {
  fs.cpSync(path.join(root,'lib'), path.join(tmp,'lib'), {recursive:true});
  fs.symlinkSync(path.join(root,'config'), path.join(tmp,'config'), 'dir');
  // MySQL 已是生产权威源：临时副本用无副作用桩，避免测试角色写入生产 players 表
  fs.writeFileSync(path.join(tmp, 'lib/mysql-store.js'), `'use strict';
const emp = async () => {};
let stamp = 0;
module.exports = {
  healthy: async () => false,
  savePlayer: emp, savePlayers: emp, loadPlayers: async () => ({}), maxUpdatedAt: async () => null,
  loadCollection: async () => null, saveCollection: emp, loadCollections: async () => ({}),
  queueCollectionSave: () => {}, queueCollectionPatch: async () => {}, flushCollections: async () => [],
  creds: () => ({}), nextSaveStamp: () => ++stamp, getMaxDbSaveVer: () => 0, isDown: () => true,
  _reset: () => { stamp = 0; },
};
`);
  const data = path.join(tmp,'data'); fs.mkdirSync(data);
  const staticFiles = ['hero_exp_need','city_siege_config','garrison_city_cfg','fort_native','fort_levels',
    'land_defenders','city_defenders','policy_cfg','hero_cfg','hero_skills','hero_ref','hero_star',
    'world','build_cfg','build_cost','build_res','land_production','power_value','skill_table',
    'affair_cfg','alliance-city-production','card_pack','custom_heroes','economy_market','gacha_pity',
    'game_asset_catalog','hero_type_features','hero_type_innate','login_rewards','nation_strategy_config',
    'recruit_timing','renown_native','scenic_map','skill_periodic','tianxia_cfg','world_event_tags',
    'battle_skill_rules','taishi_s1','taishi_camps_s1','taishi_army_profiles','taishi_native_armies','gear_config','portrait_cipher_repair_plan','season_presentation_assets','skill_research','tianxia_test_defaults','land_info_template','game_config','hero_hp','hero_type_cfg','b_class'];
  for (const n of [...staticFiles.map(x=>x+'.json'),'table_schema_99991.txt']) {
    const src = path.join(config,n); if (fs.existsSync(src)) fs.symlinkSync(src,path.join(data,n));
  }
  fs.mkdirSync(path.join(data,'map','instance'), {recursive:true});
  for (const n of ['template','layers']) {
    const src=path.join(config,'map',n);
    if(fs.existsSync(src)) fs.symlinkSync(src,path.join(data,'map',n),'dir');
  }
  fs.mkdirSync(path.join(data,'seasons','s2'),{recursive:true});
  for(const n of ['defenders.json','map-rules.json','hero-exchanges.json'])
    fs.copyFileSync(path.join(root,'data','seasons','s2',n),path.join(data,'seasons','s2',n));
  fs.writeFileSync(path.join(data,'servers.json'),JSON.stringify([
    {id:1,name:'S1',season:'s1',openTime:1700000000},{id:2,name:'S2',season:'s2',openTime:1700000001}]));
  for(const n of ['characters','lands','battles']) fs.writeFileSync(path.join(data,n+'.json'),'{}');
  const w=require(path.join(tmp,'lib/world'));
  for(const sid of [1,2]){
    const uid=998877662, {char}=w.ensureCharacter(uid,sid,'测试');
    const add=(heroId,level)=>w.addHero(uid,sid,heroId,{level,deferSave:true}).hero;
    const from=add(100023,25), to=add(100034,5);
    assert(from.skills[0]?.id && to.skills[0]?.id);
    from.skills[0].level=5; from.skills.push({id:200001,level:3}); to.skills[0].level=4;
    const targetBefore=JSON.parse(JSON.stringify(to.skills));
    const expected=from.skills.reduce((n,s)=>n+w.skillTotalExpAtLevel(s.id,s.level),0);
    const before=Number(char.res.skill)||0;
    const result=w.inheritHero(uid,sid,from.id,to.id);
    assert.equal(result.ok,true,result.error);
    assert.equal(from.level,5); assert.equal(to.level,25);
    assert.equal(from.skills.length,1); assert.equal(from.skills[0].level,1);
    assert.deepEqual(result.clearedSkillIds,[200001]);
    const clearedLib=w.skillLibrary(char).get(200001);
    assert.equal(clearedLib.learnedNum,0); assert.equal(clearedLib.learnedHero,'');
    if(sid===2){
      assert.deepEqual(to.skills,targetBefore);
      assert.equal(result.skillGain,expected);
      assert.equal(char.res.skill,before+expected);
    } else assert.notDeepEqual(to.skills,targetBefore);
  }
  console.log('PASS S2 inheritance refunds source skills; S1 behavior preserved');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
