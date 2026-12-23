'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-private-test-'));
try {
  fs.mkdirSync(path.join(dir, 'lib'));
  fs.mkdirSync(path.join(dir, 'data'));
  for (const name of ['chat.js'])
    fs.copyFileSync(path.join(__dirname, '..', 'lib', name), path.join(dir, 'lib', name));
  fs.writeFileSync(path.join(dir, 'lib', 'avatar.js'),
    "module.exports={avatar:c=>({icon:Number(c?.headIcon)||301,frame:c?.headFrame||'0,0'})};");
  fs.writeFileSync(path.join(dir, 'lib', 'world.js'), `
    const chars = {
      1:{userid:1,serverId:1,name:'甲',headIcon:301,headFrame:'0,0'},
      2:{userid:2,serverId:1,name:'乙',headIcon:302,headFrame:'1,2'},
      3:{userid:3,serverId:1,name:'丙',headIcon:303,headFrame:'0,0'},
      4:{userid:4,serverId:2,name:'丁',headIcon:304,headFrame:'0,0'}
    };
    module.exports = {chars,getCharacter:(u,s)=>chars[u] && chars[u].serverId===Number(s)?chars[u]:null,
      listCharacters:s=>Object.values(chars).filter(c=>c.serverId===Number(s)),saveChars:()=>{}};
  `);
  fs.writeFileSync(path.join(dir, 'lib', 'union.js'), 'module.exports={unionOfChar:()=>null};');
  const chat = require(path.join(dir, 'lib', 'chat'));
  const send = (from, to, text, channel=37) =>
    chat.privateSend(from, 1, [channel,0,text,[],0,0,'','','', '',to,'丙#3']);
  const a = send(1,2,'丙#3');
  assert(a.ok);
  assert.strictEqual(a.targetUid, 2);
  assert.strictEqual(a.payload[1], 37);
  assert.strictEqual(a.payload[4], '甲#1');
  assert.strictEqual(a.payload[40], '乙#2');
  assert(a.payload.length > 45);
  assert.strictEqual(a.payload[19], 301);
  assert.strictEqual(a.payload[21], '1');
  const b = send(1,2,'第二条',38);
  const c = send(3,2,'第三条');
  assert(b.ok && c.ok);
  assert.strictEqual(b.payload[1],38);
  assert(!send(1,4,'跨服').ok);
  assert(!send(1,1,'自己').ok);
  assert(!send(1,2,'').ok);
  assert(!chat.privateHistory(3,1,'甲#1').rows.length);
  const history = chat.privateHistory(2,1,'甲#1');
  assert.strictEqual(history.roleName,'甲#1');
  assert.deepStrictEqual(history.rows.map(r=>r[0]),[a.message.id,b.message.id]);
  assert.strictEqual(history.rows[0][4], '甲#1');
  assert.strictEqual(history.rows[0][40], '乙#2');
  const self = chat.privateHistory(1,1,'甲#1');
  assert(self.ok);
  assert.deepStrictEqual(self.rows, []);
  assert.strictEqual(chat.privateHistory(2,1,'丙#3').rows.length,1);
  assert.strictEqual(chat.privateRead(1,1,[a.message.id]).changed.length,0);
  assert.strictEqual(chat.privateRead(2,1,[a.message.id]).changed.length,1);
  assert.strictEqual(a.message.read,true);
  assert.strictEqual(b.message.read,false);
  assert.strictEqual(c.message.read,false);
  assert.strictEqual(chat.privateRead(2,1,[a.message.id]).changed.length,0);
  const rows = chat.tables({userid:2,serverId:1});
  assert.strictEqual(rows.receive.length,3);
  assert.deepStrictEqual(chat.privateIndexRow(a.message,true),[a.message.id,a.message.id,2,'甲#1',1,0,0,a.message.time]);
  assert.deepStrictEqual(chat.privateIndexRow(a.message,false),[a.message.id,a.message.id,1,'乙#2',0,0,0,a.message.time]);
  assert(chat.privateSend(1,1,['乙#2','旧客户端']).ok);
  console.log('Private chat regression passed');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
