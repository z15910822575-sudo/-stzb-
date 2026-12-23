'use strict';
const assert = require('assert/strict');
const tips = require('../lib/client-tips');
const saved = { clientTips: { permanent: { '5541': '2,8' }, season: { '42': '1' } },
  clientTipsColumns: { permanent: { '5541': 3 } } };
const progress = [4001, 4002, 4003, 4014];
const columns = tips.columns(saved, progress);
assert.equal(columns.permanent[3]['5541'], '2,8,1,3,14');
assert.equal(columns.season[0]['42'], '1');
assert.equal(saved.clientTips.permanent['5541'], '2,8');
assert.equal(tips.columns({}, progress).permanent[0]['5541'], '1,2,3,14');
assert.equal(tips.columns({}).permanent[0]['5541'], undefined);
assert.equal(tips.columns(saved, []).permanent[3]['5541'], '2,8');
console.log('PASS completed world progress display records and existing tips preserved');
