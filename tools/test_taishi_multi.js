'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'taishi-multi-'));
let cleanup=()=>{};
try{
 fs.cpSync(path.join(root,'lib'),path.join(tmp,'lib'),{recursive:true});
 fs.cpSync(path.join(root,'config'),path.join(tmp,'config'),{recursive:true});
 if(process.env.TAISHI_TEST_OVERLAY)fs.cpSync(path.join(process.env.TAISHI_TEST_OVERLAY,'lib'),path.join(tmp,'lib'),{recursive:true,force:true});
 fs.mkdirSync(path.join(tmp,'data'));
 const skip=new Set(['servers.json','characters.json','lands.json','npc_sieges.json','taishi_runtime.json','taishi_multi_runtime.json']);
 for(const f of fs.readdirSync(path.join(root,'data')))if(!skip.has(f))fs.symlinkSync(path.join(root,'data',f),path.join(tmp,'data',f));
 for(const [f,v] of Object.entries({'servers.json':[{id:1,name:'测试',season:'s1'},{id:2,name:'测试二',season:'s2'}],
  'characters.json':{},'lands.json':{}}))fs.writeFileSync(path.join(tmp,'data',f),JSON.stringify(v));
 const w=require(path.join(tmp,'lib/world')),c=require(path.join(tmp,'lib/taishi-camp')),
  r=require(path.join(tmp,'lib/taishi-multi-runtime')),s=require(path.join(tmp,'lib/npc-siege')),
  layers=require(path.join(tmp,'lib/map-layers'));
 cleanup=()=>s.flush();
 const camps=c.all(1);assert.equal(camps.length,1800);assert.equal(c.all(2).length,0);
 assert.equal(new Set(camps.map(x=>x.uid)).size,1800);assert.equal(new Set(camps.map(x=>x.wid)).size,1800);
 const layout=require(path.join(tmp,'data/taishi_camps_s1.json'));
 for(const g of layout.groups){
  assert.equal(g.camps.length,200);
  for(const p of g.camps){const x=Math.floor(p.wid/10000),y=p.wid%10000;
   assert.equal(layers.regionId(x,y),g.region);assert(!layers.isWater(x,y));assert(!layers.isCity(x,y));}
  const home=camps.find(x=>x.wid===g.camps[0].wid),x=Math.floor(home.wid/10000),y=home.wid%10000;
  const scene=w.scenePayload(x,y,x,y,1);
  assert.equal(scene[14][home.wid][0][2],home.uid);assert(scene[1][home.uid]);assert(scene[3][home.unionId]);
  assert.equal(c.defense(1,home).waves.length,5);
  assert(!w.scenePayload(x,y,x,y,2)[14][home.wid]);
 }
 assert.equal(c.identity()[20],1);
 const native=require(path.join(tmp,'data/taishi_native_armies.json'));
 const detail=require(path.join(tmp,'lib/taishi-client-detail')).build();
 for(const h of camps){
  const d=c.defense(1,h),g=c.advance(1,h);
  assert.equal(d.level,5);assert.equal(d.armyIds.length,5);assert.equal(new Set(d.armyIds).size,5);
  for(let i=0;i<5;i++){
   const id=d.armyIds[i]-600000000,source=id%1000000;
   assert.equal(Math.floor(id/1000000),g.id);
   assert(native.pools[h.aiId].includes(source));
   assert.deepEqual(d.lineups[i].heroes.map(x=>x.heroId),native.armies[source].map(x=>x.heroId));
   assert(d.lineups[i].heroes.every(x=>x.hp===g.hero_hp&&x.level===g.hero_level&&x.skills.every(s=>s.level===g.skill_level)));
  }
  assert.equal(d.soldiers,15*g.hero_hp);
  assert.equal(detail.g[h.aiId+':'+g.level],g.id);
 }
 const cfg=require(path.join(tmp,'data/taishi_s1.json'));
 for(const u of cfg.unions)for(const wid of u.init_city.split(',').map(Number)){
  const city=w.npcCityAt(wid,1),st=s.view(city,1);
  assert.equal(st.unionId,1900000000+u.union_id);assert(st.initialTaishi);
  assert.equal(s.ownerAt(city,2).unionId,0);
  const row=w.landInfoRow(wid,1).row;assert.equal(row[2],u.union_name);
 }
 const campRow=w.landInfoRow(c.CAMP.wid,1).row;
 assert.equal(campRow[2],c.unionName());assert.equal(campRow[10],5);assert.equal(campRow[11],5);

 const t=Math.floor(Date.now()/1000),start=Date.now();r.tick(w,1,t);
 assert.equal(Object.keys(JSON.parse(fs.readFileSync(r.FILE)).teams).length,1799);
 const bench=Date.now();for(let i=0;i<30;i++)r.tick(w,1,t);
 const tickMs=(Date.now()-bench)/30;assert(tickMs<1000,'单次调度不应超过一秒');
 const home=camps.find(x=>x!==c.CAMP&&r.positionsFor(x,t).some(p=>p.phase==='out'));
 assert(home);
 const squad=c.squads(1,t,w,[0,1000,0,1000]).find(x=>x.home.uid===home.uid);
 assert(squad);assert.equal(c.sceneRow(squad,w)[1],home.uid);
 const pos=r.positionsFor(home,t).find(p=>p.phase==='out');
 assert(r.visible(t,[0,1000,0,1000]).some(p=>p.base.uid===home.uid));
 assert.equal(c.garrison(1,home).waves.length,4);
 const battle=require(path.join(tmp,'lib/battle')),sim=battle.simulate;
 try{
  battle.simulate=(a,b)=>({win:true,aStats:a,bStats:b,bLoss:b.troops});
  r.tick(w,1,pos.arrive);
 }finally{battle.simulate=sim;}
 assert(r.positionsFor(home,pos.arrive)[pos.i].settled);
 const city=w.npcCityAt(5010501,1),p=s.prepare(city,1),empty={...p.enemy,waves:[],lineups:[],armyIds:[],heroes:[],soldiers:0};
 const other=camps.find(x=>c.nativeUnion(x)===102);
 assert(s.apply(city,1,home.uid,home.unionId,p,{win:true,enemyLoss:0,waves:[{win:true}],remainingEnemy:empty,defenderStates:[]},1e9,{taishiAiId:home.aiId}).captured);
 assert.equal(c.advance(1,other).level,5);assert.equal(c.advance(1,home).level,5);
 // 旧版仅 NPC 误攻的初始城可校正，玩家参与的战斗必须保留。
 s.flush();
 const state=JSON.parse(fs.readFileSync(s.FILE,'utf8')),initial=cfg.unions[0].init_city.split(',').map(Number);
 for(const [wid,uid] of [[initial[1],c.CAMP.uid],[initial[2],123]]){
  state.states['1:'+wid]={wid,serverId:1,ownerUid:0,unionId:0,revision:1,
    durability:100,durabilityTime:t,contributions:{[uid]:{uid,kills:1,siege:0}},enemy:null,defenderStates:[]};
 }
 fs.writeFileSync(s.FILE,JSON.stringify(state));s.reset();
 assert.equal(s.ownerAt({wid:initial[1]},1).unionId,1900000101);
 assert.equal(s.ownerAt({wid:initial[2]},1).unionId,0);
 assert.equal(s.view(w.npcCityAt(initial[2],1),1).revision,1);
 console.log('PASS 九军团各200营地、资源州、视野、五队、出征、独立成长；耗时',Date.now()-start,'ms，平均空转',tickMs.toFixed(1),'ms');
}finally{cleanup();fs.rmSync(tmp,{recursive:true,force:true});}
