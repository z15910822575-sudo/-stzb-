'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'taishi-camp-'));
let cleanup=()=>{};
try{
 fs.cpSync(path.join(root,'lib'),path.join(tmp,'lib'),{recursive:true});
 fs.cpSync(path.join(root,'config'),path.join(tmp,'config'),{recursive:true});
 if(process.env.TAISHI_TEST_OVERLAY)
   fs.cpSync(path.join(process.env.TAISHI_TEST_OVERLAY,'lib'),path.join(tmp,'lib'),{recursive:true,force:true});
 fs.mkdirSync(path.join(tmp,'data'));
 const excluded=new Set(['servers.json','characters.json','lands.json','npc_sieges.json','taishi_runtime.json','taishi_multi_runtime.json']);
 for(const name of fs.readdirSync(path.join(root,'data'))){
   if(!excluded.has(name))fs.symlinkSync(path.join(root,'data',name),path.join(tmp,'data',name));
 }
 const openTime=Math.floor(Date.now()/1000);
 fs.writeFileSync(path.join(tmp,'data/servers.json'),JSON.stringify([
   {id:1,name:'测试一区',season:'s1',openTime},{id:2,name:'测试二区',season:'s2'}]));
 fs.writeFileSync(path.join(tmp,'data/characters.json'),'{}');
 fs.writeFileSync(path.join(tmp,'data/lands.json'),'{}');
 const world=require(path.join(tmp,'lib/world')),camp=require(path.join(tmp,'lib/taishi-camp'));
 const siege=require(path.join(tmp,'lib/npc-siege'));
 cleanup=()=>siege.flush();
 assert.equal(world.npcCityAt(camp.CAMP.wid,1).taishiCamp,true);
 assert.equal(world.npcCityAt(camp.CAMP.wid,2),null);
 assert.equal(siege.allowed(camp.CAMP,1,123,0).ok,true);
 assert.equal(siege.display(camp.CAMP,1).total,5);
 const scene=world.scenePayload(498,498,498,498,1);
 assert.equal(scene[14][camp.CAMP.wid][0][5],camp.CAMP.facade);
 assert.equal(scene[14][camp.CAMP.wid][0][12],48);
 assert.equal(scene[1][camp.CAMP.uid][20],1);
 assert(!world.scenePayload(498,498,498,498,2)[14][camp.CAMP.wid]);
 const runtime=require(path.join(tmp,'lib/taishi-runtime')),start=Math.floor(Date.now()/1000);
 runtime.tick(world,1,start);
 const mission=runtime.positions(start)[0];
 assert(mission.wid);
 for(const [time,phase] of [[start,'out'],[mission.arrive,'hold'],[mission.returnAt,'back'],[mission.home,'home']]){
   const s=camp.squads(1,time,world)[0];assert.equal(s.phase,phase);
   if(phase!=='home')assert.equal(camp.sceneRow(s,world)[1],camp.CAMP.uid);
 }
 const squads=camp.squads(1,start,world);
 assert.equal(new Set(squads.map(s=>s.armyId)).size,5);
 const frame=world.sceneChange(camp.CAMP.wid,0,1,{noLand:true,serverId:1});
 frame[6]={[squads[0].armyId]:camp.sceneRow(squads[0],world)};
 const filtered=require(path.join(tmp,'lib/vision')).filterChange(frame,{userid:123,serverId:1},world);
 assert(filtered[6][squads[0].armyId]);
 runtime.tick(world,1,mission.arrive);
 assert.equal(runtime.positions(mission.arrive)[0].settled,true);
 const battle=require(path.join(tmp,'lib/battle')),simulate=battle.simulate;
 try{
   battle.simulate=(a,b)=>({win:true,aStats:a,bStats:b,bLoss:b.troops});
   const origin=camp.CAMP.wid,xy=[Math.floor(origin/10000),origin%10000];
   let tile;
   for(let x=-2;x<=2&&!tile;x++)for(let y=-2;y<=2&&!tile;y++){
     const w=(xy[0]+x)*10000+xy[1]+y;
     if(!world.npcCityAt(w,1)&&!world.getLand(w,1)&&world.landInfo(w).terrain!=='水域')tile=w;
   }
   assert(tile);assert(runtime.fightLand(world,1,{wid:tile},camp.defense(1).lineups[0].heroes));
   runtime.tick(world,1,start+600);
 }finally{battle.simulate=simulate;}
 assert(Object.values(world.lands(1)).some(l=>l.owner===camp.CAMP.uid),'太师应能占领无人土地');
 assert.deepEqual(camp.squads(2,start,world),[]);
 const city=world.npcCityAt(5010501,1),prepared=siege.prepare(city,1);
 const empty={...prepared.enemy,waves:[],lineups:[],armyIds:[],heroes:[],soldiers:0};
 const hit=siege.apply(city,1,camp.CAMP.uid,camp.UNION_ID,prepared,
   {win:true,enemyLoss:0,waves:[{win:true}],remainingEnemy:empty,defenderStates:[]},
   1e9,{taishiAiId:1});
 assert(hit.captured);
 // 等级按开服时间推进：初始 5 级地难度，每两天 +1 级；占城不再改变等级。
 assert.equal(camp.advance(1).level,5);
 assert.equal(camp.growthLevel(1,openTime),5);
 assert.equal(camp.growthLevel(1,openTime+2*86400-1),5);
 assert.equal(camp.growthLevel(1,openTime+2*86400),6);
 assert.equal(camp.growthLevel(1,openTime+16*86400),13);
 assert.equal(world.npcCityRow(city,1)[11],48);
 let cp=siege.prepare(camp.CAMP,1);const initialDurability=cp.state.durability;
 const cleared=p=>({...p.enemy,waves:[],lineups:[],armyIds:[],heroes:[],soldiers:0});
 const partial=siege.apply(camp.CAMP,1,123,0,cp,
   {win:true,enemyLoss:0,waves:[{win:true}],remainingEnemy:cleared(cp),defenderStates:[]},40);
 assert.equal(partial.captured,false);assert.equal(partial.durability,initialDurability-40);
 assert(world.npcCityAt(camp.CAMP.wid,1));
 cp=siege.prepare(camp.CAMP,1);
 const taken=siege.apply(camp.CAMP,1,123,0,cp,
   {win:true,enemyLoss:0,waves:[{win:true}],remainingEnemy:cleared(cp),defenderStates:[]},1e9);
 assert(taken.captured);
 assert.equal(camp.active(1),false);
 assert(taken.destroyed);
 assert.equal(world.npcCityAt(camp.CAMP.wid,1),null);
 assert.equal(siege.view(camp.CAMP,1).durability,0);
 assert.equal(camp.near([498,498,498,498],1).some(c=>c.wid===camp.CAMP.wid),false);
 assert.equal(world.sceneChange(camp.CAMP.wid,0,1,{serverId:1})[14][camp.CAMP.wid][0][0],2);
 assert.equal(camp.at(camp.CAMP.wid,2),null);
 const rows=world.worldCityRows({userid:123,serverId:1,cityWid:2000200});
 assert.equal(rows.filter(r=>r[0]===camp.CAMP.wid).length,0);
 console.log('PASS 单格营地、五队时间轴、地图恢复、赛季隔离和占领保护');
}finally{cleanup();fs.rmSync(tmp,{recursive:true,force:true});}
