'use strict';
function feature(h,id){
  const direct = [h.features,h.featureIds,h.activeFeatures].flatMap(v => Array.isArray(v) ? v : []);
  const cards = String(h.heroFeatures || '').split(';').map(row => row.split(',').map(Number))
    .filter(row => row[1] === 2).map(row => row[0]);
  return [...direct, ...cards].some(x => Number(x && typeof x === 'object' ? x.id : x) === Number(id));
}
function teamOf(h,sides){return sides&&sides[h.side]&&Array.isArray(sides[h.side].heroes)?sides[h.side].heroes:[];}
function castAllows(h,skill,cast,sides){
  if(!cast)return {known:true,enabled:true};
  // 1|8位特性id = 拥有该特性，2|8位特性id = 未拥有该特性
  if(cast>=100000000&&cast<300000000){
    const neg=String(cast)[0]==='2',fid=Number(String(cast).slice(1));
    const has=feature(h,fid);
    return {known:true,enabled:neg?!has:has};
  }
  // 1xx=回合<xx，2xx=回合==xx，3xx=回合>xx（104=前3回合，203=第3回合，303=第4回合起）
  if(cast>=100&&cast<400){
    const op=Math.floor(cast/100),n=cast%100,cur=Math.max(1,Number(sides&&sides.round)||1);
    const ok=op===1?cur<n:op===2?cur===n:op===3?cur>n:false;
    return {known:true,enabled:ok};
  }
  return {known:false,enabled:false};
}
function preAllows(h,skill,d,pre,sides){
  if(Number(skill.id)>=296000&&Number(skill.id)<297000){
    const ctx=sides?.battleContext;
    if(pre===7||pre===8||pre===17){
      if(!ctx||typeof ctx.building!=='boolean')return {known:false,enabled:false};
      return {known:true,enabled:pre===7?ctx.building:pre===8?!ctx.building:ctx.terrain==='水域'};
    }
    if(pre===22||pre===33)return {known:true,enabled:true};
  }
  if(pre===80||pre===-80||pre===70||pre===-70||pre===3100||pre===130||pre===14||pre===15||pre===16||pre===-14||pre>=100000)return {known:true,enabled:true}; // 目标过滤，见 allowsTarget
  const team=teamOf(h,sides),n=team.length;
  switch(pre){
   case 3: return {known:true,enabled:n>=3&&new Set(team.map(x=>x.type)).size===n};
   case 10: return {known:true,enabled:n>=3&&team.every(x=>x.gender==='female')};
   case 11: return {known:true,enabled:n>=3&&new Set(team.map(x=>x.camp)).size>1};
   case 13: return {known:true,enabled:n>=3&&new Set(team.map(x=>x.camp)).size===n};
   case 19: return {known:true,enabled:n>=3&&new Set(team.map(x=>x.range)).size===n};
   case 4: {const ts=new Set(team.map(x=>x.type));return {known:true,enabled:ts.size>0&&[...ts].every(x=>x==='骑'||x==='步')&&ts.has('骑')&&ts.has('步')};}
   case 5: {const ts=new Set(team.map(x=>x.type));return {known:true,enabled:ts.size>0&&[...ts].every(x=>x==='弓'||x==='骑')&&ts.has('弓')&&ts.has('骑')};}
   case 6: {const ts=new Set(team.map(x=>x.type));return {known:true,enabled:ts.size>0&&[...ts].every(x=>x==='步'||x==='弓')&&ts.has('步')&&ts.has('弓')};}
   default: return {known:false,enabled:false};
  }
}
// 兵种特性中的这些条件在伤害发生时读取目标，不能在准备回合对自身判定。
const TROOP_DAMAGE_GATES=new Set([3010,3020,3030,9110,10000]);
function troopDamageGate(skill,condition){
  return Number(skill?.id)>=296000 && Number(skill?.id)<297000 && TROOP_DAMAGE_GATES.has(Number(condition));
}
function allows(h,skill,d,sides){
  if(!d.cast_condition&&!d.precondition&&!d.condition)return {known:true,enabled:true};
  const cast=Number(d.cast_condition)||0,pre=Number(d.precondition)||0,cond=Number(d.condition)||0;
  let known=true,enabled=true;
  if(cast){const r=castAllows(h,skill,cast,sides);if(!r.known)known=false;if(!r.enabled)enabled=false;}
  if(pre){
    if(skill.id===200986&&[3100,2099].includes(pre)){
      const target=h.lastTarget,morale=target?Number(sides[target.side].morale):100;
      const ok=!!target&&(pre===2099?morale>=100:morale<100);
      if(!ok)enabled=false;
    }else{
      const r=preAllows(h,skill,d,pre,sides);if(!r.known)known=false;if(!r.enabled)enabled=false;
    }
  }
  // 兵力阈值条件：1xxx=兵力低于xx%，2xxx=兵力高于xx%（逐目标判定，见 allowsTarget）
  if(cond&&!troopDamageGate(skill,cond)&&!(cond>=1000&&cond<3000)&&![17000,18505,20160,18306,100010000].includes(cond))known=false; // 其余事件触发 condition 尚未解码（5003/5005 等）
  return {known,enabled:known&&enabled};
}
// 目标级 precondition：80/-80=目标为友军/敌军，70/-70=目标士气低于/不低于自身，3100=目标士气<100，130=目标初始统率<3
function allowsTarget(src,target,skill,d,sides){
  const pre=Number(d.precondition)||0,cond=Number(d.condition)||0;
  if(Number(skill.id)>=296000&&Number(skill.id)<297000&&[7,8,17,22,33].includes(pre))return true;
  // 兵力阈值 condition：1xxx=当前兵力/初始兵力 < xx%，2xxx= > xx%
  if(cond>=1000&&cond<3000){
    const pct=cond%1000,max=Number(target.battleMax)||Number(target.troops)||1,cur=Number(target.troops)||0;
    // 亡命一搏仅在低于 25% 时切换高伤害，恰好 25% 使用普通分支。
    const ok=cond<2000?cur*100<max*pct:
      (Number(skill.id)===200996&&cond===2025?cur*100>=max*pct:cur*100>max*pct);
    if(!ok)return false;
  }else if(cond===17000){
    if(Number(target.camp)===Number(src.camp))return false; // 对非自身阵营目标
  }else if(cond===18505){
    const at=Math.max(1,Number(sides&&sides.round)||1);
    if(!target.conditions.some(c=>c.kind==='taunt'&&c.from<=at&&c.until>=at))return false; // 目标处于挑衅
  }else if(cond===20160){
    const morale=sides[target.side]?.morale;
    if((morale==null?100:Number(morale))>=160)return false; // 士气<160
  }else if(cond===18306){
    const at=Math.max(1,Number(sides&&sides.round)||1);
    if(!target.conditions.some(c=>c.eid===306&&c.from<=at&&c.until>=at))return false; // 目标处于妖术
  }
  if(!pre)return true;
  if(pre===80)return target.side===src.side;
  if(pre===-80)return target.side!==src.side;
  const sm=sides[src.side]?Number(sides[src.side].morale):100;
  const tm=sides[target.side]?Number(sides[target.side].morale):100;
  if(pre===70)return tm<sm;
  if(pre===-70)return tm>=sm;
  if(pre===3100)return tm<100;
  if(pre===130)return Number(target.cost)<30;
  if(pre===14)return target.pos==='base';
  if(pre===15)return target.pos==='middle';
  if(pre===16)return target.pos==='front';
  if(pre===-14)return target.pos!=='base';
  if(pre>=100000)return Number(target.heroId)===pre-100000;
  return true;
}
function choose(h,skill,details,sides){
  let selected=details.filter(d=>allows(h,skill,d,sides).enabled);
  if(skill.id===200986){const alternatives=selected.filter(d=>d.select_flag===1);if(alternatives.length){const picked=alternatives[Math.floor(Math.random()*alternatives.length)];selected=selected.filter(d=>d.select_flag!==1||d===picked);}}
  // select_flag>0 是「随机分支」：同一 select_flag 内按 bind_flag 分捆（bind_flag 相同的 detail 是一捆，如大赏三军 531+533；
  // bind_flag=0 时每条 detail 各是一捆，如疾击其后 5 档伤害率选 1），每组随机只取 1 捆。未修复前 bind_flag=0 的组会全部同时触发（疾击其后 一次 10 段）。
  const flags=[...new Set(selected.filter(d=>d.select_flag>0).map(d=>d.select_flag))];
  if(flags.length){
    const keep=selected.filter(d=>!(d.select_flag>0));
    for(const f of flags){
      const grp=selected.filter(d=>d.select_flag===f);
      const bundles=new Map();
      for(const d of grp){const key=d.bind_flag||('d'+d.detail_id);if(!bundles.has(key))bundles.set(key,[]);bundles.get(key).push(d);}
      const keys=[...bundles.keys()];keep.push(...bundles.get(keys[Math.floor(Math.random()*keys.length)]));
    }
    selected=keep;
  }
  return selected;
}
module.exports={feature,allows,allowsTarget,choose,troopDamageGate};
