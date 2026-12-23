'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'), config=process.env.STZB_TEST_CONFIG_DIR||path.join(root,'data');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-war-prep-'));
try {
  fs.cpSync(path.join(root,'config'),path.join(tmp,'config'),{recursive:true});
  fs.cpSync(path.join(root,'lib'),path.join(tmp,'lib'),{recursive:true});
  const data=path.join(tmp,'data');fs.mkdirSync(data);
  const files=['hero_exp_need','city_siege_config','garrison_city_cfg','fort_native','fort_levels',
    'land_defenders','city_defenders','policy_cfg','hero_cfg','hero_skills','hero_ref','hero_star',
    'world','build_cfg','build_cost','build_res','land_production','power_value','skill_table',
    'affair_cfg','alliance-city-production','card_pack','custom_heroes','economy_market','gacha_pity',
    'game_asset_catalog','hero_type_features','hero_type_innate','login_rewards','nation_strategy_config',
    'recruit_timing','renown_native','scenic_map','skill_periodic','tianxia_cfg','world_event_tags',
    'taishi_s1','taishi_camps_s1','taishi_native_armies','gear_config','hero_achieve_cfg',
    'battle_skill_rules','land_info_template','game_config','hero_hp','hero_type_cfg','b_class','season_settlement_config'];
  for(const n of [...files.map(n=>n+'.json'),'table_schema_99991.txt']) {
    const src=path.join(config,n);if(fs.existsSync(src))fs.symlinkSync(src,path.join(data,n));
  }
  fs.mkdirSync(path.join(data,'map','instance'),{recursive:true});
  for(const n of ['template','layers']) {
    const src=path.join(config,'map',n);if(fs.existsSync(src))fs.symlinkSync(src,path.join(data,'map',n),'dir');
  }
  fs.mkdirSync(path.join(data,'seasons','s2'),{recursive:true});
  for(const n of fs.readdirSync(path.join(root,'data','seasons','s2')).filter(n=>n.endsWith('.json')))
    fs.copyFileSync(path.join(root,'data','seasons','s2',n),path.join(data,'seasons','s2',n));
  const source={id:2,name:'二服',season:'s2',status:'smooth',openTime:1700000000};
  fs.writeFileSync(path.join(data,'servers.json'),JSON.stringify([source]));
  for(const n of ['characters','lands','battles'])fs.writeFileSync(path.join(data,n+'.json'),'{}');
  const load=n=>require(path.join(tmp,'lib',n));
  const world=load('world'),servers=load('servers'),unions=load('union'),mail=load('mail');
  const rules=load('season-rules'), prep=load('war-preparation').createService({directory:data,batchSize:1});
  assert.equal(rules.nextSeason('s2'),'prep');
  assert(!servers.create({name:'旧赛季',season:'s3'}).ok);
  const region=world.birthRegions()[0].region_id;
  const a=world.createRole(900001,2,'测试甲',region,{seasonTransfer:true});
  const b=world.createRole(900002,2,'测试乙',region,{seasonTransfer:true});
  const hero=world.addHero(a.userid,2,100023).hero;
  hero.level=32;hero.hp=1234;hero.skills=[{id:200001,level:5}];
  a.armies[0].base=hero.id;hero.armyId=a.armies[0].armyId;
  a.res.hufu=123;a.res.yufu=456;a.res.skill=789;a.res.wood=987654;
  a.researchedSkills={'200001':{num:2,progress:75}};
  a.heroIdentities={'100023':2};a.gears=[{id:1,heroUid:hero.id,gearId:10}];
  const union=unions.createUnion({leaderUid:a.userid,serverId:2,name:'测试同盟'}).union;
  assert(unions.joinDirect(union.id,b.userid).ok);
  assert(unions.appointVice(a.userid,2,b.userid).ok);
  world.saveChars();
  const key='2:s2:1700000000';
  fs.writeFileSync(path.join(data,'season_settlements.json'),JSON.stringify({[key]:{
    status:'completed',delivery:'prep',snapshot:{season:'s2',recipients:[
      {uid:a.userid,eligible:true,rank:'割据',renownLevel:4,reward:[[98,100]]},
      {uid:b.userid,eligible:false,reward:[]} ]}}}));
  assert(prep.sourceLocked(2));
  for(let i=0;i<5;i++)prep.tick();
  const dest=servers.list().find(s=>s.season==='prep');
  assert(dest);assert.equal(servers.get(2).status,'maintenance');
  assert(!servers.create({name:'第二备战区',season:'prep'}).ok);
  assert(!servers.remove(dest.id).ok);
  const moved=world.getCharacter(a.userid,dest.id), other=world.getCharacter(b.userid,dest.id);
  assert.equal(moved.heroes[0].level,32);assert.equal(moved.heroes[0].hp,1234);
  assert.equal(moved.heroes[0].armyId,moved.armies[0].armyId);
  assert.equal(moved.armies[0].base,hero.id);
  assert.equal(moved.res.hufu,123);assert.equal(moved.res.yufu,456);
  assert.equal(moved.res.skill,789);assert.equal(moved.res.wood,987654);
  assert.deepEqual(moved.researchedSkills,a.researchedSkills);
  assert.deepEqual(moved.heroIdentities,a.heroIdentities);
  assert.equal(moved.gears[0].heroUid,hero.id);
  assert(world.mapCities().length>0);
  world.lands(2)['12300456']={owner:a.userid,serverId:2,level:1};
  assert(!world.getLand(12300456,dest.id));
  assert.equal(moved.unionId,other.unionId);
  assert.equal(unions.getUnion(moved.unionId).viceUid,b.userid);
  assert.equal(mail.list(a.userid,dest.id).filter(m=>m.sourceKey==='season-settlement:'+key).length,1);
  assert.equal(prep.destination(key,a.userid).id,dest.id);
  assert(!prep.targetPending(dest.id,a.userid));
  assert.equal(world.getCharacter(a.userid,2).heroes[0].level,32);
  // A second service instance simulates a restart after transfer.
  load('war-preparation').createService({directory:data,batchSize:1}).tick();
  assert.equal(mail.list(a.userid,dest.id).filter(m=>m.sourceKey==='season-settlement:'+key).length,1);
  assert.equal(prep.status()[0].players.done,2);
  assert.equal(prep.status()[0].teams.done,1);
  // An explicitly configured deadline triggers settlement and transfer.
  const now=Math.floor(Date.now()/1000);
  const scheduled=servers.create({name:'定时二区',season:'s2',openTime:now-1000,seasonEndTime:now-1}).server;
  assert(scheduled);
  world.createRole(900003,scheduled.id,'定时角色',region,{seasonTransfer:true});
  for(let i=0;i<4;i++)prep.tick();
  assert(prep.sourceLocked(scheduled.id));
  assert(world.getCharacter(900003,dest.id)?.createTime);
  assert(!servers.update(scheduled.id,{season:'s1'}).ok);
  console.log('PASS 常驻区服、角色与兵力、资源、同盟、邮件、定时结算、重启幂等');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
