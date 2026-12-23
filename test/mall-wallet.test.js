'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createWallet } = require('../lib/mall-wallet');
test('钱包整数分、幂等、余额校验、退款及重启', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wallet-test-'));
  try {
    const file = path.join(dir, 'wallet.json'), w = createWallet(file);
    const owner = 'a'.repeat(64) + ':571286:1';
    const sn = n => 'SN' + String(n).padStart(32,'0');
    w.record(sn(1), owner, 'topup', 1000);
    w.record(sn(1), owner, 'topup', 1000);
    w.record(sn(2), owner, 'external', 10);
    w.record(sn(3), owner, 'spend', 250);
    assert.deepEqual(w.summary(owner), { balance:750, totalRecharge:1010 });
    assert.throws(() => w.record(sn(4), owner, 'spend', 751), /余额不足/);
    assert.throws(() => w.record(sn(1), owner, 'topup', 999), /冲突/);
    w.refund(sn(3)); w.refund(sn(3));
    assert.deepEqual(createWallet(file).summary(owner), { balance:1000, totalRecharge:1010 });
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});
