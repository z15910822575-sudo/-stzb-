'use strict';
// Equipment state is owned by the server. Configuration is extracted from the client.
const cfg = require('../data/gear_config.json');
const gearCfg = new Map(cfg.gear.map(r => [r[0],r]));
const features = new Map(cfg.feature.map(r => [r[0],r]));
const materialFields = {46:'bin_tie',47:'zuo_mu',48:'chi_zhu_shan_tie',49:'xiao_ye_zi_tan',
  52:'qing_tong',53:'wu_gang',54:'bai_xiang_mu',55:'wu_tong_mu',78:'gear_feature_hammer'};
const resFields = {1:'wood',2:'stone',3:'iron',4:'food',5:'money',58:'gong_xun',98:'hufu',99:'yufu'};
const strings = new Set(['skill','feature_temp','defeated_userids','featurer_name','help_featurer_name',
  'support_user_name','support_user_role_id','rent_user_name','rent_user_role_id','policy']);
const now = () => Math.floor(Date.now()/1000);
const nextRefreshTime = t => t ? (Math.floor((Number(t)+28800)/86400)+1)*86400-28800 : 0;
const pairs = s => String(s||'').split(';').filter(Boolean).map(x=>x.split(',').map(Number))
  .filter(x=>Number.isSafeInteger(x[0]) && Number.isSafeInteger(x[1]) && x[1]>=0);
