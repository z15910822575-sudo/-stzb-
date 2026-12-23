'use strict';
const fs=require('fs'), os=require('os'), path=require('path'), assert=require('assert/strict');
const root=path.resolve(__dirname,'..'), tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-progress-'));
try {
  for(const dir of ['lib','data','config']) fs.cpSync(path.join(root,dir),path.join(tmp,dir),{
    recursive:true,filter:p=>!p.includes('portrait_updates')});
  for(const f of ['tianxia_progress.json','npc_sieges.json','nations.json','unions.json','lands.json'])
    fs.rmSync(path.join(tmp,'data',f),{force:true});
  fs.writeFileSync(path.join(tmp,'data/tianxia_test_defaults.json'),'[]');
  fs.writeFileSync(path.join(tmp,'data/characters.json'),'{}');
  const load=n=>require(path.join(tmp,'lib',n));
  const b=load('b-class'), progress=load('tianxia-progress'), gates=load('tianxia-state');
  const server=load('servers').list()[0], open=server.openTime, sid=server.id;
  const empty={landLevels:Array(10).fill(0),memberCounts:[],cities:[],fertile:0,
    rankedUnions:0,destroyedCorps:0,nations:0};
  const run=(snapshot=empty,time=2000000000,id=sid)=>
    progress.rows(b.cfg().season.progress,open,id,{snapshot,now:time});
  let rows=run();
  assert.equal(rows.length,14);
  assert.equal(rows.filter(r=>r.state===0).length,1);
  assert.equal(rows.filter(r=>r.state===10).length,13);
  assert.equal(rows.find(r=>r.progress_id===1).value,0);
  assert.equal(gates.configRow(open,sid)[2],'');
  let s={...empty,landLevels:[0,9999,0,0,0,0,0,0,0,0]};
  assert.equal(run(s)[0].value,9999);
  s={...s,landLevels:[0,10000,0,0,12000,0,0,0,0,0],memberCounts:Array(16).fill(46)};
  rows=run(s);
  assert.equal(rows.find(r=>r.progress_id===1).state,1);
  assert.equal(rows.find(r=>r.progress_id===2).state,1);
  assert.equal(rows.find(r=>r.progress_id===3).state,0);
  progress.record(sid,'thief',1600000);
  rows=run(s);
  assert.equal(rows.find(r=>r.progress_id===4).state,1);
  assert.equal(rows.find(r=>r.progress_id===5).state,0);
  assert.equal(gates.configRows(open,sid).some(r=>r[0]===2),true);
  assert.equal(gates.configRows(open,sid).some(r=>r[0]===5),false);
  assert.equal(run(empty,2000000001,sid).find(r=>r.progress_id===4).state,1,'完成后保留');
  assert.equal(run(empty,2000000001,9994)[0].state,0,'区服隔离');
  const w=load('world'), schema=load('schema99991');
  const {char}=w.ensureCharacter(998877662,sid,'测试');
  assert.equal(w.claimProgress(char.userid,sid,106).error,'progress_not_reached');
  assert.equal(w.claimProgress(char.userid,sid,92).ok,true);
  assert.equal(w.claimProgress(char.userid,sid,92).error,'already_awarded');
  assert.equal(load('tianxia-reward').rewardState(char),'1,1;');
  const stuffCols=schema.tableColumns('Tb_user_stuff');
  assert.equal(schema.userStuffRow(char)[stuffCols.indexOf('progress_reward_state')],'1,1;');
  const ent=load('season-entitlements').store();
  ent.windows=()=>({791:{start:1,end:9999999999},792:{start:1,end:9999999999}});
  char.res.hufu=20000;
  const freeRow=id=>{
    const cols=schema.tableColumns('Tb_user_card_extract');
    const r=schema.cardExtractRows(char).find(row=>row[cols.indexOf('refresh_way_id')]===id);
    return Object.fromEntries(cols.map((k,i)=>[k,r[i]]));
  };
  assert.equal(freeRow(791).free_count,5);
  assert.equal(freeRow(791).used_count_free,0);
  for(let i=1;i<=5;i++){
    const r=w.drawHeroes(char.userid,sid,1,791,791);
    assert(r.ok,JSON.stringify(r.error));
    assert.equal(r.hufu,20000);
    assert.equal(freeRow(791).used_count_free,i);
  }
  assert.equal(freeRow(792).used_count_free,0);
  const paid=w.drawHeroes(char.userid,sid,1,791,791);
  assert(paid.ok);assert.equal(paid.hufu,19602);
  assert.equal(freeRow(791).used_count_free,5);
  assert.equal(freeRow(791).used_count_total,6);
  assert(w.drawHeroes(char.userid,sid,1,792,792).ok);
  assert.equal(freeRow(792).used_count_free,1);
  char.cardExtractInfo['791'].total=20;
  assert.equal(w.drawHeroes(char.userid,sid,1,791,791).error,'pack_limit_reached');
  // 模拟各项真实条件已达成，验证分支顺序和完成记录。
  const capitals=Array.from({length:13},(_,i)=>({wid:100+i,union:1,region:i+1,
    county:i+1,level:5,capital:true,national:i===0,at:2000000000}));
  const counties=Array.from({length:24},(_,i)=>({wid:200+i,union:1,region:1,
    county:100+i,level:5,countyCity:true,at:2000000000}));
  progress.record(sid,'donation',12000000);
  const full={...s,cities:[...capitals,...counties],fertile:15,rankedUnions:18,
    destroyedCorps:1,nations:1};
  assert(run(full).every(r=>r.state===1),'全部条件达成后依次完成');
  assert.equal(gates.configRows(open,sid).some(r=>r[0]===5),true);
  assert(run(empty,2000000002).every(r=>r.state===1),'完成状态不会因失去土地而回退');
  console.log('PASS 天下进度、解锁、领奖、区服隔离及征服割据卡包免费次数');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
