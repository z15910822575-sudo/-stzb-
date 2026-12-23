'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const notice = require('../lib/land-battle-notice');
const world = require('../lib/world');

test('captured land sends native occupation notification', () => {
  const b={id:123,userid:7,serverId:3,wid:8980577,win:true,landCaptured:true};
  const msg=notice.build({win:true,landCaptured:true},b,90105751,120,8980577);
  assert.deepEqual(msg,{123:[6,'[90105751,120,2,8980577]']});
  const scene=world.sceneChange(8980577,0,1,{noLand:true,serverId:3,landBattleNotice:msg});
  assert.deepEqual(scene[13],msg);
  assert.equal(world.battleResultCode({...b,sweep:true}),2);
});
test('sweeps and victories without capture do not announce occupation', () => {
  const b={id:124,sweep:true};
  assert.deepEqual(notice.build({win:true},b,10,124,20),{124:[6,'[10,124,1,20]']});
  assert.deepEqual(notice.build({win:true,landNotCaptured:true},{id:125},10,125,20),
    {125:[6,'[10,125,1,20]']});
  assert.equal(notice.build({win:false},b,10,124,20),null);
  assert.equal(notice.build({win:true,landCaptured:true},{id:125,pvp:{}},10,125,20),null);
  assert.equal(notice.build({win:true,landCaptured:true},{id:125,develop:true},10,125,20),null);
});