const list = c => Array.isArray(c?.gears) ? c.gears : [];
const find = (c,id) => list(c).find(g=>Number(g.id)===Number(id));
function row(g, columns) {
  const values = {gear_id_u:g.id,gear_id:g.gearId,userid:g.userid,skill:g.skill||'',
    feature_id:g.featureId||0,state:g.state||0,finish_time:g.finishTime||0,level:g.level||0,
    phase:g.phase||1,heroid_u:g.heroUid||0,gen_feature_skill_count:g.genCount||0,
    feature_temp:Number(g.featureTemp)||0,first_gen_feature_time:g.firstFeatureTime||0,
    lock_state:g.locked||0,exchange_id:g.exchangeId||0,last_op_time:g.lastOpTime||0,
    fail_count:g.failCount||0,reset_level:g.resetLevel||0};
  return columns.map(k=>Object.hasOwn(values,k)?values[k]:(strings.has(k)?'':0));
}
function materials(c) { return c.gearMaterials || {}; }
function amount(c,id) {
  const key = resFields[id];
  return key ? Number(c.res?.[key])||0 : Number(materials(c)[id])||0;
}
function canPay(c,cost) {
  const total = new Map();
  for(const [id,n] of cost) if(n>0) total.set(id,(total.get(id)||0)+n);
  return [...total].every(([id,n])=>(resFields[id]||materialFields[id]) && amount(c,id)>=n);
}
function changeAmount(c,id,n) {
  if(resFields[id]) {c.res ||= {}; c.res[resFields[id]]=amount(c,id)+n;}
  else if(materialFields[id]) {c.gearMaterials ||= {}; c.gearMaterials[id]=amount(c,id)+n;}
}
function pay(c,cost) {for(const [id,n] of cost)if(n>0)changeAmount(c,id,-n);}
function materialRow(c, table, columns) {
  const values={userid:c.userid};
  for(const [id,k] of Object.entries(materialFields)) values[k]=amount(c,Number(id));
  return values;
}
function nextId(c) {
  const n=Math.max(Number(c.nextGearId)||1,...list(c).map(g=>Number(g.id)+1));
  c.nextGearId=n+1;return n;
}
function unlocked(c,g) {return g && !g.state && !g.heroUid && !g.locked;}
function equipped(c,h) {return list(c).find(g=>Number(g.heroUid)===Number(h?.id) && !g.state);}
function reportInfo(c,h) {const g=equipped(c,h);return g?[Number(g.gearId),Number(g.level)||0,Number(g.featureId)||0]:[0,0,0];}
function skills(c,h) {
  const g=equipped(c,h);if(!g)return [];
  const out=pairs(g.skill).map(([id])=>id);
  const f=features.get(g.featureId);
  if(f)out.push(...pairs(f[2]).map(([id])=>id));
  return out.filter(Boolean);
}
// Feature rows share a skill ID and encode the rolled tier in column 3.
function featureRoll(id) {
  const f=features.get(Number(id));
  if(!f)return null;
  const group=cfg.feature.filter(x=>x[1]===f[1] && x[8]===f[8]);
  const base=group.find(x=>String(x[6]).includes('#'));
  const range=String(base?.[6]||'').match(/#(\d+(?:\.\d+)?)(%?)\s*[~～-]\s*(\d+(?:\.\d+)?)(%?)#/);
  if(!range)return null;
  const max=Math.max(...group.map(x=>Number(x[3])||1));
  const fraction=max>1?Math.max(0,Math.min(1,(Number(f[3])-1)/(max-1))):0;
  return {value:Number(range[1])+(Number(range[3])-Number(range[1]))*fraction,percent:!!(range[2]||range[4])};
}
function create(c,id,t) {
  const k=gearCfg.get(Number(id));
  if(!k || k[8]!==1 || k[7] || k[2]===0 || !k[3])return {error:'该宝物无法打造'};
  const group=cfg.create_group.find(r=>r[0]===(Number(c.gearCreateGroup)||1));
  if(!group || !String(group[1]).split(',').map(Number).includes(Number(k[3])))return {error:'该宝物不在当前打造列表'};
  if(list(c).some(g=>g.state===1))return {error:'已有宝物正在打造或待领取'};
  const cost=pairs(k[13]);
  if(!canPay(c,cost))return {error:'材料不足'};
  pay(c,cost);
  const g={id:nextId(c),userid:c.userid,gearId:k[0],skill:k[9],phase:k[8],level:0,
    state:Number(k[11])>0?1:0,finishTime:Number(k[11])>0?t+Number(k[11]):0,lastOpTime:t};
  (c.gears ||= []).push(g);return {gear:g};
}
function perform(c,cmd,p,t=now(),random=Math.random) {
  if(!c)return {error:'未登录'};
  p=Array.isArray(p)?p:[];
  if(cmd===6045) {
    const last=Number(c.lastGearCreateTime)||0;
    const day=x=>Math.floor((x+28800)/86400);
    const paid=Number(p[0])===0;
    if(!paid && last && day(last)===day(t))return {error:'免费刷新尚未恢复'};
    if(paid && !canPay(c,[[98,50]]))return {error:'虎符不足'};
    if(paid)pay(c,[[98,50]]);
    const current=Number(c.gearCreateGroup)||1;
    const ids=cfg.create_group.map(r=>r[0]).filter(id=>id!==current);
    c.gearCreateGroup=ids[Math.floor(random()*ids.length)]||current;
    if(!paid)c.lastGearCreateTime=t;
    return {group:true,currency:paid};
  }
  if(cmd===1220)return create(c,p[0],t);
  if(cmd===1226 || cmd===1227) {
    const h=(c.heroes||[]).find(h=>Number(h.id)===Number(p[0]));
    const g=find(c,p[1]);
    if(!h||!g||g.state)return {error:'武将或宝物不存在'};
    if(cmd===1227) {
      if(Number(g.heroUid)!==Number(h.id))return {error:'宝物未由该武将装备'};
      g.heroUid=0;return {gear:g,heroes:[h]};
    }
    const k=gearCfg.get(Number(g.gearId));
    for(const cond of String(k?.[14]||'').split(';').filter(Boolean)) {
      const [type,op,value]=cond.split(',').map(Number);
      if(type===1 && op===7 && Number(h.level)<value)return {error:'武将等级不足'};
      if(type!==1 || op!==7)return {error:'武将不满足装备条件'};
    }
    if(g.heroUid && Number(g.heroUid)!==Number(h.id))return {error:'宝物已装备'};
    const old=equipped(c,h);if(old && old!==g)old.heroUid=0;
    g.heroUid=h.id;return {gear:g,heroes:[h],extra:old&&old!==g?[old]:[]};
  }
  if(cmd===1233) {
    const g=find(c,p[0]);if(!g)return {error:'宝物不存在'};
    g.locked=Number(p[1])?1:0;return {gear:g};
  }
  if(cmd===1234) {
    const x=cfg.exchange.find(r=>r[0]===Number(p[0]));
    if(!x)return {error:'兑换配置不存在'};
    const used=Number(c.gearExchanges?.[x[0]])||0;
    if(x[3]>0 && used>=x[3])return {error:'兑换次数已达上限'};
    const cost=pairs(x[2]);if(!canPay(c,cost))return {error:'资源不足'};
    const k=gearCfg.get(x[1]);if(!k)return {error:'宝物配置不存在'};
    pay(c,cost);(c.gearExchanges ||= {})[x[0]]=used+1;
    const g={id:nextId(c),userid:c.userid,gearId:k[0],skill:k[9],phase:k[8],level:0,state:0,exchangeId:x[0],lastOpTime:t};
    (c.gears ||= []).push(g);return {gear:g};
  }
  const g=find(c,p[0]);if(!g)return {error:'宝物不存在'};
  const k=gearCfg.get(Number(g.gearId));if(!k)return {error:'宝物配置不存在'};
  if(cmd===1221) {
    if(g.state!==1)return {error:'宝物不在打造中'};
    const early=t<g.finishTime;
    if(early && Number(p[1])!==1)return {error:'打造尚未完成'};
    if(early && !canPay(c,[[98,100]]))return {error:'虎符不足'};
    if(early)pay(c,[[98,100]]);
    g.state=0;g.finishTime=0;return {gear:g,currency:early};
  }
  if(cmd===1225) {
    if(!unlocked(c,g))return {error:'请先卸下并解锁宝物'};
    const tear=cfg.tear.find(r=>r[1]===g.phase && r[2]===g.level && r[3]===(g.featureId?1:0));
    if(!tear)return {error:'拆解配置不存在'};
    const rewards=[];
    for(const [id,min,max] of pairs3(tear[4])) {
      if(materialFields[id]||resFields[id])rewards.push([id, min+Math.floor(random()*(Math.max(min,max)-min+1))]);
    }
    for(const [id,n] of rewards)changeAmount(c,id,n);
    c.gears=c.gears.filter(x=>x!==g);return {removed:g.id};
  }
  if(g.state)return {error:'请先领取宝物'};
  if(cmd===1222) {
    const next=cfg.enchant.find(r=>r[1]===g.gearId && r[4]===g.level && r[5]===g.phase);
    if(!next || !cfg.enchant.some(r=>r[1]===g.gearId && r[4]===g.level+1))return {error:'已达到强化上限'};
    const chosen=Number(p[1])||0;
    const material=pairs(next[11]).find(x=>x[0]===chosen);
    if(!material)return {error:'强化材料无效'};
    const cost=[material];
    if(!canPay(c,cost))return {error:'强化材料不足'};
    pay(c,cost);
    const success=random()*100<Math.min(100,Number(next[8])+(Number(g.failCount)||0)*Number(next[9]));
    if(success){g.level++;g.failCount=0;const reached=cfg.enchant.find(r=>r[1]===g.gearId && r[4]===g.level); if(reached?.[6]) {const existing=new Map(pairs(g.skill));for(const [id,n] of pairs(reached[6]))existing.set(id,n);g.skill=[...existing].map(x=>x.join(',')+';').join('');}}else g.failCount=(g.failCount||0)+1;
    g.lastOpTime=t;return {gear:g};
  }
  if(cmd===1223) {
    const cap=Math.max(-1,...cfg.enchant.filter(r=>r[1]===g.gearId).map(r=>r[4]));
    const next=gearCfg.get(Number(k[5]) || Number(cfg.enchant.find(r=>r[1]===g.gearId)?.[2]));if(!next || g.level<cap || cap<1)return {error:'未达到进阶条件'};
    const r=cfg.enchant.find(r=>r[1]===next[0] && r[4]===0);
    const cost=pairs(r?.[10]);if(!canPay(c,cost))return {error:'材料不足'};
    pay(c,cost);g.gearId=next[0];g.phase=next[8];g.level=0;g.skill=next[9];g.lastOpTime=t;
    return {gear:g};
  }
  if(cmd===1229) {
    if(p[1]!=null && Number(p[1])!==(Number(g.genCount)||0))return {error:'特性生成次数已变化，请刷新'};
    if(list(c).some(x=>x!==g && x.featureTemp))return {error:'请先确认现有特性'};
    if(g.firstFeatureTime && t-g.firstFeatureTime>=86400)return {error:'特性生成时间已结束'};
    if((g.genCount||0)>=7)return {error:'特性生成次数已达上限'};
    const cost=[[78,(g.genCount||0)+1]];if(!canPay(c,cost))return {error:'天工锤不足'};
    const oldSkill=features.get(Number(g.featureId))?.[8];
    const pool=cfg.feature.filter(r=>r[1]===k[2] && r[3]===1 && r[7] && r[8]!==oldSkill);
    if(!pool.length)return {error:'没有可用特性'};
    pay(c,cost);
    const root=pool[Math.min(pool.length-1,Math.floor(random()*pool.length))];
    const tiers=cfg.feature.filter(r=>r[1]===root[1] && r[8]===root[8]);
    const picked=tiers[Math.min(tiers.length-1,Math.floor(random()*tiers.length))] || root;
    g.featureTemp=picked[0];g.genCount=(g.genCount||0)+1;
    if(!g.firstFeatureTime)g.firstFeatureTime=t;
    return {gear:g,genCount:g.genCount};
  }
  if(cmd===1230) {
    if(!features.has(Number(g.featureTemp)))return {error:'没有待确认的特性'};
    g.featureId=Number(g.featureTemp);g.featureTemp=0;g.lastOpTime=t;return {gear:g};
  }
  if(cmd===4325) {
    if(g.featureTemp)return {error:'请先确认宝物特性'};
    if(g.resetLevel || g.level<6)return {error:'宝物强化等级不满足重置条件'};
    if(!canPay(c,[[98,100]]))return {error:'虎符不足'};
    pay(c,[[98,100]]);
    g.resetLevel=g.level;g.level=5;g.failCount=0;g.skill=k[9];
    const restored=new Map(pairs(g.skill));
    for(const r of cfg.enchant.filter(x=>x[1]===g.gearId && x[4]>0 && x[4]<=5 && x[5]===g.phase).sort((a,b)=>a[4]-b[4])) {
      for(const [id,n] of pairs(r[6]))restored.set(id,n);
    }
    g.skill=[...restored].map(x=>x.join(',')+';').join('');g.lastOpTime=t;
    return {gear:g,currency:true};
  }
  if(cmd===1235) {
    if(g.locked)return {error:'请先解锁宝物'};
    g.featureId=0;g.featureTemp=0;g.genCount=0;g.firstFeatureTime=0;return {gear:g};
  }
  return {error:'不支持的宝物操作'};
}
function pairs3(s) {return String(s||'').split(';').filter(Boolean).map(x=>x.split(',').map(Number))
  .filter(x=>x.length>=3 && x.every(Number.isSafeInteger) && x[1]>=0 && x[2]>=x[1]);}
module.exports={perform,row,list,find,skills,featureRoll,nextRefreshTime,reportInfo,equipped,amount,changeAmount,materialFields,materialRow,gearCfg,features};
