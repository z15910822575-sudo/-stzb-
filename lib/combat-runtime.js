'use strict';
const RULES=require('../data/battle_skill_rules.json');
const PERIODIC=require('../data/skill_periodic.json');
const { PREPARATION_TYPES, moraleDamageFactor }=require('./combat-rules');
const moraleRules=require('./morale');
const casualties=require('./battle-casualties');
const {fixedHundredths}=require('./battle-percent');
const {targetScope,inScope}=require('./battle-targets');
const ATTR={101:'atk',102:'def',103:'int',104:'spd',105:'siege',201:'atk',202:'def',203:'int',204:'spd',205:'siege'};
// 官方 attri_type：1=攻击 2=防御 3=谋略 4=速度，0/99=默认谋略
const ATTR_SRC={1:'atk',2:'def',3:'int',4:'spd'};
const CONTROL={501:'full',701:'full',901:'full',903:'berserk',503:'berserk',703:'berserk',505:'taunt',502:'noActive',902:'noActive',702:'noActive',552:'noAttack',952:'noAttack',752:'noAttack'};
const DOT=new Set([303,304,305,306]);
const EFFECT_MISS_SKIP=new Set([112,121,122,123,125,126,151,152,153]);
// detail_id → 明细索引（151 触发效果 / 152 移除效果 用 effect_param 指向它）
const DETAIL_INDEX={};
for(const sid of Object.keys(RULES))for(const d of RULES[sid].details||[])DETAIL_INDEX[String(d.detail_id)]={...d,skillId:Number(sid)};
// 「此效果每回合开始时额外叠加一次」的常驻数值型增益（calc_pos=31 的 151 自引用）。
const ROUND_STACK_EIDS=new Set([321,322,531,533,522,524]);
// 伤害增减按「来源战法类型」区分：普通攻击/主动/被动/指挥/追击
const OUT_AMP={normal:321,active:322,passive:323,command:324,formation:324,pursuit:325};
const OUT_RED={normal:331,active:332,passive:333,command:334,formation:334,pursuit:335};
const IN_AMP={normal:341,active:342,passive:343,command:344,formation:344,pursuit:345};
const IN_RED={normal:351,active:352,passive:353,command:354,formation:354,pursuit:355};
// 私服特殊自定义平衡：史·王异与典藏王异造成的最终伤害为原来的 150%。
// 成就展示卡 101500 不是战斗武将，不参与此调整。
const SPECIAL_DAMAGE_MULTIPLIERS=new Map([[100028,1.5],[130028,1.5]]);
const specialDamageMultiplier=src=>SPECIAL_DAMAGE_MULTIPLIERS.get(Number(src?.heroId))||1;
const nowAlive=h=>h.troops>0;
// ===== 官方口径伤害基础系数（依据网易大神「自由指挥官」《伤害影响因素篇一：总篇》2021-07）=====
// ① 单位伤害-兵力饱和曲线：1000兵≈60、2000≈110、3000≈135、3500≈150，7000+ 趋平（上界 375）
let LAST_CALC=null; // 最近一次伤害计算明细（供战报输出官方 624/625 增伤/减伤行）
const unitDamage=t=>{const x=Math.max(0,Number(t)||0);return 375*x/(x+5250);};
// ② 兵力基础伤害：10000兵 普通物理=211 / 普通策略=108；动摇/燃烧/恐慌/妖术 ×1/3；不吃增减伤
const troopBase=(troops,magic,dot)=>{const v=(magic?108:211)*(Math.max(0,Number(troops)||0)/10000);return dot?v/3:v;};
// ③ 目标谋略阶梯减伤表：达到 52、54、56… 每跨一档 −1%（官方阈值表；>260 段按 4.3% 步长近似续排）
const INT_STEPS=[52,54,56,58,59,61,63,65,68,70,72,74,77,79,82,84,87,90,93,96,99,102,106,109,113,117,121,125,129,134,139,144,149,154,160,166,172,179,186,193,201,210,218,228,238,249,260];
(function(){let v=260;while(v<800){v+=Math.max(10,Math.round(v*0.043));INT_STEPS.push(v);}})();
const intFactor=int=>{let n=0;for(const th of INT_STEPS){if(int>=th)n++;else break;}return Math.max(0.1,1-n/100);};
// ④ 物理主要伤害的攻防差曲线（−70≤攻防差≤130 增长快，两侧放缓，有上界；锚点按官方曲线图取值）
const DIFF_PTS=[[-600,0.14],[-450,0.17],[-350,0.22],[-250,0.29],[-200,0.35],[-150,0.45],[-100,0.60],[-70,0.74],[-50,0.82],[-30,0.90],[-15,0.95],[0,1.00],[15,1.06],[30,1.12],[50,1.20],[70,1.27],[100,1.37],[130,1.46],[150,1.51],[200,1.63],[250,1.75],[300,1.85],[350,1.94],[400,2.02],[450,2.09],[600,2.20]];
const diffFactor=d=>{const x=Math.max(DIFF_PTS[0][0],Math.min(DIFF_PTS[DIFF_PTS.length-1][0],d));for(let i=1;i<DIFF_PTS.length;i++){if(x<=DIFF_PTS[i][0]){const x0=DIFF_PTS[i-1][0],y0=DIFF_PTS[i-1][1],x1=DIFF_PTS[i][0],y1=DIFF_PTS[i][1];return y0+(y1-y0)*(x-x0)/(x1-x0);}}return DIFF_PTS[DIFF_PTS.length-1][1];};
function simulate(A,B,opts,api){
 const sides=[A,B],rounds=[],unsupported=new Set(), maxRounds=opts.maxRounds||8,K=Number(opts.damageK)||0.18/*旧线性系数，官方口径公式已不再使用，仅保留入参兼容*/;
 sides.round=0;
 sides.battleContext=opts.battleContext||null;
 let round=0,sequence=0;
 const pending=[],periodic=[];
 // 伏波扬砂累积全队普攻增伤；奉令护蜀分别保存下次普攻与受伤的次数。
 const yangsha=new Map(),fushu=new Map(),zhongmou=new Map();
 let lihunDepth=0; // 舍身卫主反击链深度：防止双方典韦互相触发无限递归
 // 胜敌益强(200261)：被动，每回合行动时恢复 times 次兵力；第2/4/6回合起恢复次数 2/3/4。
 // 旧实现把它的 402 休整当 buff 挂身上（回合末只回 1 次），4 个子技能再触发时又因同 detailId 被 put() 覆盖，
 // 结果整场只在第 1 回合回了一次血。
 const shengdi=new Map();
 // 乘间击隙与令无空悬的叠层随行动变化，不能作为常驻增伤处理。
 const chujian=new Map(),lingwu=new Map(),shengbing=new Map(),activeCasting=new Set();
 // 自擅江表(200283)：每次发动后此策略攻击的伤害率按 112 数值变化累加（受谋略与等级影响），持续至战斗结束。
 const zishan=new Map();
 // 谋议宏图(200985)：减伤每回合递减 1/8、士气每回合 +8（按等级缩放）。
 // 僭号天子(200262)：玉玺承担我军全体所受最终伤害的固定比例，承担额第2回合起每回合开始返还给袁术（可被再次承担）。
 const mouyi=new Map(),yuxiBySide=new Map(),aidCounts=new Map();
 // 百战无怯(200252)：位于中军/前锋时战斗开始叠 3 层「受到攻击与策略伤害降低」（每层 10%→20%），
 // 造成伤害后 +1 层（最多 3 层）；每回合开始、受到攻击或策略攻击伤害后失去 1 层并恢复兵力（恢复率 100%→200%）。
 const baizhan=new Map();
 // 势无虚动(200949)：每次试图发动追击战法叠一层（最多3层，每层追击伤害+40%），下次伤害无视规避、下次追击伤害后消耗。
 const shiwu=new Map();
 // 敛微穷极(200296)：策略增伤每回合结束降1/6，伤害率浮动区间逐回合收敛到第6回合终值。
 const lianwei=new Map();
 // 持节镇西(200989)：指挥，锁定友军2人（不含卫瓘自己）；其造成攻击/策略伤害前分别提升攻击/谋略，
 // 受到伤害前提升防御。每层数值在指挥阶段按卫瓘属性锁定，各最多4层，仅持续1回合（下回合清零重来）。
 const chijie=new Map();
 // 奇兵拒北(200930)/诱敌深入(201008)/潜谋远计(200991) 的自定义结算状态（原配置链依赖未解码条件，整段不生效）。
 const qibing=new Map(),youdi=new Map(),qianmou=new Map();
 // 其徐如林(200282)/审时定计(200257)/举贤决机(200269)/疲兵沮意(200264)/难知如阴(200828)/统军畏慎(200915) 自定义结算状态。
 const qixu=new Map(),shenshi=new Map(),juxian=new Map(),pibing=new Map(),nanzhi=new Map(),tongjun=new Map(),biri=new Map(),pibingBurn=new Map();
 let qixuDepth=0;
 // 及锋而试(200979)/奋疾先登(200961)/尽言直谏(200966)/天子诏令(200270)/七步释嫌(200950)/运筹决胜(200983) 自定义结算状态。
 const jifeng=new Map(),fuxian=new Map(),jinyan=new Map(),tianzi=new Map(),qibu=new Map(),yunchou=new Map();
 // 被动/指挥的 122 子技能不能在准备回合直接结算：
 //   火兽冲锋、三军齐出是「普攻后按概率触发」，不攻是「每回合开始造成一次策略伤害」。
 // 旧实现统一在准备回合 cast，导致火兽/不攻开局先打一段，三军的分兵也只挂到第 1 回合。
 const passiveProcs=new Map(),commandTicks=[];
 // 始计(200687/300113)：前4回合每回合携带者行动前给大营「下一次攻击或策略攻击伤害提高」、给敌方兵力最多单体「下一次攻击或策略攻击伤害降低」
 // （次数型 buff：不被消耗不消失、不叠加）；携带者受到攻击或策略攻击伤害后，于本回合内进入洞察。旧通用 122 子技能只挂 1 回合且开局直接送洞察。
 const shijiMap=new Map();
 function registerShiji(h,sk){
  const rd=RULES[String(sk.id)]||{};const amp=[],red=[],ins=[];
  for(const md of rd.details||[]){
   if(Number(md.effect_id)!==122)continue;
   const cr=RULES[String(md.constant_param)]||{};
   for(const cd of cr.details||[]){
    const e=Number(cd.effect_id);
    if(e===531||e===533)amp.push(cd);else if(e===532||e===534)red.push(cd);else if(e===511)ins.push(cd);
   }
  }
  shijiMap.set(h,{skill:sk,amp,red,ins});
 }
 function shijiPut(target,dd,h,sk,group,negative){
  const from=Math.max(1,round),until=group?maxRounds:from;
  const st={eid:Number(dd.effect_id),detailId:dd.detail_id,skillId:sk.id,reportId:sk.id,skillType:sk.type,source:h,from,until,
   value:group?skillCoef(dd,h,sk):1,negative,...(group?{shijiGroup:group}:{})};
  if(put(target,st))event(h,sk,'buff',{target:target.id,eid:st.eid,value:st.value,until:st.until});
 }
 function shijiBeforeAct(h){
  const s=shijiMap.get(h);if(!s||round<1||round>4||!nowAlive(h))return;
  const base=sides[h.side].heroes.find(x=>x.pos==='base'&&nowAlive(x));
  if(base&&!base.conditions.some(x=>x.skillId===s.skill.id&&x.eid===531&&liveState(x)))
   for(const dd of s.amp)shijiPut(base,dd,h,s.skill,'amp',false);
  const foes=living(1-h.side);if(!foes.length)return;
  const foe=[...foes].sort((a,b)=>(Number(b.troops)||0)-(Number(a.troops)||0))[0];
  if(foe&&!foe.conditions.some(x=>x.skillId===s.skill.id&&x.eid===532&&liveState(x)))
   for(const dd of s.red)shijiPut(foe,dd,h,s.skill,'red',true);
 }
 const troopReactive=new Map();
 const troopSkill=(h,id)=>h.abilities.find(s=>s.id===id);
 function childHasCombat(id,depth=0,seen=new Set()){
  if(depth>4||seen.has(Number(id)))return false;seen.add(Number(id));
  const rule=RULES[String(id)];if(!rule)return false;
  return (rule.details||[]).some(d=>{
   const eid=Number(d.effect_id);
   if([301,302,307,321,322,323,324,325,501,502,503,505,545,552,701,702,752,901,902,952].includes(eid))return true;
   return eid===122&&childHasCombat(Number(d.constant_param),depth+1,seen);
  });
 }
 function registerDeferredChild(h,sk,d){
  const childId=Number(d.constant_param);if(!childId||!childHasCombat(childId))return false;
  const level=Math.max(1,Math.min(10,sk.level||1));
  const child={...api.skillById(childId,level),level,reportId:sk.id};
  const rounds=Math.max(1,Number(d.available_round)||1);
  const prob=Math.max(0,Math.min(1,(Number(d.prob_init_param)||100)/100));
  if(sk.type==='command'){
   commandTicks.push({h,skill:sk,child,from:1,until:rounds,prob});
   return true;
  }
  if(sk.type==='passive'){
   const list=passiveProcs.get(h)||[];
   list.push({skill:sk,child,until:Math.max(1,round)+rounds-1,lastRound:0,prob});
   passiveProcs.set(h,list);
   return true;
  }
  return false;
 }
 function skillCoef(d,h,sk){
  const lv=Math.max(1,Math.min(10,sk.level||1)),initial=d.init_effect_ratio==null?100:Number(d.init_effect_ratio);
  return calcCoef(d,h,initial+(100-initial)*(lv-1)/9);
 }
 function notifyAction(h,kind){
  if(kind==='active')for(const [owner,st] of shengbing)if(owner!==h&&owner.side===h.side&&nowAlive(owner)){
   st.stacks=Math.min(3,st.stacks+1);
   event(owner,st.skill,'stack',{target:owner.id,eid:322,value:st.stacks});
  }
  for(const [owner,t] of yangsha)if(nowAlive(owner)&&owner.side===h.side&&kind==='normal'){
   const amp=states(h,321).filter(s=>s.source===owner&&s.skillId===200255).reduce((n,s)=>Math.max(n,s.value),0);
   t.progress+=amp;
   const gained=Math.floor((t.progress+1e-9)/0.4);
   if(gained){t.progress-=gained*0.4;t.layers=Math.min(20,t.layers+gained);
    event(owner,t.skill,'stack',{target:owner.id,eid:210,value:t.layers});}
  }
  for(const [owner,t] of fushu)if(nowAlive(owner)&&owner.side===h.side&&['normal','active','pursuit'].includes(kind)){
   const changed=t.out.length<5||t.in.length<5;
   t.out.push(skillCoef(t.attack,owner,t.skill));t.in.push(skillCoef(t.defense,owner,t.skill));
   if(t.out.length>5)t.out.shift();if(t.in.length>5)t.in.shift();
   if(changed)event(owner,t.skill,'cast');
   event(owner,t.skill,'stack',{target:owner.id,eid:321,value:t.out.length});
  }
 }
 const all=()=>sides.flatMap(s=>s.heroes);
 const living=i=>sides[i].heroes.filter(nowAlive);
 const baseAlive=i=>sides[i].heroes.some(h=>h.pos==='base'&&nowAlive(h));
 const totals=i=>sides[i].heroes.reduce((sum,h)=>sum+h.troops,0);
 const start=[totals(0),totals(1)];
 for(let i=0;i<2;i++)for(const h of sides[i].heroes){
  h.side=i;h.conditions=[];h.preparing={};h.lastTarget=null;h.troopNoCommand=false;casualties.resetCasualties(h);h.wounded=Number(h.wounded)||0;
  h.battleMax=Math.max(h.startTroops||0,h.troops+h.wounded);
  h.abilities=(h.skills||[h.skillObj]).filter(x=>x&&x.id).map(x=>({...x}));
  h.troopNoCommand=h.abilities.some(s=>s.id===296335);
 }
 // ===== 城建筑满级特效（lib/city-buildings.battleBonus → sideStats 挂在 side 上）=====
 // 尚武营(51) 满级：首次攻击无视兵种相克（每名武将首次普通攻击）
 // 铁壁营(52) 满级：我军随机单体免疫首次受到的伤害
 // 军机营(53) 满级：战斗开始首回合随机单体洞察（511 免疫控制，首回合有效）
 // 疾风营(54) 满级：战斗开始首回合我军全体速度 +10
 for(let i=0;i<2;i++){
  const be=sides[i]&&sides[i].buildingEffects;if(!be)continue;
  const livingHeroes=sides[i].heroes.filter(h=>(Number(h.troops)||0)>0);if(!livingHeroes.length)continue;
  if(be.ignoreCounterOnce)for(const h of livingHeroes)h.ignoreCounterOnce=true;
  if(be.immuneFirstHit){const pick=livingHeroes[Math.floor(Math.random()*livingHeroes.length)];if(pick)pick.shieldOnce=true;}
  if(be.insightFirstRound){
   const pick=livingHeroes[Math.floor(Math.random()*livingHeroes.length)];
   if(pick)pick.conditions.push({eid:511,skillId:0,source:pick,from:1,until:1,value:1});
  }
  if(be.spdFirstRound)for(const h of livingHeroes)h.conditions.push({eid:104,skillId:0,source:h,from:1,until:1,value:10,attr:'spd',flat:true});
 }
 let log=null,actionActor=null;const preEvents=[];
 const event=(h,sk,kind,extra={})=>{
  // 210xxx 是 200xxx 的子战法，客户端配置里没有 210xxx：战报必须归到父战法。
  // 神兵天降/白衣渡江/反计之策只有发动行、没有效果数值，就是子战法 id 直接进了 0m/59 行。
  const rid=sk&&Number(sk.reportId)||0;
  if(rid)sk={...sk,id:rid,name:(api.skillById(rid)||{}).name||sk.name};
  const e={source:h.id,skillId:sk&&sk.id||0,name:sk&&sk.name||'普通攻击',kind,...extra};if(!log)preEvents.push(e);if(log){if(actionActor!=null)e.actionActor=actionActor;log.events.push(e);if(sk&&sk.id)(h.side===0?log.skA:log.skB).push(sk.name);}return e;};
 const liveState=x=>{const at=Math.max(1,round);return x.from<=at&&x.until>=at;};
 const states=(h,eid)=>h.conditions.filter(x=>x.eid===eid&&liveState(x));
 const has=(h,kind)=>h.conditions.some(x=>x.kind===kind&&liveState(x));
 // 只在伤害结算中评估面向对手的兵种特性。
 let damageContext=null;
 const gateMatches=(st,owner)=>{
  if(!st.troopGate)return true;
  if(!damageContext)return false;
  const {src,target}=damageContext,other=owner===src?target:owner===target?src:null;
  if(!other)return false;
  const gate=st.troopGate;
  if(gate===3010||gate===3020||gate===3030)return other.type===({3010:'弓',3020:'步',3030:'骑'})[gate];
  if(gate===9110)return other.pos==='middle'||other.pos==='base';
  if(gate===10000){
   const enemies=living(other.side);
   return other.troops===Math.max(...enemies.map(x=>x.troops));
  }
  return false;
 };
 const value=(h,eid)=>{
  const active=states(h,eid).filter(st=>gateMatches(st,h));
  // 伤害增减类数值效果按战法类型分别取强值，跨类型相加。
  if((eid>=321&&eid<=355)||(eid>=521&&eid<=534)||eid===271||eid===281){
   const groups=new Map();
   for(const x of active){
    const type=x.skillType||RULES[String(x.skillId)]?.type||(x.skillId?'unknown':'system');
    groups.set(type,Math.max(groups.get(type)||0,x.value||0));
   }
   return [...groups.values()].reduce((sum,v)=>sum+v,0);
  }
  return active.reduce((v,x)=>Math.max(v,x.value||0),0);
 };
 const stat=(h,key)=>{
  let n=Number(h[key])||0,up=0,down=0,flat=0;
  // 同类战法的同方向属性效果取较强者，不同类型分别结算。
  const groups=new Map();
  for(const c of h.conditions)if(c.attr===key&&liveState(c)){
   const type=c.skillType||RULES[String(c.skillId)]?.type||(c.skillId?'unknown':'system');
   const delta=c.flat?c.value:n*c.value;
   const group=type+':'+(delta>=0?'up':'down');
   const prev=groups.get(group);
   if(!prev||Math.abs(delta)>Math.abs(prev.delta))groups.set(group,{delta,state:c});
  }
  for(const {state:c} of groups.values()){
   if(c.flat)flat+=c.value;
   else if(c.value>0)up+=c.value;
   else down+=c.value;
  }
  const f=sides[h.side].statMultipliers||{};
  return Math.max(0,(n+flat)*(1+Math.max(-0.8,Math.min(key==='siege'?Infinity:2,up+down)))*(f[key]||1));
 };
 const put=(target,state)=>{
  const immunity={noAttack:594,noActive:592,full:591};
  if(['full','berserk','taunt','noActive','noAttack'].includes(state.kind) && (states(target,511).length || states(target,711).length))return false;
  if(state.kind&&immunity[state.kind]&&states(target,immunity[state.kind]).length)return false;
  if(state.kind==='dot'){
   const type=state.skillType||RULES[String(state.skillId)]?.type;
   const conflicting=target.conditions.filter(x=>x.kind==='dot'&&x.eid===state.eid&&
    x.skillId!==state.skillId&&(x.skillType||RULES[String(x.skillId)]?.type)===type&&liveState(x));
   if(conflicting.some(x=>x.value>=state.value))return false;
   if(conflicting.length)target.conditions=target.conditions.filter(x=>!conflicting.includes(x));
  }
  if(shenshi.size&&round>=1&&state.negative&&Number(state.skillId)!==200257&&shenshiPut(target,state))return false;
  const old=target.conditions.find(x=>x.eid===state.eid&&x.skillId===state.skillId&&(x.detailId||0)===(state.detailId||0));
  if(old)Object.assign(old,state);else target.conditions.push(state);
  return true;
 };
 // Recompute occupied positions for every distance check: empty and defeated slots close the gap.
 // In particular, the second hit of a double attack can reach the base after the first kills the middle.
 const depth=h=>['front','middle','base'].filter(pos=>sides[h.side].heroes.some(x=>x.pos===pos&&nowAlive(x))).indexOf(h.pos)+1;
 const distance=(a,b)=>a.side===b.side?Math.abs(depth(a)-depth(b)):depth(a)+depth(b)-1;
 const typeAllowed=(t,tt)=>{const n=Number(tt)||0;if(!n)return true;if(n===10)return t.type==='弓';if(n===20)return t.type==='步';if(n===30)return t.type==='骑';if(n===-10)return t.type==='骑'||t.type==='步';if(n===-30)return t.type==='步'||t.type==='弓';return true;};
 // 成对增减伤指挥战法：同一战法内的攻击/策略效果应作用于「同一批」随机目标，
 // 各自独立随机会导致同一人重复中招（如大赏三军 531/533 同时命中曹操）。
 // 用 selectionCache 让同 attack_type:attack_max 的 detail 共享一次随机抽取结果。
 const SHARE_TARGETS=new Set([200194,200198,200201,200204,200273]);
 function select(h,sk,d,cache){
  const cacheKey=[d.attack_type,d.attack_max,d.select_type||0,d.select_attri||0,d.target_type||0,d.precondition||0,d.condition||0].join(':');
  // 单体战法的多个效果必须落在同一目标上：落雷的 302 伤害和 501 混乱
  // 以前各自随机选目标，表现为「一次落雷打中两个人」。多目标战法不共享。
  const shareTarget=SHARE_TARGETS.has(sk.id)||((Number(d.attack_max)||1)===1&&(Number(d.attack_type)||0)%100>=40&&!Number(d.lock_flag));
  if(shareTarget&&cache&&cache[cacheKey])return cache[cacheKey];
  const at=Number(d.attack_type)||0;
  if(at===99)return h.lastTarget&&nowAlive(h.lastTarget)?[h.lastTarget]:[];
  if(!at)return nowAlive(h)?[h]:[];
  const scope=targetScope(at,sk.id);
  const range=Math.max(1,(Number(sk.distance)||1)+value(h,171)-value(h,181));
  let pool=all().filter(nowAlive).filter(t=>inScope(h,t,scope)&&distance(h,t)<=range&&typeAllowed(t,d.target_type)&&require('./battle-conditions').allowsTarget(h,t,sk,d,sides)&&!((sk.type==='active'&&states(t,193).length)||(sk.type==='pursuit'&&states(t,194).length)));
  const st=Number(d.select_type)||0;
  const n=Math.max(1,Math.trunc(Number(d.attack_max)||1));
  const pick=(arr)=>{const out=[],p=[...arr];while(p.length&&out.length<n){const i=Math.floor(Math.random()*p.length);out.push(p.splice(i,1)[0]);}return out;};
  let out;
  if(st===4||st===5||st===6){
    // 4=大营 5=中军 6=前锋
    const pos=st===4?'base':st===5?'middle':'front';
    out=pool.filter(t=>t.pos===pos).slice(0,n);
  }else if(st===1||st===9){
    // 1=属性最低 9=属性最高；select_attri 1攻 2防 3谋 4速 8兵力
    const sa=Number(d.select_attri)||0;
    const key=sa===1?'atk':sa===2?'def':sa===3?'int':sa===4?'spd':sa===8?'troops':'int';
    const val=t=>key==='troops'?(Number(t.troops)||0):stat(t,key);
    out=[...pool].sort((a,b)=>st===1?val(a)-val(b):val(b)-val(a)).slice(0,n);
  }else if(st===2||st===3){
    // 2=最近 3=最远
    out=[...pool].sort((a,b)=>st===2?distance(h,a)-distance(h,b):distance(h,b)-distance(h,a)).slice(0,n);
  }else{
    if(st===7||st===8)pool=pool.filter(t=>(t.gender==='female')===(st===8));
    out=pick(pool);
  }
  if(scope==='enemy'&&Number(sk.type)==='active'&&(Number(d.effect_id)===301||Number(d.effect_id)===302||Number(d.effect_id)===307)){
   const tz=tianziLock(h);
   if(tz&&nowAlive(tz.mark)){if(!out.includes(tz.mark)){if(out.length)out[out.length-1]=tz.mark;else out.push(tz.mark);}tz.used.set(h,round);}
  }
  if(shareTarget&&cache)cache[cacheKey]=out;
  return out;
 }
 const chance=(p)=>p>=1||Math.random()<Math.max(0,p);
 function hit(src,target,raw,sk,kind,options={}){
  if(!baseAlive(0)||!baseAlive(1)||(!options.locked&&!nowAlive(src))||!nowAlive(target))return 0;
  const evade=target.conditions.find(c=>(c.eid===714||c.eid===514)&&liveState(c));
  // 规避按次数消耗：九锡黄龙(200030)每人 2 次，其余规避战法仍为 1 次。
  if(evade && !options.ignoreEvade && !states(src,515).length){const left=Number(evade.hits)||1;if(left<=1)target.conditions.splice(target.conditions.indexOf(evade),1);else evade.hits=left-1;event(target,null,'evade',{target:src.id,eid:evade.eid,normal:!sk,atkSkillId:sk&&sk.id||0});return 0;}
  // 铁壁营满级：我军随机单体免疫首次受到的伤害（一次性，消耗后失效）
  if(target.shieldOnce && !options.locked){target.shieldOnce=false;event(target,null,'immune',{target:target.id,eid:522});return 0;}
  // 疲兵沮意(200264)：受到伤害前消耗 1 层避锐，该次伤害降低（受谋略），生效后 50% 令敌军单体燃烧并叠加其受到疲兵沮意的燃烧伤害率。
  {
   const br=biri.get(target);
   if(br&&br.n>0&&nowAlive(br.owner)){
    br.n--;const lv=Math.max(1,Math.min(10,br.skill.level||1));
    const red=Math.max(0,Math.min(.9,((30+300*stat(br.owner,'int')/200)/1000)*(0.5+0.5*(lv-1)/9)));
    raw=raw*(1-red);
    event(br.owner,br.skill,'stack',{target:target.id,eid:210,value:br.n});
    if(chance(0.5)){
     const foes=living(1-br.owner.side);
     if(foes.length){
      const t=foes[Math.floor(Math.random()*foes.length)],stacks=pibingBurn.get(t)||0;
      pibingBurn.set(t,stacks+1);
      const ratio=skillCoef(DETAIL_INDEX['21626411'],br.owner,br.skill)+(0.4+0.4*(lv-1)/9)*stacks;
      const from=Math.max(1,round)+1;
      put(t,{eid:305,detailId:21626411,skillId:200264,reportId:200264,skillType:'command',source:br.owner,from,until:from,value:ratio,negative:true,kind:'dot',magic:true,nextTick:from});
      event(br.owner,br.skill,'buff',{target:t.id,eid:305,value:ratio,until:from});
     }
    }
   }
  }
  const morale=moraleDamageFactor(sides[src.side].morale);
  let amount=Math.max(0,Math.round(raw*morale));
 const yuxi=yuxiBySide.get(target.side);
 // 玉玺承担：我军全体（含袁术）受到的最终伤害按承担比例吸收，计入本回合承担池（下回合开始返还）
 if(yuxi&&yuxi.owner&&nowAlive(yuxi.owner)&&target.side===yuxi.owner.side&&amount>0&&!options.noYuxi){
  const abs=Math.round(amount*yuxi.absorbRatio);
  if(abs>0){yuxi.pool+=abs;amount-=abs;event(yuxi.owner,yuxi.absorbSk,'absorb',{target:target.id,absorbed:abs,total:yuxi.pool,raw:amount+abs});if(amount<=0)return 0;}
 }
  // 分摊后再按剩余兵力限制实际损失，避免低兵力被单次伤害打不死。
  amount=Math.min(target.troops,amount);
  const guard=fushu.get(target),guardStacks=amount>0&&guard?guard.in.length:0;
  const guardValue=guardStacks?guard.in.reduce((n,v)=>n+v,0):0;
  if(guardStacks)guard.in.length=0;
  const {dead,wounded,roundingLoss}=casualties.recordDamage(target,amount);
  const deathSettle=!nowAlive(target)?casualties.settleWounded(target,'collapse'):0;
  if(log){log[src.side===0?'dmgA':'dmgB']+=amount;(src.side===0?log.hitsA:log.hitsB).push({attacker:src.id,target:target.id,dmg:amount,dead,wounded,roundingLoss,deathSettle,skillId:sk&&sk.id||0,kind});}
  const calc=options.calc?{...options.calc,moraleFactor:morale,raw:raw*morale}:null;
  event(src,sk,kind,{target:target.id,damage:amount,calc});
  if(guardStacks)event(target,guard.skill,'consume',{target:target.id,eid:522,stacks:guardStacks,value:guardValue});
  triggerFirstAid(target);
  const aid=troopSkill(target,296311);
  if(amount>0&&nowAlive(target)&&aid){
   const count=(troopReactive.get(target)||0)+1;troopReactive.set(target,count%2);
   if(count%2===0)heal(target,target,.6,aid);
  }
  // 舍身卫主(200993)：受到 2 距离以内敌军的伤害时，60% 概率对伤害来源发动一次攻击（伤害率 60%→120%）。
  if(amount>0&&nowAlive(target)&&src.side!==target.side&&!options.locked){
   const lh=lihunOf(target.side);
   if(lh&&lh.h===target&&lihunDepth<2&&distance(target,src)<=2){
    const lv=lh.level,prob=(Number((DETAIL_INDEX['21099301']||{}).prob_init_param)||60)/100;
    if(chance(prob)&&nowAlive(src)&&baseAlive(0)&&baseAlive(1)){
     lihunDepth++;
     const dsk=api.skillById(200993,lv);
     event(target,dsk,'cast');
     damage(target,src,calcCoef(DETAIL_INDEX['21299301'],target,50+50*(lv-1)/9),false,dsk);
     lihunDepth--;
    }
   }
  }
  // 百战无怯(200252)：受到攻击或策略攻击伤害后，失去 1 次叠加次数并恢复一定兵力。
  if(amount>0&&nowAlive(target))baizhanHurt(target);
  if(amount>0){youdiReact(src,target);tuiReactive(target);qianmouHurt(target);if(tianzi.size)tianziHurt(target);}
  return amount;
 }
 function baizhanStep(lv){return .10+.10*(lv-1)/9;}
 function baizhanSet(h){
  const bz=baizhan.get(h);if(!bz)return;
  const lv=Math.max(1,Math.min(10,bz.skill.level||1)),val=bz.stacks*baizhanStep(lv);
  for(const eid of [522,524]){
   const old=h.conditions.find(c=>Number(c.skillId)===200252&&Number(c.eid)===eid);
   if(bz.stacks<=0){if(old)h.conditions=h.conditions.filter(c=>c!==old);continue;}
   const st={eid,detailId:eid===522?21125202:21125201,skillId:200252,reportId:200252,skillType:'passive',source:h,from:Math.max(1,round),until:99,value:val,negative:false};
   if(old)Object.assign(old,st);else h.conditions.push(st);
  }
 }
 function baizhanEmit(h,bz){
  if(!bz||bz.stacks<=0)return;
  const lv=Math.max(1,Math.min(10,bz.skill.level||1)),val=bz.stacks*baizhanStep(lv);
  event(h,bz.skill,'buff',{target:h.id,eid:522,value:val,until:99});
  event(h,bz.skill,'buff',{target:h.id,eid:524,value:val,until:99});
 }
 function baizhanGain(h){
  const bz=baizhan.get(h);if(!bz||!nowAlive(h)||bz.stacks>=3)return;
  bz.stacks++;baizhanSet(h);baizhanEmit(h,bz);
 }
 function baizhanHurt(h){
  const bz=baizhan.get(h);if(!bz||!nowAlive(h)||bz.stacks<=0)return;
  bz.stacks--;baizhanSet(h);
  const lv=Math.max(1,Math.min(10,bz.skill.level||1));
  heal(h,h,1+(lv-1)/9,bz.skill);baizhanEmit(h,bz);
 }
 function lihunOf(sideIdx){
  for(const h of (sides[sideIdx]&&sides[sideIdx].heroes)||[]){const a=(h.abilities||[]).find(x=>Number(x.id)===200993);if(a)return {h,level:Math.max(1,Math.min(10,Number(a.level)||1))};}
  return null;
 }
 // 奇兵拒北(200930)：指挥。官方：每回合行动时 30% 几率对敌军大营/中军各一次攻击（180%），
 // 并使速度最高友军对敌军大营/中军各一次攻击（120%~180%）；每回合未生效 +5% 发动率可叠加，生效后清零。
 function qibingStrike(h,qb){
  const prob=Math.min(0.95,0.30+0.05*qb.stacks);
  if(!chance(moraleRules.probability(prob,sides[h.side].morale))){qb.stacks++;return;}
  qb.stacks=0;
  const sk=qb.skill,dmg=RULES['210930'].details,allyHit=RULES['211930'].details;
  event(h,sk,'cast');
  for(const i of [0,1])for(const t of select(h,sk,dmg[i],{}))damage(h,t,skillCoef(dmg[i],h,sk),false,sk);
  if(!baseAlive(0)||!baseAlive(1))return;
  for(const a of select(h,sk,dmg[2],{})){
   if(!nowAlive(a))continue;
   for(const sel of [4,5]){
    const tiers=allyHit.filter(d=>Number(d.select_type)===sel);
    const d=tiers[Math.floor(Math.random()*tiers.length)];
    if(d)for(const t of select(a,sk,d,{}))damage(a,t,skillCoef(d,a,sk),false,sk);
    if(!baseAlive(0)||!baseAlive(1))return;
   }
  }
 }
 // 诱敌深入(201008)：指挥。第3回合起，我军全体每回合首次受到伤害后，50% 几率对伤害来源造成一次策略攻击。
 function youdiReact(src,target){
  if(!youdi.size||!src||round<3||src.side===target.side)return;
  for(const [h,yd] of youdi){
   if(!nowAlive(h)||h.side!==target.side||yd.round===round)continue;
   yd.round=round;
   if(!nowAlive(src)||!chance(moraleRules.probability(0.5,sides[h.side].morale)))continue;
   const lv=Math.max(1,Math.min(10,yd.skill.level||1));
   const coef=((56+200*stat(h,'int')/200)/100)*(0.5+0.5*(lv-1)/9);
   damage(h,src,coef,true,yd.skill);
  }
 }
 // 推己及人(201001)：被动。友军全体受到伤害后，自身 100% 进入洞察 1 回合。
 function tuiReactive(target){
  for(const ally of living(target.side)){
   if(ally===target)continue;
   const ab=(ally.abilities||[]).find(x=>Number(x.id)===201001);
   if(!ab)continue;
   const at=Math.max(1,round);
   put(ally,{eid:511,detailId:21100101,skillId:201001,reportId:201001,skillType:'passive',source:ally,from:at,until:at,value:1});
   event(ally,ab,'buff',{target:ally.id,eid:511,until:at});
  }
 }
 // 潜谋远计(200991)：前4回合自身受伤 60% 回血并叠加谋略/防御（至战斗结束）；第5回合起行动时对谋略低于自身的敌军策略攻击。
 function qianmouHurt(t){
  const qm=qianmou.get(t);if(!qm||!nowAlive(t)||round<1||round>4)return;
  if(!chance(moraleRules.probability(0.6,sides[t.side].morale)))return;
  const sk=qm.skill,lv=Math.max(1,Math.min(10,sk.level||1)),r=0.5+0.5*(lv-1)/9;
  heal(t,t,((36+160*stat(t,'int')/200)/100)*r,sk);
  for(const [eid,detailId,attr] of [[103,21099102,'int'],[102,21099103,'def']]){
   const add=15*r,old=t.conditions.find(x=>x.eid===eid&&Number(x.skillId)===200991);
   const before=stat(t,attr),val=(old?Number(old.value)||0:0)+add;
   put(t,{eid,detailId,skillId:200991,reportId:200991,skillType:'command',source:t,from:1,until:99,value:val,attr,flat:true});
   const after=stat(t,attr);
   event(t,sk,'attribute',{target:t.id,eid,attr,amount:add,unit:'flat',before,after,value:after,until:99});
  }
 }
 function qianmouStrike(h,qm){
  if(!nowAlive(h))return;
  const foes=living(1-h.side).filter(t=>stat(t,'int')<stat(h,'int'));
  if(!foes.length||!chance(moraleRules.probability(0.6,sides[h.side].morale)))return;
  const sk=qm.skill,lv=Math.max(1,Math.min(10,sk.level||1)),r=0.5+0.5*(lv-1)/9;
  const coef=((28+280*stat(h,'int')/200)/100)*r;
  for(const t of foes)damage(h,t,coef,true,sk);
 }
 // 审时定计(200257)：敌军被施加特殊负面效果前 50% 使其本回合受伤提高并恢复我军单体；
 // 我军被施加挑衅/围困/控制效果时 50% 抵御（仅正式回合，不影响准备回合的一类指挥）。
 function shenshiPut(target,state){
  const kind=state.kind||'',ctrl=['full','berserk','taunt','noActive','noAttack'].includes(kind),eid=Number(state.eid)||0;
  const special=kind==='dot'||ctrl||eid===207,guard=ctrl||eid===207;
  for(const [h,ss] of shenshi){
   if(!nowAlive(h))continue;
   const lv=Math.max(1,Math.min(10,ss.skill.level||1)),prob=0.25+0.25*(lv-1)/9;
   if(target.side!==h.side){
    if(!special)continue;
    if(!chance(moraleRules.probability(prob,sides[h.side].morale)))continue;
    const at=Math.max(1,round),sk=ss.skill;
    for(const did of ['21225701','21225702']){
     const dd=DETAIL_INDEX[did];if(!dd)continue;
     const v=skillCoef(dd,h,sk),e=Number(dd.effect_id);
     put(target,{eid:e,detailId:Number(dd.detail_id),skillId:200257,reportId:200257,skillType:'command',source:h,from:at,until:at,value:v,negative:false});
     event(h,sk,'buff',{target:target.id,eid:e,value:v,until:at});
    }
    const allies=living(h.side);
    if(allies.length){const dd=DETAIL_INDEX['21225713'];if(dd)heal(h,allies[Math.floor(Math.random()*allies.length)],skillCoef(dd,h,sk),sk);}
   }else if(guard){
    if(!chance(moraleRules.probability(prob,sides[h.side].morale)))continue;
    event(h,ss.skill,'immune',{target:target.id,caster:h.id,eid:state.eid});
    return true;
   }
  }
  return false;
 }
 // 举贤决机(200269)：我军被施加属性提升前 40% 回血（60%受谋略）；敌军被施加属性下降前 40% 受一次策略伤害（100%受谋略）。
 function juxianAttr(target,eid){
  if(!juxian.size||round<1)return;
  const up=(Number(eid)||0)<200;
  for(const [h,jx] of juxian){
   if(!nowAlive(h))continue;
   if(up?target.side!==h.side:target.side===h.side)continue;
   if(!chance(moraleRules.probability(0.4,sides[h.side].morale)))continue;
   if(up){const dd=DETAIL_INDEX['21326901'];if(dd)heal(h,target,skillCoef(dd,h,jx.skill),jx.skill);}
   else{const dd=DETAIL_INDEX['21426901'];if(dd)damage(h,target,skillCoef(dd,h,jx.skill),true,jx.skill);}
  }
 }
 // 奋疾先登(200961)：每回合行动时叠自身攻击伤害提升(8%/层，最多7层)；达到5层(40%)时对距离3内敌军群体2目标
 // 发动一次190%攻击并清空层数，之后使目标速度-20（可叠加至战斗结束）。
 function fuxianAct(h){
  const fx=fuxian.get(h);if(!fx||!nowAlive(h)||round<1)return;
  const sk=fx.skill,dAtk=DETAIL_INDEX['21196101'],dSpd=DETAIL_INDEX['21196102'],dStep=DETAIL_INDEX['21396101'];
  let gain=1;
  for(const t of all()){if(t===h||!nowAlive(t))continue;if(stat(h,'spd')>stat(t,'spd')){if(chance(0.7))gain++;}else if(chance(0.3))gain++;}
  fx.stacks=Math.min(7,fx.stacks+gain);
  const val=fx.stacks*skillCoef(dStep,h,sk);
  put(h,{eid:531,detailId:21396101,skillId:200961,reportId:200961,skillType:'command',source:h,from:round,until:round,value:val,negative:false});
  event(h,sk,'buff',{target:h.id,eid:531,value:val,until:round});
  if(fx.stacks<5)return;
  fx.stacks=0;
  h.conditions=h.conditions.filter(c=>!(Number(c.skillId)===200961&&Number(c.eid)===531));
  event(h,sk,'consume',{target:h.id,eid:531,stacks:0});
  if(!dAtk||!baseAlive(0)||!baseAlive(1))return;
  const pool=living(1-h.side).filter(t=>distance(h,t)<=3&&!states(t,190).length),tg=[];
  while(pool.length&&tg.length<2)tg.push(pool.splice(Math.floor(Math.random()*pool.length),1)[0]);
  for(const t of tg)if(nowAlive(t))damage(h,t,skillCoef(dAtk,h,sk),false,sk);
  if(dSpd)for(const t of tg){
   if(!nowAlive(t)||!baseAlive(0)||!baseAlive(1))continue;
   const add=skillCoef(dSpd,h,sk),old=t.conditions.find(x=>Number(x.skillId)===200961&&Number(x.eid)===204&&liveState(x));
   const before=stat(t,'spd'),nv=(old?Number(old.value)||0:0)-add;
   put(t,{eid:204,detailId:21196102,skillId:200961,reportId:200961,skillType:'command',source:h,from:round,until:99,value:nv,attr:'spd',flat:true,negative:true});
   const after=stat(t,'spd');
   event(h,sk,'attribute',{target:t.id,eid:204,attr:'spd',amount:-add,unit:'flat',before,after,value:after,until:99});
  }
 }
 // 尽言直谏(200966)：每回合行动时随机令我方群体(距离3内友军)2个主动战法下次行动阶段发动率+10%、造成伤害+30%；
 // 若持续时间内任一战法发动，则下回合改为3个。
 function jinyanAct(h){
  const jy=jinyan.get(h);if(!jy||!nowAlive(h)||round<1)return;
  const sk=jy.skill,dist=Math.max(1,Number(sk.distance)||3),pool=[];
  for(const t of living(h.side)){if(t===h||distance(h,t)>dist)continue;
   for(const ab of (t.abilities||[]))if(ab.type==='active')pool.push({hero:t,skillId:Number(ab.id)});}
  const n=jy.fired?3:2;jy.fired=false;jy.chosen=[];
  for(let k=0;k<n&&pool.length;k++)jy.chosen.push(pool.splice(Math.floor(Math.random()*pool.length),1)[0]);
  const d131=DETAIL_INDEX['21096613'],d322=DETAIL_INDEX['21396601'];if(!d131||!d322)return;
  const seen=new Set();
  for(const c of jy.chosen){if(seen.has(c.hero))continue;seen.add(c.hero);
   for(const pair of [[d131,131],[d322,322]]){
    const v=skillCoef(pair[0],h,sk);
    put(c.hero,{eid:pair[1],detailId:Number(pair[0].detail_id),skillId:200966,reportId:200966,skillType:'command',source:h,from:round,until:round,value:v,negative:false});
    event(h,sk,'buff',{target:c.hero.id,eid:pair[1],value:v,until:round});
   }
  }
 }
 function jinyanMark(h,sk){
  for(const [owner,jy] of jinyan){if(owner.side!==h.side||!jy.chosen.length)continue;
   if(jy.chosen.some(c=>c.hero===h&&c.skillId===Number(sk.id)))jy.fired=true;}
 }
 // 天子诏令(200270)：每回合开始随机敌军单体易伤(可叠加至战斗结束)；本回合我军首次主动伤害/首次普攻锁定该目标(无视距离)；
 // 该目标本回合受到3次及以上伤害时额外叠一次易伤并全属性下降(受谋略)，可叠加至战斗结束。
 function tianziAmp(owner,tz,t,sk){
  for(const did of ['21027013','21027014']){
   const dd=DETAIL_INDEX[did];if(!dd)continue;
   const eid=Number(dd.effect_id),add=skillCoef(dd,owner,sk);
   const old=t.conditions.find(x=>Number(x.skillId)===200270&&x.eid===eid&&liveState(x));
   const val=(old?Number(old.value)||0:0)+add;
   put(t,{eid,detailId:Number(dd.detail_id),skillId:200270,reportId:200270,skillType:'command',source:owner,from:Math.max(1,round),until:99,value:val,negative:true});
   event(owner,sk,'buff',{target:t.id,eid,value:val,until:99});
  }
 }
 function tianziHurt(target){
  for(const [owner,tz] of tianzi){
   if(!tz.mark||tz.mark!==target||tz.done||round<1||!nowAlive(owner))continue;
   tz.hits=(tz.hits||0)+1;
   if(tz.hits<3)continue;
   tz.done=true;
   const sk=tz.skill;tianziAmp(owner,tz,target,sk);
   for(const pair of [[21227003,'atk'],[21227004,'def'],[21227005,'int'],[21227006,'spd']]){
    const dd=DETAIL_INDEX[String(pair[0])];if(!dd)continue;
    const eid=Number(dd.effect_id),add=skillCoef(dd,owner,sk);
    const old=target.conditions.find(x=>Number(x.skillId)===200270&&Number(x.eid)===eid&&liveState(x));
    const before=stat(target,pair[1]),nv=(old?Number(old.value)||0:0)-add;
    put(target,{eid,detailId:Number(dd.detail_id),skillId:200270,reportId:200270,skillType:'command',source:owner,from:round,until:99,value:nv,attr:pair[1],flat:true,negative:true});
    const after=stat(target,pair[1]);
    event(owner,sk,'attribute',{target:target.id,eid,attr:pair[1],amount:-add,unit:'flat',before,after,value:after,until:99});
   }
  }
 }
 function tianziLock(h){
  for(const [owner,tz] of tianzi){
   if(owner.side!==h.side||!tz.mark||!nowAlive(owner)||!nowAlive(tz.mark))continue;
   if(tz.used.get(h)===round)continue;
   return tz;
  }
  return null;
 }
 // 七步释嫌(200950)：友军全体每次普攻、试图发动主动/追击战法时，使随机敌军单体下1次造成的伤害降低(受谋略)，可叠加；
 // 每累计7次时对我军群体2人恢复兵力(135%受谋略)。
 function qibuTrigger(h){
  for(const [owner,qb] of qibu){
   if(!nowAlive(owner)||owner.side!==h.side)continue;
   const sk=qb.skill;qb.count++;
   const foes=living(1-owner.side);
   if(foes.length){
    const t=foes[Math.floor(Math.random()*foes.length)],at=Math.max(1,round);
    for(const did of ['21195001','21195002']){
     const dd=DETAIL_INDEX[did];if(!dd)continue;
     const eid=Number(dd.effect_id),add=skillCoef(dd,owner,sk);
     const old=t.conditions.find(x=>Number(x.skillId)===200950&&x.eid===eid&&liveState(x));
     const val=(old?Number(old.value)||0:0)+add;
     put(t,{eid,detailId:Number(dd.detail_id),skillId:200950,reportId:200950,skillType:'command',source:owner,from:at,until:99,value:val,negative:true});
     event(owner,sk,'buff',{target:t.id,eid,value:val,until:99});
    }
   }
   if(qb.count>=7){
    qb.count-=7;
    const dd=DETAIL_INDEX['21295001'];
    if(dd){const pool=living(owner.side),v=skillCoef(dd,owner,sk);
     for(let k=0;k<2&&pool.length;k++){const t=pool.splice(Math.floor(Math.random()*pool.length),1)[0];heal(owner,t,v,sk);}}
   }
  }
 }
 function qibuConsume(h){
  if(!h.conditions.some(c=>Number(c.skillId)===200950&&(Number(c.eid)===532||Number(c.eid)===534)))return;
  h.conditions=h.conditions.filter(c=>!(Number(c.skillId)===200950&&(Number(c.eid)===532||Number(c.eid)===534)));
 }
 // 运筹决胜(200983)：每次试图发动主动战法时，30%使敌军单体暴走1回合；50%对敌军中处于混乱/暴走的目标发动一次策略攻击。
 function yunchouTry(h){
  const yc=yunchou.get(h);if(!yc||!nowAlive(h)||round<1)return;
  const sk=yc.skill,foes=living(1-h.side);if(!foes.length)return;
  if(chance(0.3)){
   const t=foes[Math.floor(Math.random()*foes.length)];
   put(t,{eid:503,detailId:21098301,skillId:200983,reportId:200983,skillType:'command',source:h,from:round,until:round,value:1,negative:true,kind:'berserk'});
   event(h,sk,'control',{target:t.id,eid:503,until:round,rate:30});
  }
  if(chance(0.5)){
   const tg=living(1-h.side).filter(t=>t.conditions.some(c=>liveState(c)&&(c.kind==='full'||c.kind==='berserk'))),dd=DETAIL_INDEX['22098301'];
   if(tg.length&&dd){const coef=skillCoef(dd,h,sk);for(const t of tg){if(!nowAlive(t)||!baseAlive(0)||!baseAlive(1))break;damage(h,t,coef,true,sk);}}
  }
 }
 // 烈火焚舟(200251)：追击。普攻后给目标挂「烈火焚舟」燃烧(2回合)；若目标已处于本战法燃烧，
 // 立即引爆剩余燃烧伤害，并令目标与其相邻敌军士气-10、陷入1回合燃烧。
 // 原配置子战法链依赖未解码的 cast_condition(320025101/321525101)，整段被条件过滤，旧实现只剩一个标记。
 function lihuoFenzhou(h,sk){
  const target=h.lastTarget;if(!target||!nowAlive(target)||target.side===h.side)return;
  const key=c=>c.kind==='dot'&&Number(c.eid)===305&&Number(c.skillId)===200251;
  const at=Math.max(1,round);
  const burning=(target.conditions||[]).filter(c=>key(c)&&Number(c.until)>=at);
  const addBurn=(t,coef,detailId,rounds)=>{
   const from=at+1,until=from+rounds-1;
   put(t,{eid:305,detailId,skillId:200251,reportId:200251,skillType:'pursuit',source:h,from,until,value:coef,negative:true,kind:'dot',magic:true,nextTick:from});
  };
  if(!burning.length){addBurn(target,skillCoef(DETAIL_INDEX['20025122'],h,sk),20025122,2);return;}
  const lv=Math.max(1,Math.min(10,sk.level||1)),burnSk=api.skillById(200251,lv);
  for(const c of burning){
   const ticks=Math.max(0,Number(c.until)-Math.max(Number(c.nextTick)||1,at)+1);
   for(let i=0;i<ticks&&nowAlive(target);i++)damage(h,target,c.value,true,burnSk,false,0,true,305);
  }
  target.conditions=target.conditions.filter(c=>!burning.includes(c));
  const foes=living(target.side).filter(t=>nowAlive(t)&&(t===target||distance(target,t)<=1));
  const coef2=skillCoef(DETAIL_INDEX['21025111'],h,sk);
  for(const t of foes)addBurn(t,coef2,21025111,1);
  const sd=sides[target.side],before=Number(sd.morale)||0;
  sd.morale=Math.max(0,before-10);sd.moraleFactor=moraleDamageFactor(sd.morale);
  if(sd.morale!==before)event(h,sk,'morale',{target:target.id,side:target.side,delta:sd.morale-before,morale:sd.morale});
 }
 function healFlat(src,target,raw,sk){
  if(!baseAlive(0)||!baseAlive(1)||!nowAlive(target)||states(target,207).length)return 0;
  const amount=Math.min(target.wounded,Math.max(0,target.battleMax-target.troops),Math.max(0,Math.floor(raw)));
  target.wounded-=amount;target.troops+=amount;
  if(log)log[target.side===0?'healA':'healB']+=amount;
  if(amount){
   event(src,sk,'heal',{target:target.id,amount});
   const trait=troopSkill(target,296312);
   if(trait){
    const old=target.conditions.find(c=>c.skillId===296312&&c.eid===522);
    const stacks=Math.min(3,(old?.stacks||0)+1);
    const st={eid:522,skillId:296312,reportId:296312,skillType:'passive',source:target,
      from:Math.max(1,round+1),until:Math.max(1,round+1),value:.06*stacks,stacks};
    put(target,st);event(target,trait,'buff',{target:target.id,eid:522,value:st.value,until:st.until});
   }
  }
  return amount;
 }
 function heal(src,target,ratio,sk){
  if(!nowAlive(target)||states(target,207).length)return 0;
  const boosted=ratio*(1+value(src,271))*(1+value(target,281));
  return healFlat(src,target,src.troops*boosted,sk);
 }
 // 持续型急救在每次实际受伤时判定，准备回合仅登记效果。
 function triggerFirstAid(target){
  if(!nowAlive(target))return;
  for(const st of states(target,401)){
   const base=st.aidChance==null?1:st.aidChance;
   const count=aidCounts.get(st.source)||0;
   let prob=base>=1?1:moraleRules.probability(base,sides[st.source.side].morale);
   if(st.skillId===200016){
    const lv=st.aidLevel||1, d=RULES['211016'].details[0];
    const ratio=Number(d.init_effect_ratio)+(100-Number(d.init_effect_ratio))*(lv-1)/9;
    prob+=Math.floor(count/3)*(Number(d.constant_param)||0)*ratio/10000;
   }
   if(!chance(Math.min(1,prob)))continue;
   const sk=api.skillById(st.skillId,st.aidLevel);
   const healed=st.aidPower==null?heal(st.source,target,st.value,sk):
    healFlat(st.source,target,st.aidPower*(1+value(target,281)),sk);
   if(healed>0&&st.skillId===200016)aidCounts.set(st.source,count+1);
  }
 }
 function rawDamage(src,target,ratio,magic,sk,normal=false,bonus=0,dot=false,damageTag=0){
  damageContext={src,target};
  // 82/83 伤害率在 [下限, 上限] 区间随机浮动（例：敛微穷极）
  if(states(src,82).length||states(src,83).length){const hi=value(src,82)||1,lo=value(src,83)||1;const a=Math.min(hi,lo),b=Math.max(hi,lo);ratio*=a+Math.random()*(b-a);}
  const kind=normal||!sk?'normal':(OUT_AMP[sk.type]?sk.type:'active');
  // 来源的「造成伤害提高/降低」+ 全局攻击/策略增减 + 目标的「受到伤害提高」
  const outAmp=value(src,OUT_AMP[kind]||0);
  const inAmp=value(target,IN_AMP[kind]||0)+(magic?value(target,523):value(target,521));
  const chuj=chujian.get(src),ling=lingwu.get(src),sheng=shengbing.get(src);
  const skillBonus=kind==='active'?(ling?ling.step*ling.stacks:0)+(sheng?sheng.step*sheng.stacks:0):0;
  const physicalBonus=!magic&&chuj?chuj.step*chuj.stacks:0;
  // 兵种相克与其他增减伤一起相加，便于按本次命中的实际效果结算和展示。
  let cm=1;
  if(!magic){
   if(states(src,771).length||states(src,571).length)cm=1;
   else if(normal&&src.ignoreCounterOnce){src.ignoreCounterOnce=false;cm=1;}
   else cm=api.counterMul([src.type],[target.type]);
  }
  const counterAmp=Math.max(0,cm-1),counterRed=Math.max(0,1-cm);
  const direct=troopSkill(src,296107);
  const directAmp=direct?Math.max(0,.10-.02*Math.max(0,distance(src,target)-1)):0;
  const tagged=(h,eid)=>states(h,eid).filter(st=>st.damageTag===damageTag&&damageTag!==0).reduce((n,st)=>Math.max(n,st.value||0),0);
  const controlRed=[421,422,423,424].reduce((n,eid)=>{
   const kinds={421:'full',422:'berserk',423:'noAttack',424:'noActive'};
   return has(target,kinds[eid])?Math.max(n,value(target,eid)):n;
  },0);
  const taggedOut=tagged(src,251),taggedIn=tagged(target,261),taggedRed=tagged(target,262)+controlRed;
  const amp=directAmp+taggedOut+taggedIn+outAmp+skillBonus+physicalBonus+(normal?bonus:0)+(magic?value(src,533)-value(src,534):value(src,531)-value(src,532))+inAmp+counterAmp;
  // 来源的「造成伤害降低」+ 目标的「受到伤害降低」
  const guard=fushu.get(target);
  // 武神巨像(64)/沙盘阵图(65)：本城及城区待命/驻守部队受到攻击/策略攻击伤害 -4%/级（满级 -20%）
  const cityRed=sides[target.side]&&sides[target.side].damageReduction?sides[target.side].damageReduction:null;
  const cityRedValue=cityRed?(magic?(Number(cityRed.strategy)||0):(Number(cityRed.physical)||0)):0;
  const reduction=Math.max(0,Math.min(.9,taggedRed+cityRedValue+value(src,OUT_RED[kind]||0)+value(target,IN_RED[kind]||0)+(magic?value(target,524):value(target,522))+(guard?.in.reduce((n,v)=>n+v,0)||0)+counterRed));
  // 官方口径：增减伤为加法求和，作用于「可变伤害」（主要伤害+属性基础伤害），最低保留 10%
  const mult=Math.max(0.1,1+amp-reduction);
  // 兵力基础伤害：只与兵力有关、不吃增减伤（官方：兵力高就有保底伤害）
  const baseTroop=troopBase(src.troops,magic,dot);
  let variable, main = 0, attrBase = 0;
  // 统军畏慎(200915)：部分无视目标防御/谋略（161 带 partial 标记，value 为无视比例）。
  const ig161=states(src,161),igPart=ig161.find(x=>x.partial&&x.which===(magic?'int':'atk'));
  if(magic){
   // 官方口径：攻方谋略只决定伤害率，不再乘一次「谋略/100」；目标谋略改走阶梯减伤表（不再用 100/(100+目标谋略)）
   const tf=intFactor(stat(target,'int')*(igPart?1-igPart.value:1));
   main=unitDamage(src.troops)*ratio*tf;                 // 主要伤害 = 单位伤害(兵力) × 伤害率 × 目标谋略衰减
   attrBase=stat(src,'int')*(dot?0.25:0.5)*tf;           // 谋略基础伤害 = 谋略 ×0.5（燃烧/恐慌/妖术 ×0.25），受目标谋略与增减伤影响
   variable=main+attrBase;
  }else{
   // 官方口径：物理主要伤害走「攻防差 S 曲线」× 单位伤害(兵力)；攻击基础伤害 = 攻击 ×随机数(0.30~0.39) × 伤害率
   const defence=igPart?stat(target,'def')*(1-igPart.value):(ig161.length?0:stat(target,'def'));
   main=unitDamage(src.troops)*ratio*diffFactor(stat(src,'atk')-defence);
   attrBase=stat(src,'atk')*(dot?0.4:(0.30+Math.random()*0.09))*ratio;   // 动摇固定 0.4，无波动
   variable=main+attrBase;
  }
  const parts=[];
  const part=(v,owner,id,side)=>{if(Number.isFinite(v)&&Math.abs(v)>1e-9)parts.push({
   value:v,source:owner?.id??null,side:owner?.side??side,skillId:Number(id)||0
  });};
  // 与 value() 一致，同类型取最强，跨类型累加。
  const addStates=(h,eid,sign)=>{
   const groups=new Map();
   for(const st of states(h,eid).filter(st=>gateMatches(st,h))){
    const type=st.skillType||RULES[String(st.skillId)]?.type||(st.skillId?'unknown':'system');
    if((st.value||0)>(groups.get(type)?.value||0))groups.set(type,st);
   }
   for(const st of groups.values())part(sign*st.value,st.source,st.reportId||st.skillId,st.source?.side??h.side);
  };
  if(directAmp)part(directAmp,src,296107);
  for(const [h,eid,sign] of [[src,251,1],[target,261,1],[target,262,-1]])
   for(const st of states(h,eid).filter(st=>st.damageTag===damageTag&&damageTag!==0))
    part(sign*st.value,st.source,st.reportId||st.skillId,st.source?.side??h.side);
  if(controlRed)part(-controlRed,target,states(target,421).concat(states(target,422),states(target,423),states(target,424))[0]?.reportId);
  addStates(src,OUT_AMP[kind]||0,1);
  if(ling&&kind==='active')part(ling.step*ling.stacks,src,ling.skill.id);
  if(sheng&&kind==='active')part(sheng.step*sheng.stacks,src,sheng.skill.id);
  if(physicalBonus)part(physicalBonus,src,chuj.skill.id);
  if(normal&&bonus)part(bonus,src,fushu.get(src)?.skill.id);
  addStates(src,magic?533:531,1);addStates(src,magic?534:532,-1);
  addStates(target,IN_AMP[kind]||0,1);addStates(target,magic?523:521,1);
  addStates(src,OUT_RED[kind]||0,-1);addStates(target,IN_RED[kind]||0,-1);
  addStates(target,magic?524:522,-1);
  if(guard)part(-guard.in.reduce((n,v)=>n+v,0),target,guard.skill.id);
  if(cityRedValue)part(-cityRedValue,null,(magic?295100:295095)+Math.round(cityRedValue/.04),target.side);
  if(counterAmp||counterRed){
   const pair=counterAmp?[src.type,target.type]:[target.type,src.type];
   const counterIds={'弓骑':290002,'步弓':290034,'骑步':290064};
   part(counterAmp-counterRed,null,counterIds[pair.join('')],counterAmp?src.side:target.side);
  }
  const specialMultiplier=specialDamageMultiplier(src);
  const raw=(baseTroop+variable*mult)*specialMultiplier;
  LAST_CALC={kind:magic?'strategy':'physical',normal:!!normal,dot:!!dot,skillId:sk&&sk.id||0,
   atk:stat(src,'atk'),int:stat(src,'int'),def:stat(target,'def'),tgtInt:stat(target,'int'),
   amp:amp*100,red:reduction*100,parts,mult:mult,baseTroop:baseTroop,main:main,attrBase:attrBase,
   specialDamageMultiplier:specialMultiplier,raw};
  damageContext=null;
  return raw;
 }
 function damage(src,target,ratio,magic,sk,normal=false,bonus=0,dot=false,damageTag=0,ignoreEvade=false){
  // 舍身卫主(200993)：典韦位于前锋/中军时，战斗开始后前 3 回合，敌军对友军全体造成的攻击伤害由典韦承担。
  // 官方口径：伤害不是先在友军结算再转移，而是改由典韦直接结算（按典韦的防御与减伤计算）。
  if(!magic&&src&&src.side!==target.side&&round>=1&&round<=3){
   const lh=lihunOf(target.side);
   if(lh&&lh.h!==target&&nowAlive(lh.h)&&(lh.h.pos==='front'||lh.h.pos==='middle'))target=lh.h;
  }
  // 持节镇西：造成/受到伤害判定时先叠对应属性，在本次伤害计算前生效（规避也照样触发，判定在 hit 之前）。
  chijieBeforeDamage(src,target,magic,dot);
  const raw=rawDamage(src,target,ratio,magic,sk,normal,bonus,dot,damageTag), calc=LAST_CALC;
  const qxAdj=magic&&round>=1&&qixu.size&&!qixuDepth?living(target.side).filter(t=>t!==target&&distance(target,t)<=1):null;
  const dealt=hit(src,target,raw,sk,magic?'strategy':'physical',{calc,ignoreEvade:!!ignoreEvade});
  if(dealt>0)shiwuConsume(src,sk);
  if(dealt>0&&qibu.size)qibuConsume(src);
  if(!dot&&round>=1&&src.conditions.some(x=>x.shijiGroup))src.conditions=src.conditions.filter(x=>!x.shijiGroup);
  if(dealt>0&&!dot&&round>=1&&round<=4&&shijiMap.has(target)){const sj=shijiMap.get(target);if(sj.ins[0])shijiPut(target,sj.ins[0],target,sj.skill,'',false);}
  if(dealt>0)baizhanGain(src);
  if(dealt>0&&sk?.type==='active'&&!normal)for(const st of [lingwu.get(src),shengbing.get(src)])if(st&&st.stacks){
   if(activeCasting.has(src))st.used=true;
   else {st.stacks=0;event(src,st.skill,'consume',{target:src.id,eid:322});}
  }
  // 542 攻心：造成伤害后按伤害值比例恢复自身兵力
  if(dealt>0)for(const st of states(src,542))healFlat(src,src,dealt*st.value,sk);
  // 其徐如林(200282)：我军全体在正式回合施加的策略伤害生效时，对目标相邻敌军额外造成一次策略伤害（原伤害率×比例，比例=15%起、每回合结束+5%，均受谋略）。
  if(dealt>0&&qxAdj&&qxAdj.length)for(const [h,qx] of qixu){
   if(!nowAlive(h)||h.side!==src.side)continue;
   const pct=skillCoef(DETAIL_INDEX['20028212'],h,qx.skill)+skillCoef(DETAIL_INDEX['20028203'],h,qx.skill)*Math.max(0,round-1);
   qixuDepth++;
   for(const t of qxAdj)if(nowAlive(t)&&baseAlive(0)&&baseAlive(1))damage(h,t,ratio*pct,true,qx.skill);
   qixuDepth--;
  }
  return dealt;
 }
 const calcCoef=(dd,src,ratio)=>{const c=Number(dd.constant_param)||0,ip=Number(dd.intel_param)||0,as=ATTR_SRC[Number(dd.attri_type)]||'int';return (c+ip*stat(src,as)/200)/100*ratio/100;};
 function effect(src,sk,d,depth=0,cache={},fireNow=false,periodicNow=false,presetTargets=null){
  if(!baseAlive(0)||!baseAlive(1))return;
  // Rolled gear attributes use percentage or flat values from the feature tier.
  const roll=sk.gearRoll, gearAttr=[101,102,103,104].includes(Number(d.effect_id));
  if(roll && gearAttr) d={...d,constant_param:Math.round(roll.value*(roll.percent?1000000:100)),intel_param:0};
  if(depth>4){unsupported.add(`${sk.id}:effect-depth:${d.detail_id}`);return;}
  const condition=require('./battle-conditions').allows(src,sk,d,sides);
  if(!condition.known){unsupported.add(`${sk.id}:condition:${d.detail_id}`);return;}
  if(!condition.enabled)return;
  const eid=Number(d.effect_id),level=Math.max(1,Math.min(10,sk.level||1));
  const p0=Number(d.prob_init_param)||0,p1=Number(d.prob_max_param)||p0;
  const baseProb=(p0+(p1-p0)*(level-1)/9)/100;
  const initialRatio=d.init_effect_ratio==null?100:Number(d.init_effect_ratio);
  const ratio=initialRatio+(100-initialRatio)*(level-1)/9;
  const flagOnly=[77,128,190,193,194,207,220,511,514,515,544,571,581,591,592,594,711,713,714,744,761,771].includes(eid);
  const isAttr=!!ATTR[eid];
  const encoded=(!!sk.gearRoll?.percent && [101,102,103,104].includes(eid))||Math.abs(Number(d.constant_param))>=1000000||Math.abs(Number(d.intel_param))>=1000000;
  if(!flagOnly&&!isAttr&&(encoded||(eid===111))){unsupported.add(`${sk.id}:encoded-value:${d.detail_id}`);return;}
  const attrSrc=ATTR_SRC[Number(d.attri_type)]||'int';
  const delay=Math.max(0,Number(d.delay_round)||0);
  const duration=Math.max(1,Number(d.available_round)||Number(sk.troopDuration)||(Number(sk.id)>=296000&&Number(sk.id)<297000?10:1));
  let from=Math.max(1,round)+delay,until=from+duration-1;
  if(periodicNow){from=Math.max(1,round);until=from;}
  // 愈战愈勇/步步为营/深谋远虑等：准备阶段先挂 1 层，之后每回合开始额外叠加 1 层（数值累加，不互相覆盖）。
  if(eid===151&&Number(d.calc_pos)===31){
   const ref=DETAIL_INDEX[String(d.effect_param)];
   if(ref&&Number(ref.skillId)===Number(sk.id)&&ROUND_STACK_EIDS.has(Number(ref.effect_id))){
    if(!fireNow&&!periodicNow){periodic.push({from,until,src,sk,d,depth,cache,targets:[src]});return;}
    if(periodicNow){
     const refSk={...api.skillById(ref.skillId,level),level};
     effect(src,refSk,{...ref,_stackAdd:true},depth+1,cache,true,false,(presetTargets||[src]).filter(nowAlive));
     return;
    }
   }
  }
  // 描述「每回合…几率」的指挥效果：战前只登记窗口，每回合开始独立判定一次（触发后只持续本回合）
  if(!fireNow&&PERIODIC[String(d.detail_id)]&&['command','formation','passive'].includes(sk.type)){periodic.push({from,until,src,sk,d,depth,cache,targets:eid===752?select(src,sk,d,{}):null});return;}
  // 延迟生效的即时类效果（伤害/治疗/子技能）排到对应回合开始执行
  const immediate=eid===301||eid===302||eid===307||eid===512||eid===513||((eid===401||eid===402)&&Number(d.available_round)<=0)||eid===121||eid===122||eid===123;
  if(delay>0&&immediate&&!fireNow){pending.push({due:from,src,sk,d,depth,cache});return;}
  const c=Number(d.constant_param)||0,ip=Number(d.intel_param)||0;
  let featureScale=1;
  if(Number(sk.id)>=296000&&Number(sk.id)<297000){
   const equipped=(src.abilities||[]).filter(a=>Number(a.slot)<3);
   if(Number(d.precondition)===22)featureScale=equipped.filter(a=>a.type==='command').length;
   if(Number(d.precondition)===33)featureScale=equipped.filter(a=>a.type!=='active'&&a.type!=='none').length;
  }
  if(!featureScale)return;
  const doneSides=new Set();
  // 持节镇西：持续伤害在释放瞬间即进行伤害判定并叠谋略（按叠后谋略计算本次 DOT 伤害率）；正式回合跳伤不再触发。
  if(DOT.has(eid)&&!fireNow&&!periodicNow){
   const n=Math.max(1,Number(d.attack_max)||1);
   for(let k=0;k<n;k++)chijieGain(src,'int');
  }
  // 普通效果：百分点与固定值的百分之一百分点编码分别处理，属性项按 属性/200 缩放
  // （例：落雷 c=40 i=270，谋略80 → 40+270*80/200=148，1级50% → 74%，与官方描述一致）
  const amount=flagOnly?0:(c+ip*stat(src,attrSrc)/200);
  const coef=(fixedHundredths(eid,c,ip)?c/100:amount)/100*ratio/100;
  for(const target of (presetTargets?presetTargets.filter(nowAlive):select(src,sk,d,cache))){
   if(target.troopNoCommand&&(sk.type==='command'||sk.commandOrigin)){event(target,sk,'immune',{target:target.id,caster:src.id});continue;}
   if(!baseAlive(0)||!baseAlive(1))break;
   // 率尔方雅先对选中的武将造成伤害，增伤和后续攻击只作用于友军。
   if(sk.id===200273&&Number(d.attack_type)===113&&eid!==301&&target.side!==src.side)continue;
   if(!require('./battle-conditions').allowsTarget(src,target,sk,d,sides))continue;
   // lock_flag 是战法配置里的前置标记（例如落雷第二段 20012613 需要目标带 200870，
   // 安抚军心额外自愈需要 200875）。以前只硬编码了 200875，落雷两段都会独立选中，
   // 于是同一个战法看起来同时打了两个目标。
   const lock=Number(d.lock_flag)||0;
   if(lock&&!target.conditions.some(x=>liveState(x)&&(Number(x.skillId)===lock||Number(x.detailId)===lock||Number(x.eid)===lock)))continue;
   const prob=baseProb>0&&baseProb<1 ? moraleRules.probability(baseProb,sides[src.side].morale) : baseProb;
   if(!(eid===401&&Number(d.available_round)>0)&&!chance(prob)){if(prob>0&&prob<1&&!EFFECT_MISS_SKIP.has(eid))event(src,null,'effectMiss',{target:target.id,eid,skillId:Number(sk.reportId)||Number(sk.id)||0,prob:Math.round(prob*1000)/10});continue;}
   const state={eid,detailId:d.detail_id,skillId:sk.id,reportId:sk.reportId||sk.id,skillType:sk.type,source:src,from,until,value:coef,negative:src.side!==target.side,...(sk.troopGate?{troopGate:sk.troopGate}:{}),
     ...(Number(sk.id)>=296000&&Number(sk.id)<297000&&[251,261,262].includes(eid)?{damageTag:Number(d.effect_param)}:{})};
   if(eid===106||eid===206||eid===171||eid===181||eid===581){
    const dist=Math.round((c+ip*stat(src,attrSrc)/20000)*ratio/100);
    put(target,{...state,value:Math.max(0,dist)});
    event(src,sk,'buff',{target:target.id,eid,value:Math.max(0,dist),until});
   }
   else if(isAttr){
    const attr=ATTR[eid],sign=eid>=200?-1:1;
    if(encoded){
     // 编码值：1e6=100%，受属性部分按 属性/200 缩放（例：魏武之世 11400000+9000000*80/200=15000000 → 15%）
     const pct=((c+ip*stat(src,attrSrc)/200)/1e6)*(ratio/100)/100*featureScale;
     juxianAttr(target,eid);
     const before=stat(target,attr);
     put(target,{...state,attr,value:sign*Math.max(0,pct)});
     const after=stat(target,attr);
     event(src,sk,'attribute',{target:target.id,eid,attr,amount:sign*pct*100,unit:'percent',before,after,value:after,until});
    }else{
     // 普通值：flat 属性点，c/100 为点数，受属性部分按 属性/20000 缩放（例：天下无双 4500 → 45 点）
     // 固定点数：c 是「点×100」，intel_param 项已是点数（例：衣带密诏 1000+2200×80/20000 → 10+8.8=18.8 点，1级50% → 9.4）
     const points=(c/100+ip*stat(src,attrSrc)/20000)*(ratio/100)*featureScale;
     const newValue=sign*Math.max(0,points);
     juxianAttr(target,eid);
     const before=stat(target,attr);
     // 云梯/毁墙等指挥攻城加成同属「提高攻城」效果：数值替换，只保留最高值。
     // 同类指挥攻城效果已有更强/同值时，后释放的弱者直接失效（不再覆盖强者，也不出战报属性行）。
     if(eid===105&&sk.type==='command'){
      const live=target.conditions.filter(x=>x.eid===105&&x.attr==='siege'&&x.flat&&liveState(x)&&
       (x.skillType||RULES[String(x.skillId)]?.type)==='command'&&(Number(x.value)>=0)===(newValue>=0));
      const best=live.reduce((m,x)=>Math.max(m,Math.abs(Number(x.value)||0)),0);
      if(Math.abs(newValue)<=best+1e-9)continue;
      if(live.length)target.conditions=target.conditions.filter(x=>!live.includes(x));
     }
     put(target,{...state,attr,flat:true,value:newValue});
     const after=stat(target,attr);
     event(src,sk,'attribute',{target:target.id,eid,attr,amount:sign*points,unit:'flat',before,after,value:after,until});
    }
   }else if(eid===301||eid===302||eid===307){
    // 自擅江表(200283)：叠层只作用于「此策略攻击」(302)，不影响对友军的 301 攻击。
    // 及锋而试(200979)：每次发动后伤害率累加 40%（只作用于本战法攻击）。
    // 白衣渡江(200648)：效果结束后的策略攻击无视规避。
    const zs=Number(sk.id)===200283&&eid===302?zishan.get(src):null;
    const jf=Number(sk.id)===200979&&eid===301?jifeng.get(src):null;
    damage(src,target,coef+(zs?zs.bonus:0)+(jf?jf.bonus:0),eid!==301,sk,false,0,false,eid,Number(sk.id)===200648);
   }
   else if(eid===151||eid===153){
    const ref=DETAIL_INDEX[String(d.effect_param)];
    if(!ref){unsupported.add(`${sk.id}:151:${d.effect_param}`);return;}
    if(Number(d.attack_type)>=97){unsupported.add(`${sk.id}:151-trigger:${d.detail_id}`);return;}
    const refEid=Number(ref.effect_id);
    if(DOT.has(refEid)){
      const times=(Number(d.constant_param)>=1&&Number(d.constant_param)<=5)?Number(d.constant_param):1;
      for(let k=0;k<times;k++)for(const t2 of select(src,sk,d,cache)){
        if(!t2.conditions.some(x=>x.eid===refEid&&x.skillId===ref.skillId&&liveState(x)))continue;
        const lv=Math.max(1,Math.min(10,sk.level||1)),ir=ref.init_effect_ratio==null?100:Number(ref.init_effect_ratio),rr=ir+(100-ir)*(lv-1)/9;
        damage(src,t2,calcCoef(ref,src,rr),refEid!==303,api.skillById(ref.skillId,lv),false,0,true);
      }
    }else{
      const refSk={...api.skillById(ref.skillId,level),level};
      for(const t2 of select(src,sk,d,cache))effect(t2,refSk,ref,depth+1,cache);
    }
   }
   else if(eid===152){
    const ref=DETAIL_INDEX[String(d.effect_param)];
    if(sk.id===211259&&ref&&Number(ref.detail_id)===21025901){
      // 乘间击隙的叠层由主战法触发器统一清除。
    }else if(sk.id===200020&&ref&&Number(ref.effect_id)===515){
      // 匠心不竭的持续伤害单独锁定无视规避，无需保留通用状态。
    }else if(ref&&Number(ref.effect_id)===515){
      // 节镇关东/白衣渡江/帝临回光等：无视规避改按伤害实例(ignoreEvade)结算；这里照旧移除 515 标记。
      target.conditions=target.conditions.filter(x=>!(x.eid===515&&x.skillId===ref.skillId));
    }else if(ref&&Number(ref.effect_id)===77){
      const before=target.conditions.length;target.conditions=target.conditions.filter(x=>!(x.eid===77&&x.skillId===ref.skillId));
      if(before!==target.conditions.length)event(src,sk,'remove',{target:target.id,removed:before-target.conditions.length});
    }else unsupported.add(`${sk.id}:152`);
   }
   else if(eid===512){
    // 看破移除有益效果遵守战法优先级：主动/追击只能清主动、追击效果；指挥可清指挥及以下；被动清全部。
    // 官方口径（军师团/战法优先级）：主动战法施加的看破无法移除指挥、被动战法施加的有益效果（如驱逐不能驱散皇裔流离、避其锋芒）。
    const rank=sk.type==='passive'?3:sk.type==='command'?2:1;
    const pri=(t)=>({passive:3,command:2,active:1,pursuit:1}[t]||0);
    const removedEids=[];const before=target.conditions.length;target.conditions=target.conditions.filter(x=>{const keep=x.negative||pri(x.skillType)>rank;if(!keep&&removedEids.length<2&&!removedEids.includes(x.eid))removedEids.push(x.eid);return keep;});
    if(before!==target.conditions.length)event(src,sk,'dispel',{target:target.id,removed:before-target.conditions.length,eids:removedEids});
   }
   else if(eid===712){put(target,{...state,kind:'dispel'});event(src,sk,'control',{target:target.id,eid,until});}
   else if(eid===113||eid===114){
    if(doneSides.has(target.side))continue;doneSides.add(target.side);
    const pts=Math.round((c+ip*stat(src,attrSrc)/20000)*ratio/100);
    const sd=sides[target.side];sd.morale=Math.max(0,Math.min(150,(Number(sd.morale) || 0)+(eid===113?1:-1)*pts));
    sd.moraleFactor=moraleDamageFactor(sd.morale);
    event(src,sk,'morale',{target:target.id,side:target.side,delta:(eid===113?1:-1)*pts,morale:sd.morale});
   }
   else if(eid===513){
    // 官方口径：主动战法只能移除主动/追击战法施加的有害效果，指挥、被动施加的负面不可移除。
    const rank=sk.type==='passive'?3:sk.type==='command'?2:1;
    const pri=(t)=>({passive:3,command:2,active:1,pursuit:1}[t]||0);
    const removedEids=[];const before=target.conditions.length;target.conditions=target.conditions.filter(x=>{const keep=!x.negative||pri(x.skillType)>rank;if(!keep&&removedEids.length<2&&!removedEids.includes(x.eid))removedEids.push(x.eid);return keep;});
    if(before!==target.conditions.length)event(src,sk,'cleanse',{target:target.id,removed:before-target.conditions.length,eids:removedEids});
   }
   else if(eid===714&&!Number(d.available_round)&&Number(d.available_hit)>1){
    // 孙权九锡黄龙：官方为「免疫接下来受到的 2 次伤害」，无回合限制，一直生效到被消耗完。
    // 旧实现按 available_round=0 折算成「本回合有效」，规避在释放当回合结束就消失，等于从未生效。
    put(target,{...state,value:1,hits:Number(d.available_hit),until:Math.max(until,8)});
    event(src,sk,'buff',{target:target.id,eid,value:Number(d.available_hit),until:8});
   }
   else if(DOT.has(eid)){
    // 匠心不竭在指挥阶段确定每种伤害，之后不随施法者兵力和增减伤变化。
    const locked=sk.id===200020;
    // 战斗中释放的 DOT 从下一回合开始跳；准备回合释放的从第 1 回合开始。
    // 之前 from=当前回合、until=from+持续-1，持续 1 回合的燃烧会少跳一次或被提前清掉。
    const dotStart=round>0?round+1:Math.max(1,from);
    const dotUntil=dotStart+Math.max(1,Number(d.available_round)||1)-1;
    let lockedDamage=0,lockedCalc=null;
    if(locked){lockedDamage=rawDamage(src,target,coef,eid!==303,sk,false,0,true);lockedCalc=LAST_CALC;}
    put(target,{...state,kind:'dot',magic:eid!==303,locked,from:dotStart,until:dotUntil,nextTick:dotStart,
      ...(Number(sk.id)===200607||Number(sk.id)===200040?{ignoreEvade:true}:{}),...(locked?{lockedDamage,lockedCalc}:{})});
   }
   else if(eid===515&&sk.id===200020){}
   else if(CONTROL[eid]){if(put(target,{...state,kind:CONTROL[eid]}))event(src,sk,'control',{target:target.id,eid,until,rate:prob*100});}
   else if(eid===401||eid===402){
    if(Number(d.available_round)>0){
     if(eid===401)put(target,{...state,aidChance:baseProb,aidLevel:level,
      aidPower:src.troops*coef*(1+value(src,271))});
     else put(target,state);
    }else if(eid===402&&Number(d.available_hit)>1){
     // 休整「每回合恢复一定兵力，持续N回合」：available_round=0 但 available_hit=N（奋不顾身/养精蓄锐/中郎尽瘁）。
     // 旧实现当一次性治疗，只回了 1 次，丢掉后续回合的恢复。
     until=Math.max(1,round)+Number(d.available_hit)-1;
     put(target,{...state,hits:Number(d.available_hit),until});
    }else heal(src,target,coef,sk);
   }
   else if(eid===207&&states(target,220).length){event(src,sk,'immune',{target:target.id,eid:207});}
   else if([251,261,262,421,422,423,424,561,77,82,83,128,131,141,161,190,193,194,207,220,231,571,581,271,281,321,322,323,324,325,331,332,333,334,335,341,342,343,344,345,351,352,353,354,355,504,511,514,515,521,522,523,524,525,526,527,528,531,532,533,534,542,544,545,551,591,592,594,711,713,714,744,761,771].includes(eid)){
    // 威震河朔(200947/200284)的 231「发动率降低」官方口径是每发动一次再降 10%（战斗内累加），
    // 旧实现按同一状态覆盖，第一次发动后发动率就固定不再下降。
    let val=amount?coef:1;
    if(eid===231&&amount){
     const prev=target.conditions.find(x=>x.eid===231&&Number(x.skillId)===Number(sk.id));
     if(prev&&prev.value>0)val=prev.value+coef;
    }else if(d._stackAdd&&amount){
     const prev=target.conditions.find(x=>x.eid===eid&&Number(x.skillId)===Number(sk.id)&&Number(x.detailId)===Number(d.detail_id)&&liveState(x));
     if(prev&&prev.value>0)val=prev.value+coef;
    }
    if(put(target,{...state,value:val}))event(src,sk,'buff',{target:target.id,eid,value:val,until});
   }else if(eid===121&&sk.id===296335){
    target.troopNoCommand=true;event(src,sk,'buff',{target:target.id,eid,until});
   }else if(eid===121||eid===122||eid===123){
    const child=Number(d.constant_param);if(depth<3&&RULES[String(child)])cast(target,{...api.skillById(child,level),level,...(sk.type==='command'||sk.commandOrigin?{commandOrigin:true}:{}),...(require('./battle-conditions').troopDamageGate(sk,d.condition)?{type:sk.type,troopDuration:d.available_round}:{}),reportId:sk.reportId||sk.id,troopGate:sk.troopGate||(require('./battle-conditions').troopDamageGate(sk,d.condition)?Number(d.condition):0)},true,depth+1);
    else unsupported.add(`${sk.id}:${eid}`);
   }else if((Number(sk.id)===200283||Number(sk.id)===200979)&&(eid===125||eid===112||eid===151)){
    // 自擅江表：125 傀儡/112 数值变化/151 触发效果由 cast() 统一结算叠层（每次发动后伤害率增加）。
   }else unsupported.add(`${sk.id}:${eid}`);
  }
 }
 // 众谋不懈(200800)：官方口径 = 每当自身「试图发动」主动/追击战法前，判定一次 40%，
 // 命中才对距离 5 以内敌军单体发动一次策略攻击（97%→194%，受谋略影响）。
 // 战前只登记监听，不产生任何伤害：旧实现把 200800/210800/211800 当「指挥」在准备回合直接
 // cast，且 200800 两条 detail 各跑一次 → 开局瞬间判定两次、可能直接掉两段血。
 function zhongmouTry(h,kind){
  const t=zhongmou.get(h);if(!t||!nowAlive(h))return;
  const ds=(RULES['200800']||{}).details||[];if(!ds.length)return;
  // 两条 detail 按 calc_pos 区分：31111=主动、31161=追击；每次「试图发动」只走一条，
  // 30% 概率本身写在子战法 210800 的 prob_init_param=40 里，由 effect 统一判定。
  const d=(kind==='pursuit'
   ?(ds.find(x=>Number(x.calc_pos)===31161)||ds[ds.length-1])
   :(ds.find(x=>Number(x.calc_pos)===31111)||ds[0]));
  effect(h,t.skill,d,1,{});
 }
 function causesDamage(id,seen=new Set()){
  if(seen.has(Number(id)))return false;
  seen.add(Number(id));
  return (RULES[String(id)]?.details||[]).some(d=>
   [301,302,303,304,305,306,307].includes(Number(d.effect_id))||
   ([122,123].includes(Number(d.effect_id))&&causesDamage(d.constant_param,seen)));
 }
 // 持节镇西：给被锁定的友军叠对应属性；二类指挥，卫瓘阵亡后不再生效/刷新。
 function chijieGain(ally,key){
  if(!ally||!nowAlive(ally))return;
  for(const [owner,cj] of chijie){
   if(!nowAlive(owner)||ally===owner||!cj.targets.includes(ally))continue;
   const per=Number(cj[key])||0;if(per<=0)continue;
   const eid=key==='atk'?101:key==='int'?103:102;
   const detailId=key==='atk'?21398901:key==='int'?21498901:21598901;
   const at=Math.max(1,round);
   let c=ally.conditions.find(x=>x.eid===eid&&Number(x.skillId)===200989&&x.from===at&&x.until>=at);
   if(!c){
    ally.conditions=ally.conditions.filter(x=>!(x.eid===eid&&Number(x.skillId)===200989));
    c={eid,detailId,skillId:200989,reportId:200989,skillType:'command',source:owner,from:at,until:at,value:per,layers:1,attr:key,flat:true,negative:false};
    ally.conditions.push(c);
   }else{
    if((c.layers||1)>=4)continue;
    c.layers=(c.layers||1)+1;c.value=per*c.layers;
   }
   const after=stat(ally,key);
   event(owner,cj.skill,'attribute',{target:ally.id,eid,attr:key,amount:c.value,unit:'flat',before:Math.max(0,after-c.value),after,value:after,until:c.until});
  }
 }
 // 伤害计算前触发：出手方先叠攻击/谋略，承受方再叠防御（提升参与本次伤害结算）。
 // 持续伤害 tick 不触发（只有指挥阶段/战法释放时的伤害判定才触发）。
 function chijieBeforeDamage(src,target,magic,dot){
  if(dot)return;
  chijieGain(src,magic?'int':'atk');
  chijieGain(target,'def');
 }
 // 势无虚动：每次「试图发动追击战法」叠一层；最多3层。
 function shiwuTrigger(h){
  const sw=shiwu.get(h);if(!sw||!nowAlive(h))return;
  sw.stacks=Math.min(3,(sw.stacks||0)+1);
  event(h,sw.skill,'cast');
  const add=(eid,value,detailId)=>{
   const old=h.conditions.find(c=>c.eid===eid&&Number(c.skillId)===200949);
   const st={eid,detailId,skillId:200949,reportId:200949,skillType:'passive',source:h,from:round,until:99,value,negative:false};
   if(old)Object.assign(old,st);else h.conditions.push(st);
   event(h,sw.skill,'buff',{target:h.id,eid,value,until:99});
  };
  add(515,1,21094901);
  add(325,0.4*sw.stacks,21094902);
 }
 function shiwuConsume(h,sk){
  const sw=shiwu.get(h);if(!sw)return;
  const before=h.conditions.length;
  h.conditions=h.conditions.filter(c=>!(Number(c.skillId)===200949&&(c.eid===515||((sk&&sk.type==='pursuit')&&c.eid===325))));
  if(h.conditions.length!==before){
   if(sk&&sk.type==='pursuit'&&sw.stacks>0){
    sw.stacks=0;event(h,sw.skill,'consume',{target:h.id,eid:325,stacks:0});
   }
  }
 }
 function cast(h,sk,forced=false,depth=0){
  if(!baseAlive(0)||!baseAlive(1)||!nowAlive(h))return;
  const rule=RULES[String(sk.id)];if(!rule){unsupported.add(`${sk.id}:missing`);return;}
  // 上阵武将的 skills 只有 id/level/slot，distance/prepare/type 在规则表里；
  // 不合并会出现落雷距离=1、只能打前排，准备回合/被动类型也判错。
  sk={...api.skillById(sk.id,sk.level||1),...sk,id:Number(sk.id),type:sk.type||rule.type,
    distance:Number(sk.distance)||Number(rule.distance)||1,prepare:Number.isFinite(Number(sk.prepare))?Number(sk.prepare):Number(rule.prepare)||0};
  // 舍身卫主(200993)：被动。官方是「受伤时反击 + 前3回合承担友军攻击伤害」，不走普攻后子技能，
  // 改由 hit()/damage() 的受伤钩子结算；准备回合仅登记被动生效。
  if(Number(sk.id)===200993){if(depth===0)event(h,sk,'cast');return;}
  if(Number(sk.id)===200930){if(depth===0){event(h,sk,'cast');qibing.set(h,{skill:sk,stacks:0});}return;}
  if(Number(sk.id)===201008){if(depth===0){event(h,sk,'cast');youdi.set(h,{skill:sk,round:0});}return;}
  if(Number(sk.id)===201001){if(depth===0)event(h,sk,'cast');return;}
  if(Number(sk.id)===200991){if(depth===0&&h.pos!=='base'){event(h,sk,'cast');qianmou.set(h,{skill:sk});}return;}
  if(Number(sk.id)===200282){if(depth===0){event(h,sk,'cast');qixu.set(h,{skill:sk});}return;}
  if(Number(sk.id)===200257){if(depth===0){event(h,sk,'cast');shenshi.set(h,{skill:sk});}return;}
  if(Number(sk.id)===200269){if(depth===0){event(h,sk,'cast');juxian.set(h,{skill:sk});}return;}
  if(Number(sk.id)===200264){if(depth===0){event(h,sk,'cast');pibing.set(h,{skill:sk});}return;}
  if(Number(sk.id)===200828){if(depth===0){event(h,sk,'cast');nanzhi.set(h,{skill:sk});}return;}
  if(Number(sk.id)===200915){if(depth===0){event(h,sk,'cast');tongjun.set(h,{skill:sk});}return;}
  if(Number(sk.id)===200961){if(depth===0){event(h,sk,'cast');fuxian.set(h,{skill:sk,stacks:0});}return;}
  if(Number(sk.id)===200966){if(depth===0){event(h,sk,'cast');jinyan.set(h,{skill:sk,fired:false,chosen:[],count:2});}return;}
  if(Number(sk.id)===200270){if(depth===0){event(h,sk,'cast');tianzi.set(h,{skill:sk,mark:null,hits:0,used:new Map(),done:false});}return;}
  if(Number(sk.id)===200950){if(depth===0){event(h,sk,'cast');qibu.set(h,{skill:sk,count:0});}return;}
  if(Number(sk.id)===200983){if(depth===0){event(h,sk,'cast');yunchou.set(h,{skill:sk});}return;}
  if(Number(sk.id)===200687||Number(sk.id)===300113){if(depth===0){event(h,sk,'cast');registerShiji(h,sk);}return;}
  // 百战无怯(200252)：被动。官方是「位于中军/前锋时战斗开始 3 层减伤 + 造成伤害叠层 + 掉层回血」，
  // 旧实现只跑出固定 10% 减伤（子技能 211252 按 1 级折算、层数/回血/掉层全缺失），改由 baizhan 钩子结算。
  if(Number(sk.id)===200252){
   if(depth===0){
    event(h,sk,'cast');
    if(h.pos==='front'||h.pos==='middle'){baizhan.set(h,{skill:sk,stacks:3});baizhanSet(h);baizhanEmit(h,baizhan.get(h));}
   }
   return;
  }
  if(!forced&&!depth&&(sk.type==='active'||sk.type==='pursuit')){zhongmouTry(h,sk.type);if(qibu.size)qibuTrigger(h);if(sk.type==='active'&&yunchou.size)yunchouTry(h);}
  // 势无虚动：被动只登记，不占准备回合主动施法；实际由追击尝试触发。
  if(Number(sk.id)===200949){if(depth===0&&!shiwu.has(h))shiwu.set(h,{skill:sk,stacks:0});return;}
  if(!baseAlive(0)||!baseAlive(1))return;
  const ling=lingwu.get(h);
  if(!forced&&!depth&&sk.type==='active'&&ling){
   ling.stacks=Math.min(4,ling.stacks+1);
   event(h,ling.skill,'stack',{target:h.id,eid:322,value:ling.stacks});
  }
  let castRate=100;
  if(!forced&&(sk.type==='active'||sk.type==='pursuit')){
   // 被动/指挥/阵法本身不掷发动率；它们的 122 子技能发动率在注册时单独保存。
   let probability=moraleRules.probability(Number(sk.prob)||0,sides[h.side].morale);
   probability*=1+value(h,131);
   probability=Math.min(1,probability+value(h,141));
   if(ling&&sk.type==='active'&&[1,3,5,7].includes(round)&&causesDamage(sk.id))
    probability=Math.min(1,probability+ling.rate);
   // 231「发动率降低」目前只有威震河朔(200947/200284)在用，作用范围是本战法自身
   // （官方：此战法每发动一次其发动率降低10%），不能顺带压低同队其它主动/追击战法。
   const ownPen=states(h,231).filter(x=>Number(x.skillId)===Number(sk.id)).reduce((n,x)=>n+(x.value||0),0);
   probability=Math.max(0,probability-ownPen);
   castRate=probability*100;
   if(!chance(probability)){event(h,sk,'fail',{rate:castRate});return;}
  }
  if(!forced&&!depth&&sk.type==='active'&&jinyan.size)jinyanMark(h,sk);
  // 兵种特性中按受伤或恢复事件触发的效果在实际事件中处理。
  if([296107,296311,296312].includes(Number(sk.id)))return;
  if(Number(sk.id)===210261){if(round>0){const st=shengdi.get(h);if(st)st.times=Math.min(4,st.times+1);}return;}
  if(Number(sk.id)===200261){const d402=(rule.details||[]).find(d=>Number(d.effect_id)===402);if(d402)shengdi.set(h,{skill:sk,detail:d402,times:1});}
  let prepRounds=Math.max(0,Number(rule.prepare)-Math.round(value(h,581)));
  const sheng=shengbing.get(h);
  if(!forced&&sk.type==='active'&&Number(sk.slot)===0&&prepRounds>0&&sheng&&chance(sheng.skip)){
   prepRounds--;event(h,sheng.skill,'consume',{target:h.id,eid:581});
  }
  if(!forced&&sk.type==='active'&&prepRounds>0){h.preparing[sk.slot]={skill:sk,due:round+prepRounds};event(h,sk,'prepare',{due:round+prepRounds,rate:castRate});return;}
  if(sk.id===200800){zhongmou.set(h,{skill:sk});return;}
  event(h,sk,'cast',forced?{}:{rate:castRate});
  // 驱虎吞狼(200024)：若已有目标处于围困状态，则使敌军单体陷入暴走 1 回合。
  if(Number(sk.id)===200024&&depth===0&&baseAlive(0)&&baseAlive(1)){
   const foes=living(1-h.side);
   if(foes.length&&foes.some(t=>states(t,207).length)){
    const t=foes[Math.floor(Math.random()*foes.length)],at=Math.max(1,round);
    put(t,{eid:503,detailId:20002414,skillId:200024,reportId:200024,skillType:sk.type,source:h,from:at,until:at,value:1,negative:true,kind:'berserk'});
    event(h,sk,'control',{target:t.id,eid:503,until:at,rate:100});
   }
  }
  if(Number(sk.id)===200296){
   const ds=rule.details||[],byId=id=>ds.find(d=>Number(d.detail_id)===id);
   const upConv=[20029621,20029622,20029623,20029624,20029625].map(byId).filter(Boolean);
   const lowConv=[20029631,20029632,20029633,20029634,20029635].map(byId).filter(Boolean);
   const dAmp=byId(20029601),dUp=byId(20029602),dLow=byId(20029603);
   lianwei.set(h,{skill:sk,baseAmp:dAmp?skillCoef(dAmp,h,sk):0,
    up0:dUp?skillCoef(dUp,h,sk):1,low0:dLow?skillCoef(dLow,h,sk):0.8,
    convUp:upConv.map(d=>skillCoef(d,h,sk)),convLow:lowConv.map(d=>skillCoef(d,h,sk))});
  }
  if(sk.id===200251){lihuoFenzhou(h,sk);if(depth===0)notifyAction(h,sk.type);return;}
  if(sk.id===200280){
   const step=RULES['210280'].details[0],rate=RULES['211280'].details[0];
   lingwu.set(h,{skill:sk,stacks:0,step:skillCoef(step,h,sk),rate:skillCoef(rate,h,sk),used:false});
   return;
  }
  if(sk.id===200259){
   chujian.set(h,{skill:sk,stacks:0,step:skillCoef(RULES['210259'].details[0],h,sk)});
   return;
  }
  if(sk.id===200754){
   const lv=Math.max(1,Math.min(10,sk.level||1)),d=RULES['211754'].details[0];
   const skip=((Number(d.prob_init_param)||0)+((Number(d.prob_max_param)||0)-(Number(d.prob_init_param)||0))*(lv-1)/9)/100;
   shengbing.set(h,{skill:sk,stacks:0,step:skillCoef(RULES['212754'].details[0],h,sk),skip,used:false});
   return;
  }
  if(sk.id===200985){
   // 谋议宏图：不打静态 buff，改为登记后每回合开始递减刷新
   const ds=rule.details||[];const d522=ds.find(d=>Number(d.effect_id)===522),d524=ds.find(d=>Number(d.effect_id)===524),d113=ds.find(d=>Number(d.effect_id)===113);
   mouyi.set(h,{skill:sk,d522,d524,d113});
   if(d522){const v=skillCoef(d522,h,sk);for(const t of living(h.side)){event(h,sk,'buff',{target:t.id,eid:522,value:v,until:8});if(d524)event(h,sk,'buff',{target:t.id,eid:524,value:v,until:8});}}
   return;
  }
  if(sk.id===200989){
   // 持节镇西：指挥阶段锁定友军2目标（不含卫瓘自己），并按施放瞬间卫瓘属性锁定每层加成数值。
   if(depth===0){
    const first=(rule.details||[])[0];
    const targets=first?select(h,sk,first,{}).filter(t=>t!==h):[];
    const lv=Math.max(1,Math.min(10,sk.level||1));
    const layer=childId=>{
     const dd=(RULES[String(childId)]?.details||[])[0];if(!dd)return 0;
     const ir=dd.init_effect_ratio==null?100:Number(dd.init_effect_ratio),rr=ir+(100-ir)*(lv-1)/9;
     const skAttr=ATTR_SRC[Number(dd.attri_type)]||'int';
     return (Number(dd.constant_param||0)/100+Number(dd.intel_param||0)*stat(h,skAttr)/20000)*(rr/100);
    };
    if(targets.length)chijie.set(h,{skill:sk,targets,atk:layer(213989),int:layer(214989),def:layer(215989)});
   }
   return;
  }
  // 皇裔流离的急救次数及概率成长在实际恢复时处理。
  if(sk.id===210016||sk.id===211016)return;
  if(sk.id===200262){
   const lv=Math.max(1,Math.min(10,sk.level||1));
   for(const d of rule.details||[])if(Number(d.effect_id)===122&&Number(d.constant_param))cast(h,{...api.skillById(Number(d.constant_param),lv),level:lv},true,1);
   return;
  }
  if(sk.id===210262||sk.id===211262){
   const yx={id:Number(sk.id),name:api.skillById(sk.id).name||'玉玺',level:Math.max(1,Math.min(10,sk.level||1))};
   const yuxi=yuxiBySide.get(h.side)||{pool:0};yuxi.owner=h;yuxiBySide.set(h.side,yuxi);
   if(sk.id===210262){
    const d407=(rule.details||[]).find(d=>Number(d.effect_id)===407);
    if(d407){yuxi.absorbRatio=skillCoef(d407,h,yx);yuxi.absorbSk=yx;for(const t of living(h.side))event(h,yx,'buff',{target:t.id,eid:407,value:yuxi.absorbRatio,until:9});}
   }else{
    const ds=rule.details||[];const dr=ds.find(d=>Number(d.effect_id)===408),di=ds.find(d=>Number(d.effect_id)===112);
    yuxi.dmgSk=yx;
    if(dr&&yuxi.ratio0==null){yuxi.ratio0=(Number(dr.constant_param)||50)/100;yuxi.ratio=yuxi.ratio0;yuxi.incStep=di?((Number(di.constant_param)||0)/100):0;yuxi.incMax=di?Math.max(0,Number(di.available_round)||0):0;}
   }
   return;
  }
  if(sk.id===200255){
   yangsha.set(h,{skill:sk,progress:0,layers:0});
   const amp=rule.details.find(d=>Number(d.effect_id)===321);
   if(amp)effect(h,sk,amp);
   return;
  }
  if(sk.id===200865){
   const details=RULES['210865'].details;
   fushu.set(h,{skill:sk,attack:details.find(d=>Number(d.effect_id)===321),
    defense:details.find(d=>Number(d.effect_id)===522),out:[],in:[]});
   return;
  }
  const used=new Set();
  const trackActive=depth===0&&sk.type==='active';
  if(trackActive)activeCasting.add(h);
  // 被动/指挥的 122 子技能延迟到「普攻后」或「每回合开始」结算；
  // 同一战法的普通 321/533 等常驻增益仍按原逻辑在准备回合登记。
  let deferredChildren=false;
  if(!depth&&(sk.type==='passive'||sk.type==='command')){
   for(const d of rule.details||[])if(Number(d.effect_id)===122 &&
     !require('./battle-conditions').troopDamageGate(sk,d.condition) && registerDeferredChild(h,sk,d))deferredChildren=true;
  }
  for(const d of rule.details||[])if(!require('./battle-conditions').allows(h,sk,d,sides).known)unsupported.add(`${sk.id}:condition:${d.detail_id}`);
  const selectionCache={};
  for(const d of require('./battle-conditions').choose(h,sk,rule.details||[],sides)){if(used.has(d.detail_id))continue;used.add(d.detail_id);if(deferredChildren&&Number(d.effect_id)===122)continue;if(Number(sk.id)===200261&&Number(d.effect_id)===402)continue;effect(h,sk,d,depth,selectionCache);}
  if(Number(sk.id)===200283&&depth===0){
   const inc=(rule.details||[]).find(d=>Number(d.effect_id)===112);
   if(inc){const st=zishan.get(h)||{bonus:0};st.bonus+=skillCoef(inc,h,sk);zishan.set(h,st);}
  }
  if(Number(sk.id)===200979&&depth===0){
   const inc=(rule.details||[]).find(d=>Number(d.effect_id)===112);
   const st=jifeng.get(h)||{bonus:0};
   if(inc)st.bonus+=skillCoef(inc,h,sk);
   jifeng.set(h,st);
  }
  if(trackActive){
   activeCasting.delete(h);
   if(ling?.used){ling.used=false;ling.stacks=0;event(h,ling.skill,'consume',{target:h.id,eid:322});}
   if(sheng?.used){sheng.used=false;sheng.stacks=0;event(h,sheng.skill,'consume',{target:h.id,eid:322});}
   const chuj=chujian.get(h);
   if(chuj&&Number(sk.slot)===0&&baseAlive(0)&&baseAlive(1)){
    chuj.stacks=Math.min(3,chuj.stacks+1);
    event(h,chuj.skill,'stack',{target:h.id,eid:531,value:chuj.stacks});
    if(chuj.stacks===3){
     cast(h,{...api.skillById(211259,chuj.skill.level),level:chuj.skill.level,reportId:200259},true,1);
     chuj.stacks=0;event(h,chuj.skill,'consume',{target:h.id,eid:531});
    }
   }
  }
  if(depth===0&&['active','pursuit'].includes(sk.type))notifyAction(h,sk.type);
 }
 // 准备回合只比较速度，先手状态不参与排序。每名武将行动后重新比较剩余武将的速度。
 const bySpeed=(a,b)=>stat(b,'spd')-stat(a,'spd')||a.side-b.side||a.id-b.id;
 const bySlot=(a,b)=>(Number(a.slot)||0)-(Number(b.slot)||0);
 const preparationActors=all().filter(nowAlive);
 while(preparationActors.length){
  preparationActors.sort(bySpeed);
  const h=preparationActors.shift();
  if(!nowAlive(h))continue;
  for(const type of PREPARATION_TYPES)
   for(const sk of h.abilities.filter(x=>x.type===type).sort(bySlot))cast(h,sk);
 }
 for(round=1;round<=maxRounds&&baseAlive(0)&&baseAlive(1);round++){
  actionActor=null;
  sides.round=round;
  log={r:round,dmgA:0,dmgB:0,healA:0,healB:0,restA:0,restB:0,skA:[],skB:[],hitsA:[],hitsB:[],events:[],ctrl:{a:0,b:0}};
  const lossBefore=sides.map(s=>s.heroes.reduce((n,h)=>n+h.deadDecay+h.deadCollapse,0));
  for(let i=pending.length-1;i>=0;i--)if(pending[i].due<=round){const p=pending.splice(i,1)[0];effect(p.src,p.sk,p.d,p.depth,p.cache,true);}
  for(const p of periodic)if(round>=p.from&&round<=p.until)effect(p.src,p.sk,p.d,p.depth,p.cache,true,true,p.targets||null);
  // 不攻这类指挥子技能：每回合开始结算一次，不再在准备回合提前打伤害。
  for(const t of commandTicks)if(round>=t.from&&round<=t.until&&nowAlive(t.h)&&chance(t.prob==null||t.prob>=1?1:moraleRules.probability(t.prob,sides[t.h.side].morale)))cast(t.h,t.child,true,1);
  // 天子诏令(200270)：每回合开始随机敌军单体挂易伤（可叠加至战斗结束）并锁定本回合我军首次主动伤害/首次普攻。
  for(const [h,tz] of tianzi){
   if(!nowAlive(h))continue;
   const foes=living(1-h.side);if(!foes.length)continue;
   const T=foes[Math.floor(Math.random()*foes.length)],sk=tz.skill;
   tz.mark=T;tz.hits=0;tz.done=false;
   tianziAmp(h,tz,T,sk);
   put(T,{eid:77,detailId:21027012,skillId:200270,reportId:200270,skillType:'command',source:h,from:round,until:round,value:1,negative:true});
  }
  // 疲兵沮意(200264)：每回合开始为我军群体(2人)各叠加 2 层避锐（可保存、叠加）。
  for(const [h,pb] of pibing){
   if(!nowAlive(h))continue;
   const pool=living(h.side).slice();
   for(let k=0;k<2&&pool.length;k++){
    const t=pool.splice(Math.floor(Math.random()*pool.length),1)[0],br=biri.get(t)||{n:0,owner:h,skill:pb.skill};
    br.n+=2;br.owner=h;br.skill=pb.skill;biri.set(t,br);
    event(h,pb.skill,'stack',{target:t.id,eid:210,value:br.n});
   }
  }
  // 难知如阴(200828)：每2回合(1/3/5/7)使友军单体（3/5/7回合为友军全体）1回合内主动战法发动率+120%，并有几率跳过1回合准备。
  for(const [h,nz] of nanzhi){
   if(!nowAlive(h)||round%2===0||round>7)continue;
   const sk=nz.skill,lv=Math.max(1,Math.min(10,sk.level||1)),amp=skillCoef(DETAIL_INDEX['21082801'],h,sk),skipP=(37+(75-37)*(lv-1)/9)/100;
   let pool=living(h.side).filter(t=>t!==h);
   if(round===1)pool=pool.length?[pool[Math.floor(Math.random()*pool.length)]]:[];
   for(const t of pool){
    put(t,{eid:131,detailId:21082801,skillId:200828,reportId:200828,skillType:'command',source:h,from:round,until:round,value:amp,negative:false});
    event(h,sk,'buff',{target:t.id,eid:131,value:amp,until:round});
    if(chance(skipP)){
     put(t,{eid:581,detailId:21082802,skillId:200828,reportId:200828,skillType:'command',source:h,from:round,until:round,value:1,negative:false});
     event(h,sk,'buff',{target:t.id,eid:581,value:1,until:round});
    }
   }
  }
  // 统军畏慎(200915)：我军全体每回合判定：伤害提高（几率逐回合-10%）/ 无视目标防御或谋略（几率逐回合+10%），
  // 类型由自身攻击与谋略较高者决定。
  for(const [h,tj] of tongjun){
   if(!nowAlive(h))continue;
   const sk=tj.skill,lv=Math.max(1,Math.min(10,sk.level||1)),pAmp=Math.max(0,80+20*(lv-1)/9-10*(round-1))/100,pIgn=Math.min(1,0.3+0.1*(round-1));
   for(const t of living(h.side)){
    const high=stat(t,'atk')>=stat(t,'int');
    if(chance(pAmp)){
     const dd=DETAIL_INDEX[high?'21091501':'21091502'],v=skillCoef(dd,h,sk),eid=high?531:533;
     put(t,{eid,detailId:Number(dd.detail_id),skillId:200915,reportId:200915,skillType:'command',source:h,from:round,until:round,value:v,negative:false});
     event(h,sk,'buff',{target:t.id,eid,value:v,until:round});
    }
    if(chance(pIgn)){
     const v=0.3+0.3*(lv-1)/9,which=high?'atk':'int';
     t.conditions=t.conditions.filter(x=>!(Number(x.skillId)===200915&&Number(x.eid)===161&&x.which!==which));
     put(t,{eid:161,detailId:high?21091503:21091504,skillId:200915,reportId:200915,skillType:'command',source:h,from:round,until:round,value:v,negative:false,partial:true,which});
     event(h,sk,'buff',{target:t.id,eid:161,value:v,until:round});
    }
   }
  }
  // 谋议宏图：每回合开始时减伤按 1/8 递减（首回合满值、第8回合剩 1/8），并给我军全体加士气
  for(const [owner,m] of mouyi){
   const f=Math.max(0,(9-round)/8);
   for(const t of sides[owner.side].heroes){
    if(!nowAlive(t))continue;
    for(const [eid,dd] of [[522,m.d522],[524,m.d524]]){
     if(!dd)continue;
     const v=skillCoef(dd,owner,m.skill)*f;
     const st=t.conditions.find(x=>x.eid===eid&&x.skillId===m.skill.id);
     if(st){st.value=v;st.from=round;st.until=round;}
     else t.conditions.push({eid,detailId:dd.detail_id,skillId:m.skill.id,source:owner,from:round,until:round,value:v,negative:false});
    }
   }
   if(m.d113&&round<=8){
    const lv=Math.max(1,Math.min(10,m.skill.level||1)),ir=m.d113.init_effect_ratio==null?100:Number(m.d113.init_effect_ratio),rr=ir+(100-ir)*(lv-1)/9;
    const pts=Math.round((Number(m.d113.constant_param)||0)/100*rr);
    const sd=sides[owner.side],before=Number(sd.morale)||0;
    sd.morale=Math.max(0,Math.min(150,before+pts));sd.moraleFactor=moraleDamageFactor(sd.morale);
    if(sd.morale>before)event(owner,m.skill,'morale',{target:owner.id,side:owner.side,delta:sd.morale-before,morale:sd.morale});
   }
  }
  // 僭号天子·玉玺：第2回合起每回合开始时，把上回合承担总额返还给袁术（比例50%起每回合+10%），且可被玉玺再次承担（套娃）
  for(const yuxi of yuxiBySide.values()){
   if(!baseAlive(0)||!baseAlive(1))break;
   if(!yuxi.owner)continue;
   const yh=yuxi.owner;
   if(!nowAlive(yh)){yuxi.pool=0;}
   else if(round>=2){
    const inc=Math.max(0,Math.min(yuxi.incMax==null?0:yuxi.incMax,round-2));
    yuxi.ratio=yuxi.ratio0+yuxi.incStep*inc;
    const due=yuxi.pool;yuxi.pool=0;
    if(due>0){
     // 官方口径：玉玺对袁术造成的伤害＝其上一回合承担的全额，袁术只承受其中 ratio（50% 起每回合 +10%）；
     // 未承受的部分由玉玺再次承担、回流下回合池子（攻略确认"无限套娃"）。旧实现先按 ratio 打折再扣吸收率，双重打折少算。
     const total=due;
     const loss=Math.max(0,Math.round(total*yuxi.ratio));
     const again=Math.max(0,total-loss);
     yuxi.pool+=again;
     event(yh,yuxi.dmgSk||yuxi.absorbSk,'yuxiAttack',{target:yh.id,amount:total,ratio:yuxi.ratio});
     if(again>0)event(yh,yuxi.absorbSk,'absorb',{target:yh.id,absorbed:again,total:yuxi.pool,raw:total});
     if(loss>0){
      const amt=Math.min(yh.troops,loss);
      casualties.recordDamage(yh,amt);
      if(!nowAlive(yh))casualties.settleWounded(yh,'collapse');
      // 自身返伤不计入对敌输出。保留事件供战报展示，随后触发受伤急救。
      event(yh,yuxi.dmgSk||yuxi.absorbSk,'strategy',{target:yh.id,damage:amt,yuxi:true});
      if(amt>0)triggerFirstAid(yh);
     }
    }
   }
  }
  for(const h of all())h.conditions=h.conditions.filter(x=>x.until>=round);
  // 敛微穷极：从第1回合开始每回合结束降1/6（第7回合归零）；浮动区间第2~6回合逐档收敛，第6回合后固定终值。
  for(const [owner,lw] of lianwei){
   const amp=Math.max(0,lw.baseAmp*Math.max(0,1-(round-1)/6));
   const ci=Math.min(Math.max(0,round-2),Math.max(0,lw.convUp.length-1));
   const up=round<=1?lw.up0:(lw.convUp[ci]==null?lw.up0:lw.convUp[ci]);
   const low=round<=1?lw.low0:(lw.convLow[ci]==null?lw.low0:lw.convLow[ci]);
   for(const t of sides[owner.side].heroes)for(const st of t.conditions){
    if(Number(st.skillId)!==200296)continue;
    if(Number(st.eid)===533)st.value=amp;
    else if(Number(st.eid)===82)st.value=up;
    else if(Number(st.eid)===83)st.value=low;
   }
  }
  // 百战无怯：每回合开始（回合前阶段）失去 1 层叠加次数并恢复一定兵力。
  // 第 1 回合开始仍保持「战斗开始时已叠加 3 次」（3×20%=60%）；掉层从第 2 回合开始（官方战报解读：大神 661a82c7）。
  if(round>1)for(const [bh,bz] of baizhan){
   if(!nowAlive(bh)||bz.stacks<=0)continue;
   bz.stacks--;baizhanSet(bh);
   const lv=Math.max(1,Math.min(10,bz.skill.level||1));
   heal(bh,bh,1+(lv-1)/9,bz.skill);baizhanEmit(bh,bz);
  }
  // 正式回合先比较是否拥有先手，再比较速度。多个先手效果不增加优先级。
  const order=all().filter(nowAlive).sort((a,b)=>(Number(states(b,761).length>0||states(b,561).length>0)-Number(states(a,761).length>0||states(a,561).length>0))||bySpeed(a,b));
  for(const h of order){
   if(!nowAlive(h)||!baseAlive(0)||!baseAlive(1))continue;
   actionActor=h.id;
   // 在该武将行动前结算持续伤害，保留其速度带来的行动机会。
   for(const state of [...h.conditions])if(state.kind==='dot'&&Number(state.nextTick||state.from||1)<=round&&state.until>=round&&nowAlive(h)){
    const sk=api.skillById(state.skillId);
    if(state.locked)hit(state.source,h,state.lockedDamage,sk,state.magic?'strategy':'physical',{locked:true,ignoreEvade:true,calc:state.lockedCalc||null});
    else if(nowAlive(state.source)){
     const legacy261=states(h,261).filter(x=>x.damageTag==null).reduce((n,x)=>Math.max(n,x.value||0),0);
     damage(state.source,h,state.value*(1+legacy261),state.magic,sk,false,0,true,state.eid,!!state.ignoreEvade);
    }
    state.nextTick=round+1;
   }
   if(!nowAlive(h)||!baseAlive(0)||!baseAlive(1))continue;
   {const qb=qibing.get(h);if(qb)qibingStrike(h,qb);}
   {const qm=qianmou.get(h);if(qm&&round>=5)qianmouStrike(h,qm);}
   if(states(h,712).length){const before=h.conditions.length;h.conditions=h.conditions.filter(x=>x.negative);if(before!==h.conditions.length)event(h,null,'dispel',{removed:before-h.conditions.length});}
   // 胜敌益强：每回合行动时恢复 times 次兵力（恢复率受防御影响）
   {const sd=shengdi.get(h);if(sd){const coef=skillCoef(sd.detail,h,sd.skill);for(let k=0;k<sd.times;k++)heal(h,h,coef,sd.skill);}}
   if(states(h,713).length){const before=h.conditions.length;h.conditions=h.conditions.filter(c=>!c.negative);if(h.conditions.length<before)event(h,null,'cleanse',{removed:before-h.conditions.length});}
   if(has(h,'full')){event(h,null,'cannotAct');continue;}
   shijiBeforeAct(h);
   fuxianAct(h);
   jinyanAct(h);
   if(has(h,'noActive'))event(h,null,'cannotCast',{target:h.id});
   if(!has(h,'noActive'))for(const sk of h.abilities.filter(x=>x.type==='active').sort(bySlot)){
    const pendingCast=h.preparing[sk.slot];
    if(pendingCast){if(pendingCast.due<=round){delete h.preparing[sk.slot];cast(h,sk,true);}}
    else cast(h,sk);
   }
   if(!baseAlive(0)||!baseAlive(1)||has(h,'full'))continue;
   if(has(h,'noAttack'))event(h,null,'noAttack',{target:h.id});
   if(has(h,'noAttack'))continue;
   let attacks=(states(h,544).length||states(h,744).length)?2:1;
   for(let n=0;n<attacks&&nowAlive(h)&&baseAlive(0)&&baseAlive(1);n++){
    let target=null;
    const tzL=tianziLock(h);
    if(tzL){target=tzL.mark;tzL.used.set(h,round);}
    if(!target){
     let candidates=(has(h,'berserk')?all().filter(t=>t!==h&&nowAlive(t)):living(1-h.side)).filter(t=>distance(h,t)<=Math.max(1,h.range+value(h,106)-value(h,206))&&!states(t,190).length);
     const taunt=h.conditions.find(c=>c.kind==='taunt'&&liveState(c)&&nowAlive(c.source));
     if(taunt)candidates=candidates.filter(t=>t===taunt.source);
     if(!candidates.length){event(h,null,'outOfRange',{range:Math.max(1,h.range+value(h,106)-value(h,206)),targets:living(1-h.side).map(t=>({id:t.id,distance:distance(h,t)}))});continue;}
     target=states(h,128).length?candidates.slice().sort((a,b)=>distance(h,b)-distance(h,a))[0]:candidates[Math.floor(Math.random()*candidates.length)];
    }
    // 504 援护：目标被友军援护时，改打援护者
    const cover=target.conditions.find(c=>c.eid===504&&liveState(c)&&nowAlive(c.source)&&c.source!==target);
    if(cover)target=cover.source;
    h.lastTarget=target;
    const fushuState=fushu.get(h),bonus=fushuState?.out.reduce((n,v)=>n+v,0)||0;
    damage(h,target,1,false,null,true,bonus);
    if(!baseAlive(0)||!baseAlive(1))break;
    if(fushuState&&bonus){
     event(h,fushuState.skill,'consume',{target:h.id,eid:321,stacks:fushuState.out.length,value:bonus});
     fushuState.out.length=0;
    }
    notifyAction(h,'normal');
    if(qibu.size)qibuTrigger(h);
    // 火矢在普攻后引爆目标现有的每一层燃烧。
    if(nowAlive(h)&&nowAlive(target)&&states(h,251).some(st=>st.skillId===296144&&st.damageTag===305)){
     for(const burn of [...states(target,305)])if(nowAlive(target)&&nowAlive(burn.source)){
      damage(burn.source,target,burn.value,true,api.skillById(burn.skillId),false,0,true,305);
     }
    }
    const sand=yangsha.get(h);
    if(sand&&sand.layers>=4){
     sand.layers-=4;attacks++;
     event(h,sand.skill,'stack',{target:h.id,eid:210,value:sand.layers});
    }
    // 火兽冲锋/三军齐出：普攻后按子技能发动率触发，而不是准备回合直接结算。
    if(nowAlive(h))for(const proc of passiveProcs.get(h)||[]){
     // 火兽冲锋/三军齐出按「每回合首次普攻后」触发；连击打出两次普攻时不能重复触发。
     if(round<=proc.until&&proc.lastRound!==round){proc.lastRound=round;if(chance(proc.prob==null||proc.prob>=1?1:moraleRules.probability(proc.prob,sides[h.side].morale)))cast(h,proc.child,true,1);}
    }
    // 545 分兵：普通攻击后同时对目标附近（相邻站位）敌军造成伤害
    if(nowAlive(h))for(const sp of states(h,545))for(const other of living(1-h.side).filter(t=>t!==target&&nowAlive(t)&&distance(target,t)<=1))damage(h,other,sp.value,false,null,true);
    if(nowAlive(target))for(const state of states(target,551))damage(target,h,state.value||1,false,null);
    for(const sk of h.abilities.filter(x=>x.type==='pursuit').sort(bySlot)){if(shiwu.has(h))shiwuTrigger(h);cast(h,sk);}
   }
  }
  actionActor=null;
  // 已发生的伤亡仍做回合结算，战败后不再触发休整等战法。
  for(const h of all())casualties.settleWounded(h,'decay');
  if(baseAlive(0)&&baseAlive(1)){
   for(const h of all())if(nowAlive(h))for(const state of states(h,402)){heal(state.source,h,state.value,api.skillById(state.skillId));if(state.hits!=null){state.hits-=1;if(state.hits<=0)h.conditions.splice(h.conditions.indexOf(state),1);}}
  }
  log.hpA=totals(0);log.hpB=totals(1);log.baseA=sides[0].heroes.filter(h=>h.pos==='base').reduce((n,h)=>n+h.troops,0);log.baseB=sides[1].heroes.filter(h=>h.pos==='base').reduce((n,h)=>n+h.troops,0);
  log.woundedA=sides[0].heroes.reduce((n,h)=>n+h.wounded,0);log.woundedB=sides[1].heroes.reduce((n,h)=>n+h.wounded,0);
  log.lostWoundedA=sides[0].heroes.reduce((n,h)=>n+h.deadDecay+h.deadCollapse,0)-lossBefore[0];
  log.lostWoundedB=sides[1].heroes.reduce((n,h)=>n+h.deadDecay+h.deadCollapse,0)-lossBefore[1];
  rounds.push(log);
 }
 const end=[totals(0),totals(1)];for(let i=0;i<2;i++){sides[i].troops=end[i];for(const h of sides[i].heroes){delete h.conditions;delete h.preparing;delete h.lastTarget;delete h.ignoreCounterOnce;delete h.shieldOnce;delete h.troopNoCommand;}}
 const result=!baseAlive(0)?'lose':!baseAlive(1)?'win':'draw';
 return {result,win:result==='win',rounds:rounds.length,roundsLog:rounds,hpA:end[0],hpB:end[1],startA:start[0],startB:start[1],aLoss:start[0]-end[0],bLoss:start[1]-end[1],aStats:A,bStats:B,woundedA:A.heroes.reduce((n,h)=>n+h.wounded,0),woundedB:B.heroes.reduce((n,h)=>n+h.wounded,0),deadA:A.heroes.reduce((n,h)=>n+h.dead,0),deadB:B.heroes.reduce((n,h)=>n+h.dead,0),preBattle:{a:preEvents.filter(e=>sides[0].heroes.some(h=>h.id===e.source)),b:preEvents.filter(e=>sides[1].heroes.some(h=>h.id===e.source))},unsupportedEffects:[...unsupported]};
}
module.exports={simulate};
