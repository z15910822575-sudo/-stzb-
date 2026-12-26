'use strict';
// Native report actions, encoded as the two-character base36 prefix.
const action=(id,...p)=>id.toString(36).padStart(2,'0')+p.join(',');
const RULES=require('../data/battle_skill_rules.json');
const moraleRules=require('./morale');
const {reportValue}=require('./battle-percent');
const {damageReport}=require('./battle-damage-report');
const VALID_EIDS=new Set([0,77,79,80,81,82,83,88,98,99,101,102,103,104,105,106,107,111,112,113,114,115,116,117,118,120,121,122,123,125,126,127,128,129,130,131,132,133,134,141,149,150,151,152,153,161,171,181,190,193,194,199,200,201,202,203,204,205,206,207,210,220,225,231,235,241,251,252,261,262,271,281,301,302,303,304,305,306,307,311,312,313,321,322,323,324,325,331,332,333,334,335,341,342,343,344,345,351,352,353,354,355,401,402,404,405,406,407,408,409,411,412,413,414,421,422,423,424,501,502,503,504,505,506,511,512,513,514,515,521,522,523,524,525,526,527,528,531,532,533,534,541,542,543,544,545,546,551,552,553,561,571,581,582,583,591,592,593,594,601,602,603,604,605,607,621,622,623,631,701,702,703,711,712,713,714,715,743,744,752,761,771,781,782,791,792,793,794,801,802,803,811,812,813,814,815,843,844,852,861,871,901,902,903,952]);
const E_IGNORE=new Set([112,122,123,125,126,151]);
const CONTROL_CODE={501:65,701:65,502:66,702:66,503:67,703:67,505:69,552:87,752:87};
const canShow=skill=>!!(skill&&!(skill>=296000&&skill<300000));
function segments(b,meta){
 const slots=new Map(),hp=new Map(),abilities=new Map(),pos=['base','middle','front'];
 for(const [i,h] of (b.heroSnapshot||[]).entries())if(h&&(h.hp==null||h.hp>0)){const slot=pos.indexOf(h.pos||pos[i])+1;slots.set(Number(h.id),slot);hp.set(slot,Number(h.hp)||0);for(const sk of h.skills||b.detail?.my?.heroes?.find(x=>Number(x.id)===Number(h.id))?.skills||[])abilities.set(Number(sk.id),sk.type);}
 const rawDef=b.defenderSnapshot||[];const defRows=Array.isArray(rawDef)&&Array.isArray(rawDef[0])?rawDef[0]:(Array.isArray(rawDef)?rawDef:[]);
 for(const h of defRows)if(h&&Number(h.hp)>0){const slot=6-pos.indexOf(h.pos);slots.set(Number(h.id),slot);hp.set(slot,Number(h.hp)||0);}
 const out=[],hits=new Map();
 function emit(e){const src=slots.get(Number(e.source)),target=slots.get(Number(e.target)),skill=Number(e.skillId)||0;if(!src)return;
  // 兵种特性（296xxx/29xxxx，如疾行、冲阵）不是武将战法，官方战报不会把它写成「发动【疾行】」，
  // 这些行会让准备回合和正文多出客户端没有文案的战法名。只拦战法行为，属性/状态行照常输出。
  if(skill>=296000&&skill<300000&&['cast','fail','prepare'].includes(e.kind))return;
  const buffEids=[321,322,323,324,325,331,332,333,334,335,341,342,343,344,345,351,352,353,354,355,511,514,515,714,521,522,523,524,525,526,527,528,531,532,533,534,542,545,551,571,581,591,592,594];
  // 官方战报里 ja(694) 只用于增减伤类效果；其它状态走 0s，避免客户端按错误的效果表文案解析。
  const jaEids=new Set([331,332,333,334,335,521,522,523,524,531,532,533,534]);
  if(e.kind==='cast'&&skill){
    // gf 显示发动率，gh 表示未发动，成功时使用 0m。
    if(e.rate!=null&&['active','pursuit'].includes(abilities.get(skill)||RULES[String(skill)]?.type))
      out.push(`gf${src},${skill},${Math.round(Number(e.rate)*10)/10}`);
    out.push(action((abilities.get(skill)||RULES[String(skill)]?.type)==='passive'?21:22,src,skill));
  }
  else if(e.kind==='fail'&&skill){
    if(e.rate!=null)out.push(`gf${src},${skill},${Math.round(Number(e.rate)*10)/10}`);
    out.push(action((abilities.get(skill)||RULES[String(skill)]?.type)==='pursuit'?594:593,src,skill));
  }
  else if(e.kind==='prepare'&&skill){
    if(e.rate!=null)out.push(`gf${src},${skill},${Math.round(Number(e.rate)*10)/10}`);
    out.push(action(25,src,skill));
  }
  else if(e.kind==='outOfRange')out.push(action(125,src));
  else if(e.kind==='cannotAct')out.push(action(104,src));
  else if(e.kind==='attribute'&&target&&((e.eid>=101&&e.eid<=106)||(e.eid>=201&&e.eid<=206))){
   const slot=e.eid%100,attrName={101:'atk',102:'def',103:'int',104:'spd',105:'siege',201:'atk',202:'def',203:'int',204:'spd',205:'siege'}[e.eid]||'atk';
   const attrIdx={atk:1,def:2,int:3,spd:4,siege:5}[attrName]||1;
   const round2=n=>Math.round(n*100)/100;
   const pct=round2(Math.abs(Number(e.amount)||0)),fin=round2(Number(e.after!=null?e.after:e.value)||0);
   const delta=round2(Math.abs((Number(e.after!=null?e.after:e.value)||0)-(Number(e.before!=null?e.before:e.value)||0)));
   // 官方战报详情：百分比类属性加成用 45-50（提高）/52-57（降低）行，格式【X】的效果使【Y】的攻击属性提高了6%(12.2)(235.4)
   if(e.unit==='percent'&&pct>0){
    const row=e.amount>=0?45+(attrIdx-1):52+(attrIdx-1);
    out.push(action(row,src,skill,target,pct,delta,fin));
   }else{
    // 固定属性变更按属性选择动作编号。参数依次为施法者、战法、实际目标、变化值和结果。
    // 0v 是攻击，0w 防御，0x 谋略，0y 速度，0z 攻城。
    const down=Number(e.amount)<0||e.eid>=201;
    out.push(action((down?37:30)+slot,src,skill,target,Math.round(Math.abs(Number(e.amount)||0)*100)/100,fin));
   }
  }
  else if(e.kind==='buff'&&target){
    const eid=Number(e.eid);
    if(skill&&jaEids.has(eid)){
      // ja(694) 只发官方支持的增减伤效果 ID，保留 521/523 等完整编号。
      out.push(action(694,src,skill,target,eid,Math.round(reportValue(e,RULES)*10000)/100));
    }else if(canShow(skill)&&(eid===511||eid===711)){
      // 洞察用带战法名的官方文案：H【S】使H进入洞察状态
      out.push(action(70,src,skill,target));
    }else if(canShow(skill)&&VALID_EIDS.has(eid)&&!E_IGNORE.has(eid)){
      // j2(686)：H【S】使H获得了E效果（带来源与战法名，不用 ja 防止非增减伤效果被按百分比解析）
      out.push(action(686,src,skill,target,eid));
    }else if(buffEids.includes(eid)){
      out.push(`0s${target},${eid}`);
    }
  }
  // 控制/怯战/犹豫/混乱/暴走：优先官方带【S】的专用文案，其余有效效果用 j2(686)，兵种/无效战法回退 0s。
  else if(e.kind==='control'&&target){
    const eid=Number(e.eid)||0,code=CONTROL_CODE[eid];
    if(canShow(skill)&&code)out.push(action(code,src,skill,target));
    else if(canShow(skill)&&VALID_EIDS.has(eid)&&!E_IGNORE.has(eid))out.push(action(686,src,skill,target,eid));
    else if(skill)out.push(`0s${target},${eid}`);
  }
  else if(e.kind==='effectMiss'&&target&&canShow(skill))out.push(action(295,src,skill,target));
  else if(e.kind==='cannotCast')out.push(action(105,src));
  else if(e.kind==='noAttack')out.push(action(116,src));
  else if(e.kind==='immune'){
   const from=e.caster!=null?(slots.get(Number(e.caster))||0):src,tgt=target||src;
   if(canShow(skill)&&from&&tgt)out.push(action(295,from,skill,tgt));
  }
  else if((e.kind==='dispel'||e.kind==='cleanse')&&target&&canShow(skill)&&Array.isArray(e.eids)){
   for(const eid of e.eids.slice(0,2))if(VALID_EIDS.has(Number(eid))&&!E_IGNORE.has(Number(eid)))out.push(action(71,src,skill,target,Number(eid)));
  }
  else if(e.kind==='evade'&&src){
   if(e.normal&&target){
    // 规避(714，九锡黄龙/母仪浮梦等)：官方正文对被规避的普攻仍写伤害块。
    // evade 事件里 source=被规避方(受击者)、target=攻击方（见 combat-runtime hit()）。
    out.push(action(119,target,src),action(219,src,target),'5x','8p',action(73,target,0,target),'8q','5y','61',action(121,src,0,hp.get(src)||0));
   }else if(!e.normal){
    out.push(action(110,src));
    const atkSkill=Number(e.atkSkillId)||skill;
    if(canShow(atkSkill)&&target)out.push(action(295,target,atkSkill,src));
   }
  }
  else if(Number(e.damage)>=0&&target&&['physical','strategy'].includes(e.kind)){
   // 630 缓存来源明细，624/625 的数字链接打开该次伤害详情。
   const calc=e.calc;
   if(calc){
    const {net,packed}=damageReport(calc,slots);
    if(packed)out.push(action(630,packed));
    if(net||packed)out.push(action(net>=0?624:625,src,Math.abs(net)));
   }
   const after=Math.max(0,(hp.get(target)||0)-Number(e.damage));hp.set(target,after);
   // 官方正文里每一次伤害都是一块 3b<来源>,<目标> + 5x … 5y + 61：
   // 普攻把损失兵力写在块内（3d<目标>,<损失>,<剩余>），战法伤害块内留空、数值由后面的 1n/1o 行给出。
   out.push(action(119,src,target),'5x');
   if(!skill){hits.set(src,(hits.get(src)||0)+1);out.push(action(121,target,e.damage,after));}
   out.push('5y','61');
   if(skill)out.push(action(e.kind==='strategy'?60:59,src,skill,target,e.damage,after));
  }else if(e.kind==='morale'&&target&&Number(e.delta)){
    out.push(action(e.delta>0?150:151,src,target,Math.abs(Number(e.delta)),Number(e.morale)||0));
  }else if(e.kind==='heal'&&target){const after=(hp.get(target)||0)+(Number(e.amount)||0);hp.set(target,after);out.push(skill?action(64,src,skill,target,e.amount,after):action(202,target,e.amount,after));}
 }
 // 原服准备回合模块：02（准备回合）+5z/i1/i2/hj 头，然后按武将分块 05N#hwN ... #hxN，
 // 最后 i3 收尾。之前直接把准备事件裸铺在头部，客户端找不到「准备回合」页签。
 const pre=[...(b.preBattle?.a||[]),...(b.preBattle?.b||[])].filter(e=>!e.wave||Number(e.wave)===1);
 const passive=e=>(abilities.get(Number(e.skillId))||RULES[String(e.skillId)]?.type)==='passive';
 // 44/45 为双方初始士气。旧战报没有快照时不补造数值。
 for(const [side,id] of [['a',148],['b',149]]){
  const m=b.preBattleInfo?.[side]?.morale;
  if(m!=null&&Number.isFinite(Number(m)))out.push(action(id,Number(m),moraleRules.reportModifier(m)));
 }
 out.push('02','5z','i1','i2','hj');
 for(const [side,slot] of [['a',0],['b',7]])for(const id of b.preBattleInfo?.[side]?.sources||[])
  if(Number(id)>0)out.push(`0k${slot},${Number(id)}`,'66','67','61');
 // 官方在双方 0k 增益段之后、武将被动段之前固定写 hk/hs 两个分隔标记；
 // 缺了它们客户端不会把后面的 0l 被动、051 起的分块归到「准备回合」页签里。
 out.push('hk','hs');
 out.push('hn','hm','hr','hl','hp','hp');
 // 0l 表示被动实际生效。只写本场触发的被动，主动和追击留到行动阶段。
 // 引擎准备阶段对同一个被动战法会重复记 cast，官方战报每个被动只写一次 0l，这里按 (武将,战法) 去重。
 {
  const seenP=new Set();
  for(let slot=1;slot<=6;slot++)for(const e of pre){
   if(slots.get(Number(e.source))!==slot||!passive(e)||e.kind!=='cast')continue;
   const k=`${e.source}:${e.skillId}`;if(seenP.has(k))continue;seenP.add(k);emit(e);
  }
 }
 {
  // 官方准备回合固定按 1,2,3,6,5,4 输出 6 个武将块，即使没有事件也保留 05N#hwN#hxN 空块；
  // 之前只在有事件时才写块，块数不足会让客户端整段准备回合渲染不出来。
  for(const slot of [1,2,3,6,5,4]){
   const before=out.length;
   for(const e of pre)if(slots.get(Number(e.source))===slot&&!passive(e))emit(e);
   if(out.length>before){out.splice(before,0,action(5,slot),`hw${slot}`);out.push(`hx${slot}`);}
   else out.push(action(5,slot),`hw${slot}`,`hx${slot}`);
  }
 }
 out.push('i3');
 // 原服战报：准备回合结束后依次是 60（准备结束）、04（战斗开始）、08（回合区开始），
 // 每个正式回合是 09<r> + hy，上一回合末尾补 hz。缺了这几段，客户端会把
 // 多个回合连续铺在同一页，左侧回合页签也对不上。
 out.push('60','04',action(8));
 const rounds=(b.rounds||[]).filter(r=>Number(r.wave||1)===1);
 rounds.forEach((round,i)=>{
  out.push(action(9,round.r),'hy');hits.clear();
  if(meta&&Array.isArray(meta.roundFrames)){
   const frames=[];
   for(let slot=1;slot<=6;slot++){const v=hp.get(slot)||0;if(v>0)frames.push([slot,v]);}
   meta.roundFrames.push({r:Number(round.r)||i+1,frames});
  }
  const events=Array.isArray(round.events)?round.events:[...(round.hitsA||[]),...(round.hitsB||[])].map(e=>({source:e.attacker,target:e.target,kind:e.kind||'physical',damage:e.dmg,skillId:e.skillId}));
  // 原服正式回合按出手武将分块：hu<slot>,<行动前兵力>#0a<slot> ... #0b<slot>#hv<slot>。
  // 只有 3b/59 行时客户端不知道这些伤害是谁打的，所以「按人出手详情」是空的。
  let actor=0;
  const closeActor=()=>{if(actor){out.push(`0b${actor}`,`hv${actor}`);actor=0;}};
  for(const e of events){
   const src=slots.get(Number(e.actionActor??e.source))||0;
   if(src&&src!==actor){closeActor();out.push(`hu${src},${hp.get(src)||0}`,`0a${src}`);actor=src;}
   emit(e);
  }
  closeActor();
  out.push('hz');
 });
 return out;
}
module.exports={segments};
