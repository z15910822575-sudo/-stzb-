'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const { performance } = require('perf_hooks');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-session-load-'));
fs.mkdirSync(path.join(tmp, 'lib'));
fs.mkdirSync(path.join(tmp, 'data'));
fs.copyFileSync(path.join(__dirname, '../lib/tcp-session-state.js'), path.join(tmp, 'lib/state.js'));
const state = require(path.join(tmp, 'lib/state.js'));
const file = path.join(tmp, 'data/tcp_session_state.json');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  try {
    fs.writeFileSync(file, JSON.stringify({tokens:{},seen:{'1:1':{
      Tb_user:['5','战','天',1,999]
    }}}));
    state.remember(1, 1, [[1,'Tb_user','571286'],[1,'Tb_user',{0:'5'}],
      [2,'Tb_user',[1,'name']], [1,'Tb_user',[1]]]);
    const userOps=state.snapshot(1,1,{Tb_user:[[1]]});
    assert.deepEqual(userOps,[[1,'Tb_user',[1]]]);
    const rows = Array.from({ length: 20000 }, (_, i) => [1, 'Tb_hero', [i + 1]]);
    const start = performance.now();
    state.remember(1, 1, rows);
    state.remember(1, 1, [[1, 'Tb_hero', ['1']], [3, 'Tb_hero', 20001]]);
    const elapsed = performance.now() - start;
    const ops = state.snapshot(1, 1, { Tb_hero: [[20001]] });
    assert.equal(ops.filter(x => x[0] === 3).length, 19999);
    assert.equal(ops[0][2], 2);
    // A synchronous authentication save must supersede any pending async snapshot.
    const write = fs.writeFile;
    let release;
    fs.writeFile = (...args) => { release = () => write(...args); };
    try {
      for (let i = 0; !release && i < 100; i++) await sleep(10);
      assert(release, 'async save started');
      state.bind('test-token-012345678901234567890', 1, 1);
      release();
      await sleep(100);
    } finally { fs.writeFile = write; }
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(saved.seen['1:1'].Tb_hero.length, 20000);
    assert.equal(state.find('test-token-012345678901234567890', 1).uid, 1);
    assert.equal(Object.keys(saved.tokens).length, 1);
    console.log('PASS session loading, deduplication, cap and concurrent save; 20k rows:', elapsed.toFixed(2), 'ms');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(err => { console.error(err); process.exitCode = 1; });
