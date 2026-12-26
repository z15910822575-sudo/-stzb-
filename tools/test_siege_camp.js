'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-camp-test-'));
const oldNow=Date.now;let clock=1800000000;Date.now=()=>clock*1000;
try{
 fs.cpSync(root+'/lib',tmp+'/lib',{recursive:true});
 fs.cpSync(root+'/config',tmp+'/config',{recursive:true});
 // 只复制配置目录及根目录配置，排除玩家和运行时数据。
 const mutable=/^(characters|lands|battles|unions|npc_sieges|siege_camp_orders|city_sieges|accounts|sessions|mail|nations|forts)(\.|_|$)/;
 fs.mkdirSync(tmp+'/data');
 for(const name of fs.readdirSync(root+'/data')){
  if(!name.endsWith('.json')||mutable.test(name)||/^(guide_record|last_login|uid_by_ip|mail)(\.|_|$)/.test(name))continue;
  const src=path.join(root,'data',name);if(fs.statSync(src).isFile())fs.copyFileSync(src,path.join(tmp,'data',name));
 }
 fs.symlinkSync(root+'/data/map',tmp+'/data/map','dir');
 fs.cpSync(root+'/data/seasons',tmp+'/data/seasons',{recursive:true});
 for(const f of ['characters','lands','battles'])fs.writeFileSync(tmp+'/data/'+f+'.json','{}');
 fs.writeFileSync(tmp+'/data/unions.json',JSON.stringify({seq:200,unions:{100:{id:100,serverId:1,name:'甲盟',leaderUid:900101},200:{id:200,serverId:1,name:'乙盟',leaderUid:900103}}}));
 const w=require(tmp+'/lib/world'),s=require(tmp+'/lib/npc-siege'),camp=require(tmp+'/lib/siege-camp'),farm=require(tmp+'/lib/farm');
 const spot=w.mapCities().find(c=>camp.isCamp(c)&&camp.cityFor(c));
 const target=camp.cityFor(spot), home=Number(spot.wid)-10000;
 function make(uid,unionId){
  const city=home+uid-900100, a={armyId:city*10+1,base:uid,front:0,middle:0,state:0,resideWid:city,lastResideWid:city};
  const c={userid:uid,serverId:1,name:'测试',unionId,cityWid:city,createTime:clock,res:{},resTime:clock,
   heroes:[{id:uid,heroId:100013,level:30,exp:0,hp:3000,hpMax:3000,energy:1000000,energyTime:clock,skills:[{id:200013,level:1}]}],
   armies:[a],marches:[],builds:[{buildId:40,level:1,cityWid:city},{buildId:10,level:1,cityWid:city}]};
  w.upsertCharacter(c);return w.getCharacter(uid,1);
 }
 const leader=make(900101,100),member=make(900102,100),enemy=make(900103,200);
 const seenServers=[], view=s.view;
 s.view=(city,sid)=>{seenServers.push(Number(sid));return view(city,sid);};
 try { camp.cityFor(spot,100,2); } finally { s.view=view; }
 assert(seenServers.length && seenServers.every(id=>id===2),'目标城按当前区服查询');
 const prep=s.prepare(spot,1);
 s.apply(spot,1,leader.userid,100,prep,{win:true,waves:[],enemyLoss:8000,
  remainingEnemy:{...prep.enemy,waves:[],lineups:[],heroes:[],armyIds:[],soldiers:0},defenderStates:[]},999999);
 assert.equal(s.view(spot,1).unionId,100);
 assert.equal(camp.enterCheck(enemy,enemy.armies[0],spot),'camp_not_owned');
 const initial=farm.ensureFarm(leader).cur;
 const r=w.transferArmy(leader.userid,1,leader.armies[0].armyId,spot.wid);
 assert(r.ok,r.error);assert.equal(farm.ensureFarm(leader).cur,initial-1);
 assert.equal(camp.enterCheck(leader,{armyId:999},spot),null,'容量30队规则下允许同一成员多队/继续调动');
 assert.equal(w.arriveMarch(leader,r.army,r.march).ok,true);
 leader.marches=[];assert.equal(r.army.resideWid,spot.wid);assert(w.armyAtFort(leader,r.army));
 assert.equal(camp.setOrder(member,target.wid,true),'permission_denied');
 assert.equal(camp.setOrder(leader,target.wid,true),null);
 assert.equal(camp.settings(leader,spot.wid,r.army.armyId,false,false),null);
 assert.equal(camp.tick().length,0,'禁用两种委托时不出征');
 assert.equal(camp.settings(leader,spot.wid,r.army.armyId,true,false),null);
 const marches=camp.tick();assert.equal(marches.length,1,'有守军时自动出征');
 const m=marches[0].march;assert.equal(m.targetWid,target.wid);assert.equal(m.lastWid,spot.wid);assert.equal(m.originArmy.lastResideWid,spot.wid);
 assert.equal(camp.enterCheck(leader,{armyId:999},spot),null,'出征期间仍保留营位且容量30队未满');
 const ret=w.beginOriginReturn(leader,r.army,m,target.wid);
 leader.marches=[];w.arriveMarch(leader,r.army,ret);leader.marches=[];
 assert.equal(r.army.resideWid,spot.wid);assert.equal(r.army.state,0);
 assert(r.army.siegeCamp.nextAttackTime<=clock,'回营后可立即继续委托');
 assert.equal(camp.list(leader,spot.wid)[1][0][45],true);
 const again=camp.tick();assert.equal(again.length,1,'回营后自动继续委托出征');
 const backAgain=w.beginOriginReturn(leader,r.army,again[0].march,target.wid);
 leader.marches=[];w.arriveMarch(leader,r.army,backAgain);leader.marches=[];
 const tp=s.prepare(target,1);
 s.apply(target,1,leader.userid,100,tp,{win:true,waves:[{win:true}],enemyLoss:tp.enemy.soldiers,
  remainingEnemy:{...tp.enemy,waves:[],lineups:[],heroes:[],armyIds:[],soldiers:0},defenderStates:[]},0);
 clock+=301;
 assert.equal(camp.tick().length,0,'无守军时只检查攻城开关');
 assert.equal(camp.settings(leader,spot.wid,r.army.armyId,false,true),null);
 const cityMarch=camp.tick()[0];assert(cityMarch,'无守军时按攻城开关出征');
 const back=w.beginOriginReturn(leader,r.army,cityMarch.march,target.wid);
 leader.marches=[];w.arriveMarch(leader,r.army,back);leader.marches=[];

 assert.equal(camp.setOrder(enemy,target.wid,false),'camp_not_owned','无己方营垒的敌盟不能操作集结');
 assert.equal(camp.setOrder(leader,target.wid,false),null);clock+=1000;assert.equal(camp.tick().length,0);
 const beforeMarches=leader.marches.length;
 const leave=camp.leave(leader,r.army.armyId);
 assert(leave.ok,leave.error);assert(!r.army.siegeCamp);assert.equal(r.army.state,0);
 assert.equal(r.army.resideWid,leader.cityWid);assert.equal(r.army.lastResideWid,leader.cityWid);
 assert.equal(leader.marches.length,beforeMarches,'离开营垒立即回城不吞队伍、不留返程行军');
 assert(leader.armies.some(a=>Number(a.armyId)===Number(r.army.armyId)),'离开营垒后队伍仍在');
 assert.equal(camp.residents(spot,1).length,0,'离开后营垒驻军列表清空');
 console.log('PASS camp ownership, decree, capacity, transfer, officer permissions, delegation, return and leave');
}finally{Date.now=oldNow;fs.rmSync(tmp,{recursive:true,force:true});}
process.exit(0);
