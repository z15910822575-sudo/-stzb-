'use strict';
// 太师进攻玩家主城（player_city）隔离回归：校验、备战守军、主线程落档与 Worker 战斗/拆迁全链路。
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'taishi-player-city-test-'));
const WID=5100508; // 洛阳东南的合法主城九格
(async()=>{
 let worker;
 try{
  for(const d of ['lib','config'])fs.cpSync(path.join(root,d),path.join(tmp,d),{recursive:true});
  fs.mkdirSync(path.join(tmp,'data'));
  const skip=new Set(['servers.json','characters.json','lands.json','npc_sieges.json']);
  for(const f of fs.readdirSync(path.join(root,'data'))){
   if(skip.has(f)||/^taishi_(multi_)?runtime(?:_\d+)?\.json$/.test(f))continue;
   fs.symlinkSync(path.join(root,'data',f),path.join(tmp,'data',f));
  }
  const hero=(id,heroId,level,hp)=>({id,heroId,level,hp,hpMax:hp,advanceNum:0,awakeState:0,heroTypeAdvance:0,
   state:0,skills:[{id:200023,level:5}]});
  const char={userid:571320,serverId:3,name:'测试玩家',createTime:Math.floor(Date.now()/1000)-10*86400,cityWid:WID,bornWid:WID,
   cityType:1,durability:100,durabilityMax:100,regionId:1,districts:{},
   builds:[{id:1,buildId:10,level:8,state:0,cityWid:WID}],
   heroes:[hero(9001,100023,1,50),hero(9002,100019,1,50),hero(9003,100615,1,50)],
   armies:[{armyId:WID*10+1,resideWid:WID,lastResideWid:WID,state:0,front:9001,middle:9002,base:9003,formation:0,stayWid:0,isStay:0}],
   forts:[],subcities:[],marches:[],tick:0};
  fs.writeFileSync(path.join(tmp,'data/servers.json'),JSON.stringify([{id:3,name:'测试一',season:'s1',status:'open'}]));
  fs.writeFileSync(path.join(tmp,'data/characters.json'),JSON.stringify({[`571320:3`]:char}));
  fs.writeFileSync(path.join(tmp,'data/lands.json'),JSON.stringify({}));
  const world=require(path.join(tmp,'lib/world')),scope=require(path.join(tmp,'lib/land-scope'));
  const cs=require(path.join(tmp,'lib/city-siege'));
  const authority=require(path.join(tmp,'lib/taishi-worker-authority'));
  const single=require(path.join(tmp,'lib/taishi-runtime'));
  const camp=require(path.join(tmp,'lib/taishi-camp'));
  const battle=require(path.join(tmp,'lib/battle'));
  const now=Math.floor(Date.now()/1000);
  const h={wid:camp.CAMP.wid,uid:camp.CAMP.uid,unionId:camp.CAMP.unionId,aiId:camp.CAMP.aiId};
  const cur=()=>world.allChars()['571320:3'];
  const before=Math.round(cs.view(cs.at(WID,3),WID).durability);
  const mission={wid:WID,kind:'player_city',depart:now,arrive:now+1,returnAt:now+11,home:now+12,settled:false};
  // 0) 城区先行：未占领城区时主城中心不可打；先验证城区目标可进攻、可落档并立即返程
  const mainSite=cs.at(WID,3);
  assert.equal(authority.valid(world,3,h,mission),false,'未占领城区前不能直接打主城');
  const dw=cs.siteTiles(mainSite)[0];
  if(!authority.valid(world,3,h,{...mission,wid:dw,kind:'player_district'})){
   const [dx,dy]=[Math.floor(dw/10000),dw%10000];
   world.lands(3)[String((dx-1)*10000+dy)]={owner:Number(h.uid),level:1,time:now,serverId:3};
  }
  const dmission={...mission,wid:dw,kind:'player_district'};
  assert.equal(authority.valid(world,3,h,dmission),true,'相邻太师地可进攻城区');
  const djob=scope.run(3,()=>authority.prepare(world,3,h,dmission,0));
  assert.equal(djob.kind,'player_district');
  let dhit=null;
  for(let k=0;k<20;k++){
   const dr={win:true,loss:0,wavesWon:0,hp:[10000,10000,10000],defenders:[]};
   dhit=scope.run(3,()=>authority.commit(world,3,h,dmission,djob,dr));
   if(dhit.captured)break;
  }
  assert.equal(dhit.captured,true,'城区应被太师占领');
  assert.equal(Number(cs.view(mainSite,dw).ownerUid),Number(h.uid),'城区归属应变为太师');
  assert.equal(dhit.holdSeconds,undefined,'占领城区后不额外驻守，应立即返程');
  // 官方口径：占领至少一块城区后即可进攻主城中心，无需占完八块城区。
  assert.equal(authority.valid(world,3,h,mission),true,'占领一块城区后主城在范围内应可进攻');
  const tcfg=require(path.join(tmp,'data/taishi_s1.json'));
  const farCamp=camp.all(3).find(c=>{
   const range=Number((tcfg.users.find(u=>u.id===c.aiId)||{}).range)||0;
   const d=Math.max(Math.abs(Math.floor(c.wid/10000)-Math.floor(WID/10000)),Math.abs(c.wid%10000-WID%10000));
   return d>range&&camp.active(3,c);
  });
  if(farCamp)assert.equal(authority.valid(world,3,farCamp,mission),true,'借已占城区链接，超出营地范围的太师也可集结进攻主城');
  const dstore=cs.at(WID,3).site;dstore.districts||={};
  const one=String(dw),savedOne={...(dstore.districts[one]||{})};
  dstore.districts[one]={...savedOne,released:true};
  assert.equal(authority.valid(world,3,h,mission),false,'城区被释放后主城不可进攻');
  dstore.districts[one]=savedOne;
  const job=scope.run(3,()=>authority.prepare(world,3,h,mission,0));
  assert.equal(job.kind,'player_city');
  assert.equal(job.attackers.length,3,'太师一队 3 将');
  assert.equal(job.sides.length,1,'1 支城内守军应战');
  // 2) 主线程直接结算：弱守军 → 攻方胜 → 主城耐久扣拆迁值
  const r=require(path.join(tmp,'lib/taishi-worker-battle')).simulate({kind:job.kind,attackers:job.attackers,sides:job.sides});
  assert.equal(r.win,true,'对弱守军应获胜');
  assert(Array.isArray(r.defenders)&&r.defenders[0].length===3,'应回传守军战损');
  const out=scope.run(3,()=>authority.commit(world,3,h,mission,job,r));
  assert.equal(out.captured,false);
  const after=Math.round(cs.view(cs.at(WID,3),WID).durability);
  assert(after<before,`胜后主城耐久应下降 ${before}→${after}`);
  assert(r.defenders[0].some(x=>x.troops===0),'守军大营应被击破（大营兵力争空即判胜）');
  assert.equal(authority.valid(world,3,h,{...mission,wid:999}),false,'不存在的主城不可进攻');
  // 3) 保护期/坚守：不可进攻
  cur().protectEnd=now+3600;
  assert.equal(authority.valid(world,3,h,mission),false,'主城保护期内不可进攻');
  cur().protectEnd=0;
  cur().holdout={state:'holding',holdEnd:now+3600};
  assert.equal(authority.valid(world,3,h,mission),false,'主城坚守中不可进攻');
  delete cur().holdout;
  cur().heroes.forEach(x=>{x.hp=5000;x.hpMax=5000;});
  // 4) Worker 全链路：注入队伍任务 → pulse 到达 → Worker 战斗 → 主城再掉耐久
  const start=Math.floor(Date.now()/1000);
  const m={...mission,depart:start,arrive:start+1,returnAt:start+11,home:start+12,settled:false};
  single.workerState(3,start); // 先按生产流程建好 5 个槽与 tempoVersion
  const slot=single.workerSlot(3,0);
  single.workerApply(3,0,{...slot,mission:{...m},nextAt:start+900});
  worker=require(path.join(tmp,'lib/taishi-worker'));
  const errors=[],events=[];worker.setLogger((msg,level)=>{if(level!=='info')errors.push(msg);});
  worker.reinit(3);
  battle.simulate=()=>{throw Error('主线程不应模拟太师战斗');};
  const d0=Math.round(cs.view(cs.at(WID,3),WID).durability);
  assert(await worker.pulse(world,3,e=>events.push(e),start+2),errors.join('\n'));
  assert(single.workerSlot(3,0).mission?.settled===true,'到达后任务应结算');
  const d1=Math.round(cs.view(cs.at(WID,3),WID).durability);
  assert(d1<d0,`Worker 结算后主城耐久应下降 ${d0}→${d1}`);
  assert(worker.stats().battles>0,'应在 Worker 执行真实战斗');
  assert.equal(errors.length,0,errors.join('\n'));
  // 5) 主城耐久归零：沦陷并收缩为 1 格（8 城区全部释放为无主）
  cur().protectEnd=0;cur().durability=1;cur().durabilityTime=Math.floor(Date.now()/1000);
  const fall=cs.taishiHit(WID,3,h,99999);
  assert.equal(fall.fallen,true,'主城耐久归零应沦陷');
  assert.equal(fall.collapsed.length,8);
  for(const w of cs.siteTiles(cs.at(WID,3,true))) assert.equal(cs.view(cs.at(WID,3,true),w).released,true,'沦陷后城区应全部释放');
  assert(!world.worldCityRows(cur()).some(row=>cs.siteTiles(cs.at(WID,3,true)).includes(Number(row[0]))),'沦陷后主城只保留中心 1 格');
  const rescue=cs.allowed(cs.at(WID,3),WID,{userid:571320,serverId:3,unionId:0});
  assert.equal(rescue.ok,false,'本人不能解救自己');
  console.log('太师进攻玩家主城（校验/守军/Worker 战斗/耐久）隔离测试通过');
 }finally{
  if(worker){
   worker.close();
   require(path.join(tmp,'lib/land-store')).save();
   require(path.join(tmp,'lib/npc-siege')).flush();
   require(path.join(tmp,'lib/taishi-multi-runtime')).workerFlushSync(3);
   require(path.join(tmp,'lib/taishi-runtime')).workerState(3,Math.floor(Date.now()/1000));
  }
  fs.rmSync(tmp,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});