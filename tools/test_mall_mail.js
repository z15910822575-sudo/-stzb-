'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-mall-mail-'));
try {
  fs.cpSync(path.join(root,'lib'), path.join(tmp,'lib'), {recursive:true,
    filter:p => !fs.statSync(p).isFile() || p.endsWith('.js')});
  if (process.env.STZB_MAIL_TEST_OVERLAY)
    fs.cpSync(process.env.STZB_MAIL_TEST_OVERLAY, path.join(tmp,'lib'), {recursive:true});
  fs.mkdirSync(path.join(tmp,'data'));
  const configs = ['hero_cfg','hero_star','hero_skills','hero_hp','skill_table','client_item_cfg',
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
  const before=JSON.stringify(c.res);
  const good=mall.MALL_GOODS.find(g=>g.goodId===2);
  const m=mall.sendMallMail(c,1,good,0,1,'test:resource');
  assert.equal(JSON.stringify(c.res),before,'购买不得直接增加资源');
  assert.deepEqual(mail.rewardsOf(c.userid,1,m.id),[],'展示附件不能重复发放');
  assert.equal(mail.mallDeliveries(c.userid,1,m.id).length,1);
  assert.equal(mail.claimAllQuery(c.userid,1)[2]>=1,true);
  const r=mall.fulfillMallMail(c.userid,1,mail.mallDeliveries(c.userid,1,m.id)[0].delivery);
  assert(r.pushes.length); assert.equal(c.res.wood,good.amount);
  mail.claim(c.userid,1,m.id,true);
  assert.equal(mail.mallDeliveries(c.userid,1,m.id).length,0);
  const reserve=mall.MALL_GOODS.find(g=>g.kind==='reserve');
  const rm=mall.sendMallMail(c,1,reserve,0,1,'test:reserve');
  const oldReserve=Number(c.reserve?.count)||0;
  mall.fulfillMallMail(c.userid,1,mail.mallDeliveries(c.userid,1,rm.id)[0].delivery);
  assert.equal(c.reserve.count,oldReserve+reserve.amount);
  mail.claim(c.userid,1,rm.id,true);
  const hcfg=JSON.parse(fs.readFileSync(path.join(tmp,'data','hero_cfg.json'),'utf8'));
  const stars=JSON.parse(fs.readFileSync(path.join(tmp,'data','hero_star.json'),'utf8'));
  const heroId=Object.keys(hcfg).map(Number).find(id=>world.isRealHero(id) && Number(stars[id])===5);
  assert(heroId, '需要五星武将配置');
  const hg=mall.MALL_GOODS.find(g=>g.kind==='hero') || { goodId: 13, name: '自选五星武将', price: 0, kind: 'hero', amount: 1, test: true };
  const hm=mall.sendMallMail(c,1,hg,heroId,1,'test:hero');
  assert.equal(c.heroes.length,0);
  mall.fulfillMallMail(c.userid,1,mail.mallDeliveries(c.userid,1,hm.id)[0].delivery);
  assert.equal(c.heroes.length,1); assert.equal(c.heroes[0].advanceNum,5);
  mail.claim(c.userid,1,hm.id,true);
  const skin=mall.MALL_GOODS.find(g=>g.skinType==='winning');
  assert(skin,'需要连胜外观配置');
  if (skin) {
    const sm=mall.sendMallMail(c,1,skin,0,1,'test:skin');
    assert(c.mallPendingSkins[String(skin.goodId)]);
    assert.equal(require(path.join(tmp,'lib/appearance-skin')).ownsSkin(c,skin),false);
    mall.fulfillMallMail(c.userid,1,mail.mallDeliveries(c.userid,1,sm.id)[0].delivery);
    assert(!c.mallPendingSkins[String(skin.goodId)]);
    assert(require(path.join(tmp,'lib/appearance-skin')).ownsSkin(c,skin));
    mail.claim(c.userid,1,sm.id,true);
  }
  const citySkin=mall.MALL_GOODS.find(g=>g.skinType==='city');
  assert(citySkin,'需要城池外观配置');
  const cm=mall.sendMallMail(c,1,citySkin,0,1,'test:city-skin');
  assert(!c.citySkin); assert(cm.body.includes('<grant_mail_attachments>'));
  mall.fulfillMallMail(c.userid,1,mail.mallDeliveries(c.userid,1,cm.id)[0].delivery);
  assert.equal(c.citySkin,citySkin.skinId);
  mail.claim(c.userid,1,cm.id,true);
  console.log('PASS 商城邮件延迟发奖、资源、预备兵、外观及重复领取保护');
} finally { fs.rmSync(tmp,{recursive:true,force:true}); }
