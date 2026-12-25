'use strict';
// 与原太师战斗保持相同的逐队结算方式，战斗计算只在 Worker 中执行。
function simulate(job){
 const battle=require('./battle');
 const capture=require('./battle-wave-reports').capture;
 const {FIELDS}=require('./battle-casualties');
 const attackers=job.attackers.map(h=>({...h}));
 const playerJob=job.kind==='player_city'||job.kind==='player_district'||job.kind==='player_land'||job.kind==='player_fort';
 let last=null,loss=0,win=true,wavesWon=0;
 const defenders=[],reports=[];
 const count=job.sides.length;
 for(let i=0;i<count;i++){
  const desc=job.sides[i],base=desc.stats?JSON.parse(JSON.stringify(desc.stats)):
   battle.sideStats(desc.heroes,0,require('./morale').RULES.initial);
  const saved=job.kind==='city'?JSON.parse(JSON.stringify(base)):null;
  let heroSnapshot=null,beforeGuards=null,defenderBase=null;
  if(playerJob){
   heroSnapshot=attackers.map(h=>({id:Number(h.id),heroId:Number(h.heroId)||0,level:Number(h.level)||1,
    hp:Number(h.hp)||0,hpMax:Number(h.hpMax)||Number(h.hp)||0,pos:h.pos||'middle',
    type:Number(h.heroType)||Number(h.type)||0,dynamicIcon:0,
    skills:Array.isArray(h.skills)?JSON.parse(JSON.stringify(h.skills)):[]}));
   defenderBase=JSON.parse(JSON.stringify(base));
   beforeGuards=(base.heroes||[]).map(h=>({id:Number(h.id),heroId:Number(h.heroId)||0,level:Number(h.level)||1,
    pos:h.pos||'middle',hp:Number(h.troops)||0,type:Number(h.type)||0,skills:Array.isArray(h.skills)?h.skills:[]}));
  }
  const r=battle.simulate(battle.sideStats(attackers,0,100),base,{maxRounds:8});
  if(playerJob&&beforeGuards.length){
   const defenderSnapshot=beforeGuards.map(h=>{
    const after=r.bStats.heroes.find(x=>Number(x.id)===Number(h.id));
    return {...h,after:Number(after?.troops)||0,wounded:Number(after?.wounded)||0,
     ...Object.fromEntries(FIELDS.map(k=>[k,Number(after?.[k])||0]))};
   });
   reports.push({sideIndex:i,wave:capture({r,heroSnapshot,defenderSnapshot,defenderBase,
    level:Number(job.level)||1,intermediate:false,expGains:[]})});
  }
  for(const h of attackers){const n=r.aStats.heroes.find(x=>x.id===h.id);h.hp=Number(n?.troops)||0;}
  win=!!r.win;if(win)wavesWon++;loss+=Number(r.bLoss)||0;
  if(job.kind==='city'&&!win){
   saved.troops=r.bStats.troops;
   for(const h of saved.heroes){const n=r.bStats.heroes.find(x=>Number(x.id)===Number(h.id));
    if(n){h.troops=Number(n.troops)||0;h.wounded=Number(n.wounded)||0;}}
   last=saved;
  }
  // 太师攻打玩家目标：把每个交手过的守方队伍战损带回主线程落档（玩家守军会被打残）。
  if(playerJob)defenders.push(r.bStats.heroes.map(h=>({id:Number(h.id)||0,troops:Number(h.troops)||0,wounded:Number(h.wounded)||0,dead:Number(h.dead)||0})));
  if(!win)break;
 }
 return {win,loss,wavesWon,hp:attackers.map(h=>Number(h.hp)||0),defender:last,
  ...(defenders.length?{defenders}:{}),...(reports.length?{reports}:{})};
}
module.exports={simulate};
