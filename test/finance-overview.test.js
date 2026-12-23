'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Affiliates } = require('../lib/agent-affiliates');

test('经营概览区分确认与模拟订单，按分汇总', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-test-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const ledger = new Affiliates(path.join(dir, 'ledger.json'));
  const agent = ledger.create({name:'测试', username:'agent_test', password:'test-password-123', rate:'12.50'});
  const user = {agentId:agent.id};
  assert.deepEqual(ledger.financeOverview(), {turnover:0, commission:0, revenue:0, confirmedOrders:0, simulatedAmount:0, simulatedOrders:0});
  ledger.record({orderSn:'A1', accountId:'1', price:6}, user, 'verified', 'tx-00001');
  ledger.record({orderSn:'A2', accountId:'2', price:1}, null, 'verified', 'tx-00002');
  ledger.record({orderSn:'A3', accountId:'1', price:30}, user, 'simulation', 'mock:A3');
  assert.deepEqual(ledger.financeOverview(), {turnover:700, commission:75, revenue:625, confirmedOrders:2, simulatedAmount:3000, simulatedOrders:1});
  assert.deepEqual(new Affiliates(ledger.file).financeOverview(), ledger.financeOverview());
});
