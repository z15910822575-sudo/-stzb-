'use strict';
process.env.STZB_BATTLE_PROFILE = '1';
const assert = require('assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const profile = require('../lib/battle-profile'), snapshot = require('../lib/async-snapshot');
async function main() {
  profile.record('test', 1); profile.record('test', 10);
  assert.equal(profile.snapshot().test.count, 2);
  assert.equal(profile.snapshot().test.p95UpperMs, 10);
  profile.snapshot(true);
  assert.deepEqual(profile.snapshot(), {});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-profile-test-'));
  try {
    const file = path.join(dir, 'snapshot.json');
    assert.equal(await snapshot.writeObject(file, { value: 1 }, () => true), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)), { value: 1 });
    assert.equal(await snapshot.writeObject(file, { value: 2 }, () => false), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)), { value: 1 });
    const m = profile.snapshot();
    for (const key of ['snapshot_worker_dispatch','snapshot_worker_json','snapshot_worker_write','snapshot_publish','snapshot_wall'])
      assert(m[key]?.count > 0, key);
    assert.equal(m.snapshot_wall.count, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('PASS profile aggregates and guarded snapshot writes');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
