'use strict';
const cfg = require('../data/hero_achieve_cfg.json');
const heroes = require('../data/hero_cfg.json');
const FRAME = 101260;
const MARKER = '__stzb_hero_achieve_v1__';
const COMMANDS = new Set(['UNLOCK_HERO_ACHIEVE','HERO_ACHIEVE_FINISH_REWARD']);
const eventsBus = new (require('events').EventEmitter)();
const now = () => Math.floor(Date.now()/1000);
function baseId(id) {
  const raw = heroes[String(id)]?.raw;
  return raw ? Number(raw[43]) || Number(id) : 0;
}
function config(id) { return cfg.unlock[String(baseId(id))]; }
function rowFor(c,id) { return (c.heroAchieves || []).find(r=>Number(r.achieve_heroid)===baseId(id)); }
function costs(conf) {
  return Object.fromEntries(String(conf?.[2]||'').split(';').filter(Boolean).map(s=>{
    const [key,id,num]=s.split(',').map(Number); return [key,{id,num}];
  }));
}
function ensure(c,id) {
  if (!Array.isArray(c.heroAchieves)) c.heroAchieves=[];
  let row=rowFor(c,id);
  if (!row) {
    const max=c.heroAchieves.reduce((m,r)=>Math.max(m,Number(r.acheive_id_u)||0),0);
    const uid=Math.max(Date.now(),max+1,Number(c.nextHeroAchieveId)||0);
    c.nextHeroAchieveId=uid+1;
    row={acheive_id_u:uid,userid:Number(c.userid),achieve_heroid:baseId(id),
      fight_achieve_data:'',policy_achieve_data:'',finish_reward:0,unlock_time:now(),
      red_dot_time:now(),view:0,unlock_type:0,policy_achieve_complete_time:0,
      season_completed:0,current_season_finish_count:'',hero_achieve_special_title_record:''};
    c.heroAchieves.push(row);
  }
  return row;
}
function ownedHero(c,uid) {return (c.heroes||[]).find(h=>Number(h.id)===Number(uid));}
function unlock(c,mode,target,costIndex) {
  if (!c || ![0,1].includes(Number(mode)) || !Number.isSafeInteger(Number(costIndex))) return {error:'参数无效'};
  const h=Number(mode)===0?ownedHero(c,target):null;
  const id=h?Number(h.heroId):Number(target);
  const conf=config(id);
  if ((Number(mode)===0 && !h) || !conf || Number(heroes[String(id)]?.raw?.[4])!==4)
    return {error:'该武将无法解锁成就'};
  if (rowFor(c,id)) return {error:'该武将成就已解锁'};
  const cost=costs(conf)[Number(costIndex)];
  if (!cost || !Number.isSafeInteger(cost.num) || cost.num<=0) return {error:'解锁方式无效'};
  let res=null, item=null;
  if (Number(costIndex)===1 && cost.id===96) {
    res=c.res; if (!res || Number(res.yufu||0)<cost.num) return {error:'四通玉符不足'};
    res.yufu=Number(res.yufu)-cost.num;
  } else if (Number(costIndex)===2 && cost.id===27) {
    if (Number(c.honor||0)<cost.num) return {error:'荣誉不足'};
    c.honor=Number(c.honor)-cost.num;
  } else if (Number(costIndex)===4 && cost.id===2000100009) {
    item=(c.items||[]).find(x=>Number(x.itemId)===cost.id);
    if (!item || Number(item.num)<cost.num) return {error:'武将成就券不足'};
    item.num=Number(item.num)-cost.num;
    if (!item.num) c.items=c.items.filter(x=>x!==item);
  } else return {error:'解锁方式无效'};
  return {row:ensure(c,id),res,item};
}
function progress(row) {
  const counts={};
  for (const part of String(row.fight_achieve_data||'').split(';')) {
    const [id,n]=part.split(',').map(Number); if(id&&Number.isFinite(n))counts[id]=n;
  }
  return counts;
}
function encode(counts) {return Object.entries(counts).map(([id,n])=>id+','+Math.max(0,Math.floor(n))+';').join('');}
function complete(row) {
  const conf=cfg.unlock[String(row.achieve_heroid)], counts=progress(row);
  return !!conf && String(conf[1]).split(',').some(id=> {
    const a=cfg.achievements[id]; return a && Number(counts[id]||0)>=Number(a[4]) && Number(a[4])>0;
  });
}
function addFacade(c,base,fid) {
  if(!Array.isArray(c.facadeCards)) c.facadeCards=[];
  const old=c.facadeCards.find(r=>Number(r.base_heroid)===base&&Number(r.facade_heroid)===fid);
  if(old)return old;
  const max=c.facadeCards.reduce((n,r)=>Math.max(n,Number(r.id)||0),0);
  const id=Math.max(max+1,Number(c.nextFacadeCardId)||1);c.nextFacadeCardId=id+1;
  const r={id,userid:Number(c.userid),base_heroid:base,facade_heroid:fid,surface_tips:1,
    first_use_time:now(),end_time:0,gain_type:0,sender_role_id:'0',sender_role_name:'',
    sender_hero_head_id:0,sender_head_frame:'',msg:'',read:1,show_msg:0,rotate:0,rotate_add_time:0};
  c.facadeCards.push(r);return r;
}
function claim(c,mode,recordId,target) {
  if(!c || ![0,1].includes(Number(mode)))return {error:'参数无效'};
  const row=(c.heroAchieves||[]).find(r=>Number(r.acheive_id_u)===Number(recordId));
  const h=Number(mode)===0?ownedHero(c,target):null;
  const id=h?Number(h.heroId):Number(target);
  if(!row || (Number(mode)===0&&!h) || baseId(id)!==Number(row.achieve_heroid)) return {error:'成就记录不存在'};
  if(row.finish_reward) return {error:'奖励已领取'};
  if(!complete(row))return {error:'成就尚未完成'};
  row.finish_reward=1;row.red_dot_time=0;
  const base=require('./hero-card-border').judgeId(id);
  const conf=config(id), portrait=Math.floor(Number(conf[3])/100);
  const rows=[];
  if(heroes[String(portrait)])rows.push(addFacade(c,base,portrait));
  return {row,rows};
}
// Combat counters supported by the available battle events. Unknown conditions are left untouched.
function recordBattle(c,participants,result) {
  if(!c || !Array.isArray(c.heroAchieves)||!result||!Array.isArray(result.roundsLog))return false;
  const ids=new Set(participants.map(h=>Number(h.id))), events=result.roundsLog.flatMap(r=>r.events||[]);
  let changed=false; const updated=[];
  for(const row of c.heroAchieves) {
    const conf=cfg.unlock[String(row.achieve_heroid)];
    if(!conf||Number(row.unlock_type)===-1)continue;
    const matching=participants.filter(h=>baseId(h.heroId)===Number(row.achieve_heroid)&&ids.has(Number(h.id)));
    if(!matching.length)continue;
    const counts=progress(row); let rowChanged=false;
    for(const aid of String(conf[1]).split(',')) {
      const a=cfg.achievements[aid]; if(!a || Number(counts[aid]||0)>=Number(a[4]))continue;
      const cond=String(a[5]||'').split(';').filter(Boolean).map(x=>x.split(',').map(Number));
      const scope=cond.find(x=>x[0]===10)?.[1], threshold=cond.find(x=>x[0]===103);
      const filters=cond.filter(x=>x[0]!==10&&x[0]!==103);
      if(![11,12].includes(scope))continue;
      // Only apply conditions whose meaning is known from the configuration.
      if(filters.some(x=>![24,25,32,50,103].includes(x[0])))continue;
      if(threshold && (threshold[1]!==1 || ![20100,20200,20400,20500,20700,24000,27900].includes(Number(a[1]))))continue;
      const heroSet=new Set((scope===12?matching:participants).map(h=>Number(h.id)));
      let ev=events.filter(e=>heroSet.has(Number(e.source)));
      for(const f of filters) {
        if(f[0]===24)ev=ev.filter(e=>f.slice(1).includes(Number(e.skillId)));
        if(f[0]===25)ev=ev.filter(e=>f.slice(1).includes(({active:3,pursuit:4})[require('./battle').skillById(e.skillId)?.type]));
        if(f[0]===32)ev=ev.filter(e=>f.slice(1).includes(21)&&
          (result.bStats?.heroes||[]).some(h=>Number(h.id)===Number(e.target)&&h.pos==='base'));
        if(f[0]===50)ev=ev.filter(e=>f.slice(1).includes(e.kind==='strategy'?52:e.kind==='physical'||e.kind==='normal'?53:-1));
      }
      let n=0;
      if(threshold) {
        const type=Number(a[1]), limit=Number(threshold[2]);let value=0;
        if(type===20200||type===20500)value=ev.reduce((sum,e)=>sum+(Number(e.damage)||0),0);
        if(type===20100||type===20400)value=ev.filter(e=>e.kind==='cast').length;
        if(type===20700) {
          if(filters.length)continue;
          value=events.filter(e=>heroSet.has(Number(e.target))&&Number(e.damage)>0).length;
        }
        if(type===24000)value=ev.reduce((sum,e)=>sum+(e.kind==='heal'?Number(e.amount)||0:0),0);
        if(type===27900)value=ev.filter(e=>e.kind==='heal'&&Number(e.amount)>0).length;
        n=limit>0&&value>=limit?1:0;
      } else switch(Number(a[1])) {
        case 10600:n=ev.filter(e=>(e.kind==='normal'||e.calc?.normal)&&Number(e.damage)>0).length;break;
        case 10700:n=ev.filter(e=>e.kind==='cast').length;break;
        case 11800: case 14600: {
          const targets=new Set((result.bStats?.heroes||[]).filter(h=>Number(h.troops)===0).map(h=>Number(h.id)));
          const last=new Map();
          for(const round of result.roundsLog)for(const hit of round.hitsA||[])if(Number(hit.dmg)>0)last.set(Number(hit.target),hit);
          n=[...last].filter(([target,hit])=>targets.has(target)&&heroSet.has(Number(hit.attacker))&&
            (Number(a[1])===11800 || hit.kind==='normal' || hit.calc?.normal)).length;break;
        }
        case 10100: case 10200: case 10900: case 12000: case 12100:
          if(Number(a[1])===12100 && !filters.some(f=>f[0]===36))continue;
          n=ev.reduce((s,e)=>s+(Number(e.damage)||0),0);break;
        case 11300:case 15200:n=ev.filter(e=>e.kind==='heal'&&Number(e.amount)>0&&Number(e.source)!==Number(e.target))
          .reduce((s,e)=>s+(Number(a[1])===15200?1:Number(e.amount)),0);break;
        default:continue;
      }
      if(n>0){counts[aid]=Math.min(Number(a[4]),Number(counts[aid]||0)+n);changed=true;rowChanged=true;}
    }
    if(rowChanged){row.fight_achieve_data=encode(counts);updated.push(row);}
  }
  if(updated.length)eventsBus.emit('progress',c,updated);
  return changed;
}
module.exports={eventsBus,FRAME,MARKER,COMMANDS,baseId,config,rowFor,costs,unlock,claim,progress,complete,recordBattle};
