'use strict';
const assert=require('assert/strict'), fs=require('fs'), os=require('os'), path=require('path');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'nation-events-'));
try {
  fs.mkdirSync(path.join(tmp,'lib')); fs.mkdirSync(path.join(tmp,'data'));
  fs.copyFileSync(path.join(__dirname,'../lib/chat.js'),path.join(tmp,'lib/chat.js'));
  for(const f of ['world','union']) fs.writeFileSync(path.join(tmp,'lib',f+'.js'),'module.exports={};');
  const chat=require(path.join(tmp,'lib/chat.js'));
  const event={key:'nation:1:2:3:start',kind:'start',sid:1,unionId:2,unionName:'青盟',
    leaderName:'盟主甲',title:'燕',cityName:'蓟',x:123,y:456};
  const a=chat.nationEvent(event); assert(a.ok); assert.match(a.message.content,/定都蓟\(123,456\).*1天后/);
  assert(chat.nationEvent(event).duplicate);
  const b=chat.nationEvent({...event,key:'nation:1:2:3:success',kind:'success'});
  assert.match(b.message.content,/成功立国为燕/);
  assert.equal(chat.nationEvent({...event,kind:'invalid'}).ok,false);
  const rows=JSON.parse(fs.readFileSync(path.join(tmp,'data/chat_messages.json'))).messages;
  assert.equal(rows.length,2); assert(rows.every(m=>m.channel===0 && m.sid===1));
  console.log('PASS nation world events: start, success, dedup and server scope');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
