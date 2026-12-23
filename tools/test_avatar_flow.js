'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-avatar-test-'));
try {
  fs.mkdirSync(path.join(dir, 'lib'));
  fs.mkdirSync(path.join(dir, 'data'));
  for (const name of ['avatar.js', 'chat.js', 'player-homepage.js']) {
    fs.copyFileSync(path.join(__dirname, '..', 'lib', name), path.join(dir, 'lib', name));
  }
  fs.writeFileSync(path.join(dir, 'lib', 'world.js'), `
    const chars = {
      1: {userid:1, serverId:1, name:'甲', headIcon:301, headFrame:'0,0'},
      2: {userid:2, serverId:1, name:'乙', headIcon:302, headFrame:'0,0'}
    };
    module.exports = { chars, getCharacter:(uid,sid)=>Number(sid)===1?chars[uid]:null,
      listCharacters:()=>Object.values(chars), saveChars:()=>{}, powerValue:()=>0 };
  `);
  fs.writeFileSync(path.join(dir, 'lib', 'union.js'), 'module.exports={unionOfChar:()=>null};');
  const world = require(path.join(dir, 'lib', 'world'));
  const { avatar, avatarRow, setAvatar } = require(path.join(dir, 'lib', 'avatar'));
  const chat = require(path.join(dir, 'lib', 'chat'));
  const home = require(path.join(dir, 'lib', 'player-homepage'));
  const c = world.chars[1];
  assert.deepStrictEqual(avatarRow(null), [301,'0,0',0,'']);
  assert.strictEqual(setAvatar(c, -1), false);
  c.headFrame = '7,8';
  assert.strictEqual(setAvatar(c, 10001601, [10001602]), true);
  assert.deepStrictEqual(avatar(c), {icon:10001601, frame:'7,8', hero:100016});
  assert.deepStrictEqual(avatarRow(c), [10001601,'7,8',0,'']);
  const h = home.buildHomepage(c, {world, union:{unionOfChar:()=>null}, servers:new Map(), viewerUid:2});
  assert.strictEqual(h[1].personal[5], 10001601);
  assert.strictEqual(h[1].personal[6], '7,8');
  const sent = chat.add(1, 1, [0, 0, '测试']);
  assert.strictEqual(sent.ok, true);
  assert.strictEqual(sent.payload[19], 10001601);
  assert.strictEqual(sent.payload[20], '7,8');
  assert.strictEqual(sent.payload[21], '1');
  const pm = chat.privateSend(1, 1, ['乙#2', '私聊测试']);
  assert.strictEqual(pm.ok, true);
  assert.strictEqual(pm.payload[19], 10001601);
  assert.strictEqual(pm.payload[20], '7,8');
  setAvatar(c, 303);
  const ph = chat.privateHistory(2, 1, ['甲#1']);
  assert.strictEqual(ph.ok, true);
  assert.deepStrictEqual(ph.rows[0].slice(19, 22), [303,'7,8','1']);
  const old = chat.history(2, 1)[0][0][1];
  assert.deepStrictEqual(old.slice(18, 21), [303,'7,8','1']);
  console.log('Avatar, homepage, chat and history checks passed');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
