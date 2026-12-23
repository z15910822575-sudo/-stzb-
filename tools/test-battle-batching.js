'use strict';
const assert = require('assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const journal = require('../lib/record-journal'), batches = require('../lib/city-broadcast-batch');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-batch-test-')), file = path.join(dir, 'state.json');
async function main() {
  const calls = [], batch = batches.create(items => calls.push(items));
  batch.add(123, 1, false, true); batch.add(123, 1, true, false, true);
  batch.add(123, 2, false, true); batch.flush();
  assert.deepEqual(calls, [[{wid:123,sid:1,captured:true,guards:true,map:true},{wid:123,sid:2,captured:false,guards:true,map:false}]]);
  batch.flush(); assert.equal(calls.length, 1);
  const items = [
    {wid:123,ops:[[2,'city',[0,1]]],captured:true,guards:true,e:{level:5,armyIds:[7,8]},display:{left:2,recoverAt:99}},
    {wid:456,ops:[[2,'city',[0,2]]],guards:true,e:{level:4,armyIds:[]},display:{left:0,recoverAt:0}}
  ];
  const county=[2,'county',[1]];
  const a=batches.operations(items,42,county), b=batches.operations(items,43,county);
  assert.deepEqual(a,[[2,'city',[0,1]],[1,'Tb_user_npc_army',[123,42,123,5,'7,8',99]],county,
    [2,'city',[0,2]],[1,'Tb_user_npc_army',[456,42,456,4,'',0]]]);
  assert.equal(b[1][2][1],43); assert.equal(b[4][2][1],43);
  // Kill a separate process without exit handlers to exercise crash recovery.
  const modulePath = require.resolve('../lib/record-journal');
  const child = spawnSync(process.execPath, ['-e', `
    const j=require(${JSON.stringify(modulePath)}).create(${JSON.stringify(file)},()=>({}),()=>{});
    j.append('1:123',{revision:1,owner:4});
    j.append('1:123',{revision:2,owner:5});
    process.kill(process.pid,'SIGKILL');
  `]);
  assert.equal(child.signal, 'SIGKILL');
  fs.appendFileSync(file + '.journal', '{"key":"incomplete');
  const state = {'1:123':{revision:1,owner:4}};
  const j = journal.create(file, () => state, () => fs.writeFileSync(file, JSON.stringify(state)), 10);
  j.replay(state); assert.equal(state['1:123'].owner, 5);
  j.append('1:123', state['1:123'] = {revision:3,owner:6});
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(JSON.parse(fs.readFileSync(file))['1:123'].owner, 6);
  j.flush();
  assert.equal(fs.readFileSync(file + '.journal', 'utf8'), '');
  // A checkpoint completed before journal truncation must not roll back state.
  fs.writeFileSync(file + '.journal', JSON.stringify({key:'1:123',value:{revision:2,owner:5}})+'\n');
  j.replay(state); assert.equal(state['1:123'].owner, 6); j.flush();
}
main().then(() => { fs.rmSync(dir,{recursive:true,force:true}); console.log('PASS city batching, crash recovery and checkpoint'); })
.catch(e => { console.error(e); process.exitCode=1; });
