'use strict';
const assert = require('assert/strict');
const w = require('../lib/world'), s = require('../lib/schema99991');
const city = 5150816, wid = 5150818;
const c = {userid:900005,serverId:1,name:'测试',cityWid:city,beginnerProfile:true,
  heroes:[{id:11,heroId:100741,level:5,hp:500}],builds:[{id:1,buildId:40,level:1,state:0,cityWid:city}],marches:[],armies:[]};
const a = {armyId:city*10+1,base:11,state:w.ARMY_STATE.STAY,
  resideWid:wid,lastResideWid:city,stayWid:wid,targetWid:wid};
c.armies=[a];
const cols=s.tableColumns('Tb_army'), row=s.armyRow(c,a);
assert(row);
assert.equal(row[cols.indexOf('state')],25,'客户端 ArmyState.STAY');
assert.equal(row[cols.indexOf('stay_wid')],wid);
assert.equal(row[cols.indexOf('reside_wid')],city,'停留时客户端按此字段查归属城补给与预备兵');
assert.notEqual(row[cols.indexOf('reside_wid')],wid,'停留地不能作为归属城');
a.lastResideWid=5150819;
assert.equal(s.armyRow(c,a)[cols.indexOf('reside_wid')],5150819,'保留实际归属据点');
a.lastResideWid=city;
assert.equal(row[cols.indexOf('last_reside_wid')],city);
assert.equal(w.staySceneRow(c,a,wid)[0],25,'地图普通停留状态');
assert.notEqual(row[cols.indexOf('state')],24,'24 是溃堤，不可用于普通停留');
assert.notEqual(w.staySceneRow(c,a,wid)[0],26,'26 是集结停留');
assert(w.canUseCityReserve(c,a),'补给范围内允许预备兵');
a.resideWid=a.stayWid=a.targetWid=5150822;
assert(!w.canUseCityReserve(c,a),'补给范围外禁止');
a.state=w.ARMY_STATE.IDLE;a.resideWid=city;a.stayWid=0;
assert.equal(s.armyRow(c,a)[cols.indexOf('state')],0,'城内待命不变');
assert.equal(w.marchSceneRow({userid:c.userid,lastWid:city,targetWid:wid,beginTime:1,endTime:2},c,a)[0],1,'行军不变');
console.log('PASS 普通停留协议、地图状态、归属及预备兵范围');
