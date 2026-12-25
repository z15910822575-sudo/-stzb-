'use strict';

const shared = require('./shared-fort');
const fort = require('./fort');
const world = require('./world');
const schema = require('./schema99991');
const n = v => Number(v) || 0;
const COMMANDS = new Set([
  'QUERY_SHARE_FORT_ARMY_INFO','QUERY_SHARE_FORT_ARMY_DETAIL','QUERY_SHARE_FORT_ARMY_COUNT_INFO',
  'CHANGE_SHARE_FORT_POS','REMOVE_SHARE_FORT_ARMY','CHANGE_FORT_SHARE','CANCEL_CHANGE_FORT_SHARE',
  'CHANGE_FORT_SHARE_WHEN_BUILD_FINISH','CHANGE_FORT_SHARE_WHEN_CONQUER_BUILD'
]);
function access(c,wid) {
  const hit = fort.at(wid,c.serverId);
  return hit && (n(hit.char.userid) === n(c.userid) || shared.sharedFor(c,wid)) ? hit : null;
}
function heroObject(c,h) {
  const row = schema.heroRow(c,h);
  return row ? Object.fromEntries(schema.tableColumns('Tb_hero').map((k,i) => [k,row[i]])) : {};
}
function armyInfo(c,a) {
  const h = (c.heroes || []).find(x => n(x.id) === n(a.base)) || (c.heroes || []).find(x => n(x.id) === n(a.middle)) || (c.heroes || []).find(x => n(x.id) === n(a.front));
  if (!h) return null;
  const hs = ['front','middle','base'].map(k => (c.heroes || []).find(x => n(x.id) === n(a[k]))).filter(Boolean);
  const hr = heroObject(c,h);
  return [n(a.armyId),0,n(c.userid),String(c.name||''),n(h.heroId),n(h.level),n(h.hp),
    hs.reduce((s,x)=>s+n(x.hp),0),n(a.state),n(a.state),n(a.state),0,0,0,0,
    hr.skill || '',n(hr.hero_type),n(hr.card_border),n(hr.hero_type_advance),n(hr.dynamic_icon),1,
    n(a.resideWid),n(a.targetWid),2,0];
}
function info(hit) {
  const {char:c,fort:f}=hit, stats=fort.levelStats(c,f);
  const armies=shared.occupants(c,f).map(x=>(x.char.armies||[]).find(a=>n(a.armyId)===x.armyId) &&
    armyInfo(x.char,(x.char.armies||[]).find(a=>n(a.armyId)===x.armyId))).filter(Boolean);
  const b=fort.building(c,f.wid);
  return [n(f.wid),n(c.userid),String(f.name||'要塞'),fort.durability(c,f),n(stats.durability),
    n(b && (b.state ? b.previousLevel : b.level)) || 1,String(c.name||''),[],armies];
}
function detail(hit,armyId) {
  const entry=shared.occupants(hit.char,hit.fort).find(x=>n(x.armyId)===n(armyId));
  if (!entry) return null;
  const c=entry.char,a=(c.armies||[]).find(x=>n(x.armyId)===n(armyId));
  if (!a) return null;
  const hs=['front','middle','base'].map(k=>(c.heroes||[]).find(h=>n(h.id)===n(a[k]))).filter(Boolean);
  const ar=schema.armyRow(c,a);
  const obj=Object.fromEntries(schema.tableColumns('Tb_army').map((k,i)=>[k,ar?.[i] || 0]));
  return [n(a.armyId),n(hit.fort.wid),hs.map(h=>heroObject(c,h)),obj,
    hs.map(h=>world.heroHpMax(h,c)),hs.map(h=>n(h.heroId)),
    hs.map(h=>n(h.energyMax)||100),{},1,4,hs.map(()=>null), '__stzb_share_detail_v1__'];
}
function handle(c,cmd,name,p) {
  const reply = value => ({reply:[cmd,value],note:'共享要塞'});
  const error = msg => ({reply:[cmd,null],pushes:[[90002,[cmd,msg],0]],note:'共享要塞操作失败'});
  if (!c || !COMMANDS.has(name) || !Array.isArray(p)) return error('当前操作无效');
  if (name === 'QUERY_SHARE_FORT_ARMY_INFO' || name === 'QUERY_SHARE_FORT_ARMY_COUNT_INFO') {
    const hit=access(c,p[0]);
    if (!hit) {
      const wild=world.ownedWildFort(c,p[0]);
      if (wild && name==='QUERY_SHARE_FORT_ARMY_COUNT_INFO')
        return reply([n(wild.capacity)-world.wildFortRemaining(c,wild),n(wild.capacity)||5]);
      return error('无权访问该要塞');
    }
    if (name==='QUERY_SHARE_FORT_ARMY_COUNT_INFO') {
      const s=shared.capacity(hit.char,hit.fort);
      return reply([s.guests,s.slots]);
    }
    return reply(info(hit));
  }
  if (name === 'QUERY_SHARE_FORT_ARMY_DETAIL') {
    const hit=access(c,p[1]), d=hit && detail(hit,p[0]);
    return d ? reply(d) : error('未找到该部队');
  }
  let r;
  if (name==='CHANGE_SHARE_FORT_POS') r=shared.position(c,...p);
  else if (name==='REMOVE_SHARE_FORT_ARMY') r=shared.removeGuest(c,...p);
  else if (name==='CHANGE_FORT_SHARE') r=shared.change(c,p[0],p[1]);
  else if (name==='CANCEL_CHANGE_FORT_SHARE') {
    r=shared.cancel(c,p[0]);
  } else if (name==='CHANGE_FORT_SHARE_WHEN_BUILD_FINISH') {
    const f=fort.get(c,p[0]);
    if (!f || !n(f.endTime) || !shared.eligible(c) || fort.camp(f) || ![0,1].includes(n(p[1]))) return error('无法设置共享');
    f.shareCount=n(p[1]); r={fort:f,changes:[]};
  } else return error('当前操作暂未支持');
  if (r.error) return error(r.error);
  world.saveChars(c);
  shared.notify({owner:c,fort:r.fort,changes:r.changes||[]});
  return reply(name==='REMOVE_SHARE_FORT_ARMY' ? [n(p[0]),n(p[1])] : null);
}
module.exports={COMMANDS,handle,info,detail};
