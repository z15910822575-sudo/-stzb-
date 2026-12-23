'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {createPresentation,SIGNAL_ID}=require('../lib/season-presentation');
test('classic presentation is scoped, durable and acknowledged once',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'season-presentation-'));
 try {
  const server={id:2,season:'s2',openTime:123};
  const entry={token:'snapshot',status:'completed',presentationVersion:1,
   snapshot:{recipients:[{uid:11,eligible:true,rank:'征服'},
    {uid:12,eligible:true,rank:'割据'},{uid:13,eligible:true,rank:'乱世'},
    {uid:14,eligible:false,rank:'征服'}]}};
  const file=path.join(dir,'season_settlements.json');
  const key='2:s2:123';
  fs.writeFileSync(file,JSON.stringify({[key]:entry}));
  const p=createPresentation(dir), row=p.get(server,11);
  assert.deepEqual(row.slice(0,2),[SIGNAL_ID,1]);
  assert.match(row[2],/^2:11:[a-f0-9]{32}$/);
  assert.equal(p.get(server,12)[1],2);assert.equal(p.get(server,13)[1],3);
  assert.equal(p.get(server,14),null);assert.equal(p.get({...server,id:3},11),null);
  const token=row[2].split(':')[2];
  assert.equal(p.acknowledge(server,12,token),false);
  assert.equal(p.acknowledge(server,11,'bad'),false);
  assert.equal(p.acknowledge(server,11,token),true);
  assert.equal(p.get(server,11),null);
  assert.equal(createPresentation(dir).get(server,11),null);
  assert.equal(p.acknowledge(server,11,token),false);
  const replay=p.replay(server,11,entry,entry.snapshot.recipients[0]);
  assert.ok(replay && replay[2].split(':')[2]!==token);
  const restarted=createPresentation(dir);
  assert.deepEqual(restarted.get(server,11),replay);
  assert.equal(p.get(server,12)[1],2);
  assert.equal(p.acknowledge(server,11,token),false);
  assert.equal(restarted.acknowledge(server,11,replay[2].split(':')[2]),true);
  assert.equal(restarted.get(server,11),null);
  assert.equal(createPresentation(dir).get(server,11),null);
  assert.equal(p.replay(server,14,entry,entry.snapshot.recipients[3]),null);
  entry.presentationVersion=0;fs.writeFileSync(file,JSON.stringify({[key]:entry}));
  assert.equal(p.get(server,12)[1],2);
  entry.presentationVersion=1;entry.status='delivering';
  fs.writeFileSync(file,JSON.stringify({[key]:entry}));
  assert.equal(p.get(server,12),null);
 } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
