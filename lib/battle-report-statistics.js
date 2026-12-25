'use strict';
// Native AnimationBattle (245/6t) and SkillStatistics (155/4b).
// Derive counters only from persisted events; never replay random battles.
const RULES=require('../data/battle_skill_rules.json');
function statistics(b) {
  const positions=['base','middle','front'],rows=new Map();
  const put=(h,side,wave=1)=>{if(!h||(h.hp!=null&&Number(h.hp)<=0))return;const pos=positions.indexOf(h.pos);if(pos<0)return;const slot=side?6-pos:pos+1;
    const key=side+':'+wave+':'+Number(h.id);
    const row={slot,id:Number(h.id),normal:0,skillDamage:0,casts:0,heal:0,hits:0,skills:new Map(),parents:new Map()};rows.set(key,row);
    // 战法统计只认 3 个战法槽(0..2)：快照里 slot>=3 的兵种特性（如 296331 冲阵）不是战法，不参与统计。
    for(const sk of (h.skills||[]).filter((sk,i)=>{const slot=sk&&sk.slot!=null?Number(sk.slot):i;return Number(sk&&sk.id)>0&&slot>=0&&slot<3;}))row.skills.set(Number(sk.id),{id:Number(sk.id),count:0,damage:new Map(),heal:new Map()});
    const visit=(id,parent,seen=new Set())=>{if(seen.has(id))return;seen.add(id);row.parents.set(id,parent);for(const d of RULES[String(id)]?.details||[])if([121,122,123].includes(Number(d.effect_id))&&RULES[String(Number(d.constant_param))])visit(Number(d.constant_param),parent,seen);};
    for(const id of row.skills.keys())visit(id,id);
    return row;};
  const snapshot=b.heroSnapshot||[];const own=b.detail?.my?.heroes||[];
  snapshot.forEach((h,i)=>put({...h,pos:h.pos||positions[i],skills:h.skills||own.find(x=>Number(x.id)===Number(h.id))?.skills},0));
  const rawGuards=b.defenderSnapshot||[];
  const guards=Array.isArray(rawGuards)&&Array.isArray(rawGuards[0])?rawGuards:(Array.isArray(rawGuards)&&rawGuards.length?[rawGuards]:[]);
  guards.forEach((team,i)=>team.forEach(h=>put({...h,skills:h.skills||b.enemy?.lineups?.[i]?.heroes?.find(x=>Number(x.id)===Number(h.id))?.skills},1,i+1)));
  const find=(id,wave)=>rows.get('0:1:'+Number(id))||rows.get('1:'+wave+':'+Number(id));
  function consume(e,wave){if(e.yuxi)return;const r=find(e.source,wave);if(!r)return;const rawId=Number(e.skillId)||0,sid=rawId?(r.parents.get(rawId)||rawId):0;
    // Internal child effects share the equipped skill's row and never count as extra casts.
    let sk=r.skills.get(sid);
    if(rawId&&!sk)return;
    if(e.kind==='cast'&&sk&&rawId===sid){sk.count++;r.casts++;}
    const damage=Math.max(0,Math.trunc(Number(e.damage)||0)),heal=e.kind==='heal'?Math.max(0,Math.trunc(Number(e.amount)||0)):0;
    const target=find(e.target,wave)?.slot;
    if(damage){if(sk){r.skillDamage+=damage;if(target)sk.damage.set(target,(sk.damage.get(target)||0)+damage);}else{r.normal+=damage;r.hits++;}}
    if(heal){r.heal+=heal;if(sk&&target)sk.heal.set(target,(sk.heal.get(target)||0)+heal);}
  }
  for(const e of [...(b.preBattle?.a||[]),...(b.preBattle?.b||[])])consume(e,e.wave||1);
  for(const round of b.rounds||[]){
    if(Array.isArray(round.events))for(const e of round.events)consume(e,round.wave||1);
    else for(const hit of [...(round.hitsA||[]),...(round.hitsB||[])])consume({source:hit.attacker,target:hit.target,damage:hit.dmg,skillId:hit.skillId},round.wave||1);
  }
  // The native report has six slots; additional defender waves have their own identities.
  return [...rows.values()].filter(r=>r.slot<=3||rows.get('1:1:'+r.id)===r);
}
function segments(b){return statistics(b).flatMap(r=>{
  const skills=[...r.skills.values()].map(s=>[s.id,s.count,[...s.damage].flat(),[...s.heal].flat()]);
  return [`6t${r.slot},${r.normal},${r.skillDamage},${r.casts},${r.heal}`,`4b${r.slot},${JSON.stringify([[r.hits,r.normal],...skills])}`];
});}
module.exports={statistics,segments};
