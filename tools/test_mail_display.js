'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert/strict');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-mail-display-'));
try {
  fs.mkdirSync(path.join(root, 'lib'));
  fs.mkdirSync(path.join(root, 'data'));
  fs.copyFileSync(path.join(__dirname, '../lib/mail.js'), path.join(root, 'lib/mail.js'));
  const mail = require(path.join(root, 'lib/mail.js'));
  const m = mail.send(123, 1, { title: '商城购买奖励', body: '您购买的「10万预备兵」× 1 已送达，请点击领取。\n预备兵 +100,000', reward: [[10,100000]] });
  assert(m.body.includes('<grant_mail_attachments>'));
  const detail = mail.info(123, 1, m.id);
  assert(!detail[1].includes('grant_mail_attachments'));
  assert(detail[1].includes('预备兵 +100,000'));
  assert.equal(detail[2], '10,100000;');
  assert.deepEqual(mail.rewardsOf(123, 1, m.id), [[10,100000]]);
  mail.claim(123, 1, m.id);
  assert.deepEqual(mail.rewardsOf(123, 1, m.id), []);
  const legacy = mail.send(123, 1, { body: '旧正文<grant_mail_attachments>resource,1,30;</grant_mail_attachments>', reward: [[1,30]] });
  assert.equal(mail.info(123, 1, legacy.id)[1], '旧正文');
  const plain = mail.send(123, 1, { body: '普通正文' });
  assert.equal(mail.info(123, 1, plain.id)[1], '普通正文');
  console.log('Mail display tests passed');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
