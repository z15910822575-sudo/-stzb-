'use strict';
// Run against an isolated copy so no live character or map data can be changed.
const fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process'),assert=require('assert');
if(!process.env.GARRISON_TEST_CHILD) {
  const root=path.resolve(__dirname,'..'), dir=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-garrison-'));
  try {
    fs.cpSync(path.join(root,'lib'),path.join(dir,'lib'),{recursive:true});
    fs.cpSync(path.join(root,'data'),path.join(dir,'data'),{recursive:true,filter:p=>
      !/^(characters|lands|accounts|sessions|battles|unions|nations)\.json(?:\.|$)/.test(path.basename(p)) && !/^(portrait_|cdn$|_config_backups$)/.test(path.basename(p))});
    for(const name of ['world.js','tcp.js']) if(process.env.GARRISON_STAGE)
      fs.copyFileSync(path.join(process.env.GARRISON_STAGE,'lib',name),path.join(dir,'lib',name));
    for(const name of ['characters','lands']) fs.writeFileSync(path.join(dir,'data',name+'.json'),'{}');
    fs.mkdirSync(path.join(dir,'tools'));
    fs.copyFileSync(__filename,path.join(dir,'tools',path.basename(__filename)));
    const r=cp.spawnSync(process.execPath,[path.join(dir,'tools',path.basename(__filename))],
      {stdio:'inherit',env:{...process.env,GARRISON_TEST_CHILD:'1'}});
    process.exitCode=r.status??1;
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
} else {
  const w=require('../lib/world'), chars=w.allChars(), lands=w.lands();
  for(const k of Object.keys(chars))delete chars[k];
  for(const k of Object.keys(lands))delete lands[k];
  const city=3870472, target=3900472, uid=901, sid=1, aid=city*10+1;
  const c={userid:uid,serverId:sid,cityWid:city,name:'test',heroes:[
    {id:1,heroId:100003,level:20,hp:2000,hpMax:2000,armyId:aid}],
    armies:[{armyId:aid,base:1,front:0,middle:0,state:0,resideWid:city,lastResideWid:city}],marches:[]};
  chars[uid+':'+sid]=c; lands[target]={owner:uid,serverId:sid,level:1};
  const r=w.stayArmy(uid,sid,aid,target);
  assert(r.ok && r.march && r.march.endTime>r.march.beginTime, JSON.stringify({error:r.error,ok:r.ok,from:r.from,to:r.to,march:r.march}));
  assert.equal(r.army.state,w.ARMY_STATE.MARCH);assert.equal(r.army.resideWid,city);
  assert.deepEqual(w.reinforceStayCache(c),{});
  assert.equal(w.dueMarches(r.march.endTime-1).length,0);
  // Persisted march data remains sufficient after a JSON round trip.
  const restored=JSON.parse(JSON.stringify(c));chars[uid+':'+sid]=restored;
  const due=w.dueMarches(r.march.endTime);assert.equal(due.length,1);
  assert(due[0].result.garrison);assert.equal(restored.armies[0].state,w.ARMY_STATE.GARRISON);
  assert.equal(restored.armies[0].resideWid,target);assert.equal(restored.marches.length,0);
  assert.deepEqual(w.reinforceStayCache(restored),{[aid]:1});
  assert.deepEqual(w.reinforceStayCache(null),{});
  chars[uid+':'+sid]=c;c.armies[0].state=w.ARMY_STATE.IDLE;c.armies[0].resideWid=city;c.marches=[];
  r.army.state=w.ARMY_STATE.IDLE;r.army.resideWid=city;
  const r2=w.stayArmy(uid,sid,aid,target);assert(r2.ok);
  lands[target].owner=999;
  const lost=w.dueMarches(r2.march.endTime)[0].result;
  assert(lost.returnMarch,JSON.stringify({reason:lost.reason,garrison:lost.garrison,owner:w.getLand(target)?.owner}));assert.equal(r2.army.state,w.ARMY_STATE.RETURN);
  lands[target].owner=uid;
  r2.army.state=w.ARMY_STATE.IDLE;r2.army.resideWid=city;c.marches=[];
  const r3=w.stayArmy(uid,sid,aid,target);assert(r3.ok);
  const recall=w.callBackArmy(uid,sid,aid);assert(recall.ok);
  assert(!c.marches.some(m=>m.garrison));assert.notEqual(r3.army.state,w.ARMY_STATE.GARRISON);
  console.log('Garrison march, arrival, ownership change and recall passed');
}
