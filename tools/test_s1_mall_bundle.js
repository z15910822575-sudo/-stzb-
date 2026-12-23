'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-mall-mail-'));
try {
  fs.cpSync(path.join(root,'config'),path.join(tmp,'config'),{recursive:true});
  fs.cpSync(path.join(root,'lib'), path.join(tmp,'lib'), {recursive:true,
    filter:p => !fs.statSync(p).isFile() || p.endsWith('.js')});
  if (process.env.STZB_MAIL_TEST_OVERLAY)
    fs.cpSync(process.env.STZB_MAIL_TEST_OVERLAY, path.join(tmp,'lib'), {recursive:true});
  fs.mkdirSync(path.join(tmp,'data'));
  fs.cpSync(path.join(root,'data','seasons'),path.join(tmp,'data','seasons'),{recursive:true});
  const configs = ['gear_config','hero_cfg','hero_star','hero_skills','hero_hp','skill_table','client_item_cfg',
    'city_skins','appearance_skins','item_whitelist','world','game_config','hero_advance','hero_ref',
    'alliance-city-production','battle_skill_rules','card_pack','city_defenders','city_siege_config',
    'economy_market','fort_levels','fort_native','garrison_city_cfg','hero_exp_need','hero_type_cfg',
    'land_defenders','login_rewards','nation_strategy_config','policy_cfg','recruit_timing','renown_native',
    'skill_periodic','tianxia_cfg','custom_heroes','build_cfg','build_cost','server_config','servers','recruit_cost','hero_pool'];
  for (const name of configs) {
    const src=path.join(process.env.STZB_MAIL_TEST_CONFIG || root,'data',name+'.json');
    const fallback=path.join(root,'data',name+'.json');
    if (fs.existsSync(src)) fs.copyFileSync(src,path.join(tmp,'data',name+'.json'));
    else if (fs.existsSync(fallback)) fs.copyFileSync(fallback,path.join(tmp,'data',name+'.json'));
  }
  fs.copyFileSync(path.join(root,'data','table_schema_99991.txt'),path.join(tmp,'data','table_schema_99991.txt'));
  for (const name of ['characters','lands','battles','mail'])
    fs.writeFileSync(path.join(tmp,'data',name+'.json'),'{}');
  const world=require(path.join(tmp,'lib/world'));
  const mail=require(path.join(tmp,'lib/mail'));
  const mall=require(path.join(tmp,'lib/routes-mall'));
  const c={userid:12345,serverId:1,cityWid:3870472,name:'test',heroes:[],armies:[],marches:[],builds:[],res:{}};
  world.upsertCharacter(c);
  const servers=require(path.join(tmp,'lib/servers'));
  servers.servers=[{id:2,season:'s1',name:'S1'},{id:3,season:'s2',name:'S2'}];
  const cfg=require(path.join(tmp,'config/s1-mall-heroes.json'));
  const g=mall.MALL_GOODS.find(x=>x.goodId===90003);
  assert(g && g.price===0);
  assert(mall.goodsList(c,2).some(x=>x.goodId===90003));
  assert(!mall.goodsList(c,3).some(x=>x.goodId===90003));
  assert.throws(()=>mall.sendMallMail(c,2,g,0,1,'test:wrong-season'),/S1/);
  const m=mall.sendMallMail(c,1,g,0,1,'test:bundle');
  assert.equal(c.heroes.length,0);
  assert(m.body.includes('<grant_mail_attachments>'));
  const delivery=mail.mallDeliveries(c.userid,1,m.id)[0].delivery;
  world.upsertCharacter({...c,serverId:2,heroes:[]});
  assert.throws(()=>mall.fulfillMallMail(c.userid,2,delivery),/S1/);
  const result=mall.fulfillMallMail(c.userid,1,delivery);
  assert.equal(c.heroes.length,cfg.heroIds.length);
  assert.deepEqual(c.heroes.map(h=>h.heroId),cfg.heroIds);
  assert(c.heroes.every(h=>h.advanceNum===2));
  assert(result.pushes[0][1].length>=cfg.heroIds.length);
  mail.claim(c.userid,1,m.id,true);
  assert.equal(mail.mallDeliveries(c.userid,1,m.id).length,0);
  console.log('PASS S1 礼包展示、赛季限制、邮件发放与二红：'+c.heroes.length+' 张');
} finally { fs.rmSync(tmp,{recursive:true,force:true}); }
