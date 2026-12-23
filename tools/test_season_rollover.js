'use strict';
const assert=require('assert/strict'), fs=require('fs'), os=require('os'), path=require('path');
const root=path.resolve(__dirname,'..');
const config=process.env.STZB_TEST_CONFIG_DIR || path.join(root,'data');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-rollover-'));
try {
  fs.cpSync(path.join(root,'config'),path.join(tmp,'config'),{recursive:true});
  // 所有写入均位于临时目录。
  fs.cpSync(path.join(root,'lib'),path.join(tmp,'lib'),{recursive:true});
  const data=path.join(tmp,'data');fs.mkdirSync(data);
  const staticFiles=['hero_exp_need','city_siege_config','garrison_city_cfg','fort_native','fort_levels',
    'land_defenders','city_defenders','policy_cfg','hero_cfg','hero_skills','hero_ref','hero_star',
    'world','build_cfg','build_cost','build_res','land_production','power_value','skill_table',
    'affair_cfg','alliance-city-production','card_pack','custom_heroes','economy_market','gacha_pity',
    'game_asset_catalog','hero_type_features','hero_type_innate','login_rewards','nation_strategy_config',
    'recruit_timing','renown_native','scenic_map','skill_periodic','tianxia_cfg','world_event_tags',
    'taishi_s1','taishi_camps_s1','taishi_native_armies','gear_config','hero_achieve_cfg','battle_skill_rules','land_info_template','game_config','hero_hp','hero_type_cfg','b_class'];
  for(const n of [...staticFiles.map(x=>x+'.json'),'table_schema_99991.txt']) {
    const src=path.join(config,n);if(fs.existsSync(src))fs.symlinkSync(src,path.join(data,n));
  }
  fs.mkdirSync(path.join(data,'map','instance'),{recursive:true});
  for(const n of ['template','layers']) {
    const src=path.join(config,'map',n);if(fs.existsSync(src))fs.symlinkSync(src,path.join(data,'map',n),'dir');
  }
  fs.mkdirSync(path.join(data,'seasons','s2'),{recursive:true});
  for(const n of ['defenders.json','map-rules.json','hero-exchanges.json']) {
    const src=path.join(config,'seasons','s2',n);if(fs.existsSync(src))fs.copyFileSync(src,path.join(data,'seasons','s2',n));
  }
  const source={id:1,name:'S1',season:'s1',openTime:1700000000}, target={id:2,name:'S2',season:'s2',openTime:1700000001};
  fs.writeFileSync(path.join(data,'servers.json'),JSON.stringify([source,target]));
  for(const n of ['characters','lands','battles'])fs.writeFileSync(path.join(data,n+'.json'),'{}');
  const w=require(path.join(tmp,'lib/world')), mod=require(path.join(tmp,'lib/season-rollover'));
  const store=mod.store(), uid=998877662, region=w.birthRegions()[0].region_id;
  w.createRole(uid,1,'测试来源',region);
  const from=w.getCharacter(uid,1), h=w.addHero(uid,1,100023).hero;
  h.level=30;h.advanceNum=3;h.awakeState=1;h.heroTypeExt='1,0,0';
  h.heroType=12;h.heroTypeEffect=1;h.policyAwaken=1;h.resetMaterials={policy:[100034,100034]};
  from.res.hufu=1234;from.res.yufu=567;from.researchedSkills={'200001':{num:2,progress:75}};
  const prepFile=path.join(data,'season_preparation.json');
  fs.writeFileSync(prepFile,JSON.stringify({players:{x:{sourceId:1,uid,state:'enrolled',snapshot:{name:'测试',heroes:[]}}},batches:{}}));
  assert.equal(store.preview(source,target,w,()=>false).players[0].status,'conflict');
  fs.unlinkSync(prepFile);
  const preview=store.preview(source,target,w,()=>false);
  assert.equal(preview.ready,1);
  assert.equal(store.preview(source,target,w,()=>true).players[0].status,'online');
  assert.throws(()=>store.stage(source,target,w,()=>true,preview.token,2),/预览已变化/);
  assert.throws(()=>store.stage(source,target,w,()=>false,preview.token,3),/确认目标/);
  assert.equal(store.stage(source,target,w,()=>false,preview.token,2).staged,1);
  assert(store.locked(1,uid));
  assert.equal(store.preview(source,target,w,()=>false).players[0].status,'staged');
  const dest=w.createRole(uid,2,'测试目标',region,{seasonTransfer:true});
  assert.equal(dest.heroes.length,1);assert.equal(dest.heroes[0].id,h.id);
  assert.equal(dest.heroes[0].level,1);assert.equal(dest.heroes[0].advanceNum,3);
  assert.equal(dest.heroes[0].awakeState,1);assert.equal(dest.heroes[0].armyId,0);
  const heroCfg=require(path.join(data,'hero_cfg.json'))['100023'];
  assert.equal(dest.heroes[0].heroType,Number(heroCfg.f6||heroCfg.raw?.[6]));
  assert.equal(dest.heroes[0].heroTypeExt,'1,0,0');assert.equal(dest.heroes[0].policyAwaken,1);
  assert.deepEqual(dest.heroes[0].resetMaterials.policy,[100034,100034]);
  assert.equal(dest.heroes[0].hp,0);assert.equal(dest.res.hufu,1234);assert.equal(dest.res.yufu,567);
  assert.equal(dest.researchedSkills['200001'].progress,75);
  assert.equal(from.heroes[0].level,30);assert.equal(w.createRole(uid,2,'重复建角',region),dest);
  assert(store.locked(1,uid));
  assert.equal(store.manage(source,target,w,'cancel',2).updated,0);
  assert.equal(mod.createStore(data).locked(1,uid),true);
  assert.throws(()=>store.preview(target,source,w,()=>false),/S1/);
  const uid2=uid+1;w.createRole(uid2,1,'第二来源',region);w.addHero(uid2,1,100034);
  const p2=store.preview(source,target,w,()=>false);
  assert.equal(p2.players.find(p=>p.uid===uid).status,'staged');
  store.stage(source,target,w,()=>false,p2.token,2);
  assert.equal(store.manage(source,target,w,'cancel',2).updated,1);assert(!store.locked(1,uid2));
  // 模拟角色保存前中断和保存后确认前中断。
  const p3=store.preview(source,target,w,()=>false);store.stage(source,target,w,()=>false,p3.token,2);
  const empty=w.ensureCharacter(uid2,2).char;
  const claim=store.beginClaim(2,uid2,empty,w);assert(claim);
  assert.throws(()=>store.beginClaim(2,uid2,empty,w),/待管理员/);
  assert.equal(store.manage(source,target,w,'recover',2).updated,1);
  const claim2=store.beginClaim(2,uid2,empty,w);
  empty.createTime=1;empty.seasonCarryoverId=claim2.id;
  assert.equal(store.manage(source,target,w,'recover',2).updated,1);
  assert.equal(store.beginClaim(2,uid2,empty,w),null);
  const uid3=uid+2;w.createRole(uid3,1,'已有来源',region);w.createRole(uid3,2,'已有目标',region,{seasonTransfer:true});
  assert.equal(store.preview(source,target,w,()=>false).players.find(p=>p.uid===uid3).status,'conflict');
  assert(!store.locked(1,uid3));
  console.log('PASS S1→S2 预览、暂存、建角领取、重复保护、冲突、取消、恢复与持久化');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
