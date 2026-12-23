'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-wild-forts-'));
const oldNow=Date.now;let clock=1800000000;Date.now=()=>clock*1000;
try{
 fs.cpSync(root+'/lib',tmp+'/lib',{recursive:true});fs.mkdirSync(tmp+'/data');
 for(const f of fs.readdirSync(root+'/data')){
  if(/\.(json|txt)$/.test(f)&&!/^(characters|lands|battles|accounts|npc_sieges|tcp_session_state|mail|last_login|uid_by_ip|login_trace|login_url)(\.|$)/.test(f))
   fs.copyFileSync(root+'/data/'+f,tmp+'/data/'+f);
 }
 for(const d of ['map','seasons'])fs.cpSync(root+'/data/'+d,tmp+'/data/'+d,{recursive:true});
 for(const f of ['characters','lands','battles'])fs.writeFileSync(tmp+'/data/'+f+'.json','{}');
 const w=require(tmp+'/lib/world'),s=require(tmp+'/lib/npc-siege'),schema=require(tmp+'/lib/schema99991');
 const battle=require(tmp+'/lib/battle'),policy=require(tmp+'/lib/policy-effects');
 policy.siegeValue=()=>10000;
 battle.simulate=(a,b)=>{
  const loss=b.troops;for(const h of b.heroes)h.troops=0;b.troops=0;
  return {win:true,result:'win',aLoss:0,bLoss:loss,hpA:a.troops,hpB:0,aStats:a,bStats:b,deadA:0,rounds:1,roundsLog:[]};
 };
 const fort=4420836,camp=4310831,home=4350835;
 assert.equal(w.npcCityAt(fort).wildType,'fort');assert.equal(w.npcCityAt(camp).wildType,'camp');
 assert.equal(w.npcCityAt(camp).durability_max,500);
 assert.deepEqual(require(tmp+'/lib/city-defenders').defender(w.npcCityAt(camp)).waves,[7500,7500]);
 function character(uid,sid=1){
  const army={armyId:home*10+1,base:uid,front:0,middle:0,state:0,resideWid:home,lastResideWid:home};
  const c={userid:uid,serverId:sid,name:'测试',cityWid:home,createTime:clock,res:{wood:1000000,stone:1000000,iron:1000000,food:1000000,money:1000000},resTime:clock,
   heroes:[{id:uid,heroId:100013,level:30,armyId:home*10+1,hp:2500,hpMax:3000,skills:[{id:200013,level:1}]}],armies:[army],marches:[],builds:[{cityWid:home,buildId:40,level:1,state:0}]};
  w.upsertCharacter(c);return c;
 }
 const c=character(900101),other=character(900102),foreign=character(900103,2);
 const army=c.armies[0],aid=army.armyId;
 function capture(wid){
  const r=w.arriveMarch(c,army,{id:clock,armyId:aid,targetWid:wid,lastWid:home,originWid:home,marchType:1,stayAfterBattle:true,beginTime:clock-1,endTime:clock});
  assert(r.npcSiege?.captured,'占领成功 '+wid);
  // 调动测试使用一支已返回主城的部队
  c.marches=[];Object.assign(army,{state:0,resideWid:home,lastResideWid:home,targetWid:0,beginTime:0,endTime:0});
 }
 function col(table,row,name){return row[schema.tableColumns(table).indexOf(name)];}
 for(const wid of [fort,camp]){
  capture(wid);
  assert(w.ownedWildFort(c,wid));assert(!w.ownedWildFort(other,wid));assert(!w.ownedWildFort(foreign,wid));
  assert.equal(w.transferArmy(other.userid,1,other.armies[0].armyId,wid).error,'fort_not_found');
  const effect=schema.wildFortEffectRow(c,w.ownedWildFort(c,wid));
  assert.equal(col('Tb_build_effect_city',effect,'reside_max'),5);
  const tr=w.transferArmy(c.userid,1,aid,wid);assert(tr.ok&&tr.march);
  assert.equal(w.wildFortRemaining(c,w.ownedWildFort(c,wid)),4);
  w.dueMarches(tr.march.endTime);
  assert.equal(army.resideWid,wid);assert.equal(army.lastResideWid,wid);assert(w.armyAtFort(c,army));
  assert.equal(col('Tb_army',schema.armyRow(c,army),'state'),5);
  assert(schema.tableIndex(c).Tb_build_effect_city.some(r=>r[0]===wid));
  assert(schema.tableIndex(c).Tb_world_city.some(r=>r[0]===wid));
  const h=c.heroes[0],money=c.res.money;
  const rec=w.recruit(c.userid,1,[[h.id,10]],{type:0});assert.equal(rec.total,10);assert(h.recruitment);
  assert(c.res.money<=money-20,'野外征兵额外铜钱');
  assert.equal(w.transferArmy(c.userid,1,aid,home).error,'army_recruiting');
  clock=h.recruitment.end;w.settleRecruitments();
  const back=w.transferArmy(c.userid,1,aid,home);assert(back.ok&&back.march);
  w.dueMarches(back.march.endTime);assert.equal(army.resideWid,home);
 }
 // 调动途中据点易主，抵达后返回原据点。
 const tr=w.transferArmy(c.userid,1,aid,camp);assert(tr.ok);
 const city=w.npcCityAt(camp),prep=s.prepare(city,1);
 const changed=s.apply(city,1,other.userid,0,prep,{win:true,waves:[],enemyLoss:0,remainingEnemy:{...prep.enemy,waves:[],lineups:[],heroes:[],armyIds:[],soldiers:0},defenderStates:[]},10000);
 const arrivals=w.dueMarches(tr.march.endTime);assert.equal(arrivals[0].result.reason,'home_lost');assert(arrivals[0].result.returnMarch);
 console.log('PASS 野外要塞与军营占领、跨服归属、调入、容量、征兵、调回和途中易主');
}finally{Date.now=oldNow;fs.rmSync(tmp,{recursive:true,force:true});}
