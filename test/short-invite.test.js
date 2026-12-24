'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Affiliates } = require('../lib/agent-affiliates');

test('四位数字邀请码唯一，旧码保留并支持停用', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'short-invite-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'ledger.json');
  const old = 'ABCDEF0123456789';
  fs.writeFileSync(file, JSON.stringify({agents:{old:{id:'old',name:'旧代理',username:'old',
    inviteCode:old,enabled:true,bps:1000,version:1}},orders:{}}));
  const ledger = new Affiliates(file);
  const migrated = ledger.read().agents.old;
  assert.match(migrated.inviteCode, /^\d{4}$/);
  assert.equal(ledger.resolveInvite(old).id, 'old');
  assert.equal(ledger.resolveInvite(migrated.inviteCode).id, 'old');
  assert.equal(fs.readdirSync(dir).filter(x => x.includes('before-short-codes')).length, 1);
  const a = ledger.create({name:'新代理',username:'new_agent',password:'test-password-123',rate:10});
  assert.match(a.inviteCode, /^\d{4}$/);
  assert.notEqual(a.inviteCode, migrated.inviteCode);
  ledger.update(a.id, {enabled:false});
  assert.equal(ledger.resolveInvite(a.inviteCode), null);
  assert.equal(new Affiliates(file).resolveInvite(old).id, 'old');
});

test('自定义邀请码（NB666）可被注册识别，且重启后不会被当成旧码迁移', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-invite-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'ledger.json');
  const id = 'c2fb5ad36b7fe271a3e4c1dd';
  fs.writeFileSync(file, JSON.stringify({agents:{[id]:{id,name:'李云飞',username:'liyunfei',
    inviteCode:'7356',enabled:true,bps:2000,version:1}},orders:{}}));
  const ledger = new Affiliates(file);
  const r = ledger.update(id, { inviteCode: 'NB666' });
  assert.equal(r.inviteCode, 'NB666');
  const reread = new Affiliates(file).read().agents[id];
  assert.equal(reread.inviteCode, 'NB666');
  assert.deepEqual(reread.legacyInviteCodes, ['7356']);
  assert.equal(new Affiliates(file).resolveInvite('nb666').id, id);
  assert.equal(new Affiliates(file).resolveInvite('7356').id, id);
  assert.equal(new Affiliates(file).resolveInvite('INVALID'), null);
  assert.throws(() => ledger.update(id, { inviteCode: '叶子' }), /邀请码须为/);
});
