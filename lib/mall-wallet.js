'use strict';
// 金额统一使用整数分。订单号作为流水幂等键。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
function createWallet(file = path.join(__dirname, '..', 'data', 'mall-wallet.json')) {
  let ledger;
  function load() {
    if (ledger) return ledger;
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('钱包账本损坏');
      ledger = data;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      ledger = Object.create(null);
    }
    return ledger;
  }
  function summary(owner) {
    let balance = 0, totalRecharge = 0;
    if (!owner) return { balance, totalRecharge };
    for (const t of Object.values(load())) {
      if (t.owner !== owner) continue;
      if (t.kind === 'topup') { balance += t.cents; totalRecharge += t.cents; }
      else if (t.kind === 'external') totalRecharge += t.cents;
      else if (t.kind === 'spend') balance -= t.cents;
      else if (t.kind === 'refund') balance += t.cents;
    }
    if (!Number.isSafeInteger(balance) || !Number.isSafeInteger(totalRecharge) || balance < 0)
      throw new Error('钱包账本异常');
    return { balance, totalRecharge };
  }
  function get(sn) { return load()[sn] || null; }
  function record(sn, owner, kind, cents) {
    if (!/^SN[a-f0-9]{32}$/.test(sn) || !/^[a-f0-9]{64}:\d{1,16}:\d{1,10}$/.test(owner) ||
        !['topup','external','spend'].includes(kind) || !Number.isSafeInteger(cents) || cents <= 0 || cents > 500000)
      throw new Error('钱包流水参数无效');
    const old = get(sn);
    if (old) {
      if (old.owner !== owner || old.kind !== kind || old.cents !== cents) throw new Error('钱包流水冲突');
      return old;
    }
    if (kind === 'spend' && summary(owner).balance < cents) {
      const e = new Error('余额不足'); e.code = 'INSUFFICIENT'; throw e;
    }
    const entry = { owner, kind, cents, at: Date.now() };
    const next = { ...load(), [sn]: entry };
    const tmp = file + '.tmp-' + crypto.randomBytes(8).toString('hex');
    try {
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(next)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
    } finally { try { fs.unlinkSync(tmp); } catch (_) {} }
    ledger = next;
    return entry;
  }
  function refund(sn) {
    const original = get(sn);
    if (!original || original.kind !== 'spend') throw new Error('余额扣款流水不存在');
    const key = 'RF' + sn.slice(2), previous = get(key);
    if (previous) {
      if (previous.kind !== 'refund' || previous.owner !== original.owner || previous.cents !== original.cents)
        throw new Error('退款流水冲突');
      return previous;
    }
    const entry = { owner: original.owner, kind: 'refund', cents: original.cents, at: Date.now() };
    const next = { ...load(), [key]: entry };
    const tmp = file + '.tmp-' + crypto.randomBytes(8).toString('hex');
    try {
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(next)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
    } finally { try { fs.unlinkSync(tmp); } catch (_) {} }
    ledger = next;
    return entry;
  }
  return { summary, get, record, refund };
}
module.exports = { createWallet, ...createWallet() };
