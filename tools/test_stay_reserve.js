'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-stay-reserve-'));
let clock=1800000000;const oldNow=Date.now;Date.now=()=>clock*1000;
try {
  fs.cpSync(root+'/lib',tmp+'/lib',{recursive:true});
  fs.mkdirSync(tmp+'/data');
  for(const e of fs.readdirSync(root+'/data',{withFileTypes:true})){
    if(['map','seasons'].includes(e.name))fs.symlinkSync(root+'/data/'+e.name,tmp+'/data/'+e.name,'dir');
    else if(e.isFile() && !['characters.json','lands.json','battles.json','accounts.json','tcp_session_state.json'].includes(e.name) && /\.(json|txt)$/.test(e.name))fs.copyFileSync(root+'/data/'+e.name,tmp+'/data/'+e.name);
  }
  for(const n of ['characters','lands','battles'])fs.writeFileSync(tmp+'/data/'+n+'.json','{}');
  const battle=require(tmp+'/lib/battle');
  battle.simulate=(A,B)=>{
    const aa=JSON.parse(JSON.stringify(A)),bb=JSON.parse(JSON.stringify(B));
    for(const h of bb.heroes)h.troops=0;bb.troops=0;
    return {win:true,result:'win',startA:A.troops,startB:B.troops,hpA:aa.troops,hpB:0,
      aLoss:0,bLoss:B.troops,deadA:0,aStats:aa,bStats:bb,rounds:1,roundsLog:[],preBattle:{a:[],b:[]}};
  };
  const w=require(tmp+'/lib/world'),schema=require(tmp+'/lib/schema99991');
  const city=5150816,uid=900005,aid=city*10+1,wid=5150818;
  const army={armyId:aid,base:11,middle:0,front:0,state:0,resideWid:city,lastResideWid:city};
  const h={id:11,heroId:100741,level:10,hp:500,armyId:aid,skills:[{id:200126,level:1}]};
  const c={userid:uid,serverId:1,cityWid:city,createTime:clock-10000,beginnerProfile:true,
    heroes:[h],armies:[army],marches:[],builds:[{id:1,buildId:10,level:8,state:0,cityWid:city},{id:2,buildId:40,level:1,state:0,cityWid:city}],
    resTime:clock,res:{wood:100000,iron:100000,stone:100000,food:100000},
    reserve:{count:500,time:clock,rate:582,max:24600}};
  w.upsertCharacter(c);w.conquerLand(wid,uid,3,1);
  const start=w.startMarch(uid,1,aid,wid,{stayAfterBattle:true});assert(start.ok,start.error);
  clock=start.march.endTime;const due=w.dueMarches();assert.equal(due.length,1);
  assert(due[0].result.win,JSON.stringify(due[0].result));
  w.getCharacter(uid,1);
  assert.equal(army.state,w.ARMY_STATE.STAY);
  assert.equal(army.resideWid,wid);assert.equal(army.lastResideWid,city,'扫荡不能把野地当归属城');
  assert(w.canUseCityReserve(c,army),'停留在主城补给范围可使用预备兵');
  const before=h.hp,stock=c.reserve.count;
  const r=w.recruit(uid,1,[[h.id,50]],{type:1});assert.equal(r.total,50);
  assert.equal(h.hp,before+50);assert.equal(c.reserve.count,stock-50);
  const row=schema.armyRow(c,army),cols=schema.tableColumns('Tb_army');
  assert.equal(row[cols.indexOf('last_reside_wid')],city);
  assert.equal(row[cols.indexOf('reside_wid')],wid);
  army.lastResideWid=wid;w.getCharacter(uid,1);
  assert.equal(army.lastResideWid,city,'修复旧停留归属字段');
  console.log('PASS 扫荡停留、归属城、补给范围内预备兵与旧数据修复');
} finally {Date.now=oldNow;fs.rmSync(tmp,{recursive:true,force:true});}
