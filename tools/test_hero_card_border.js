'use strict';
const assert = require('node:assert/strict');
const border = require('../lib/hero-card-border');
const attrs = require('../lib/hero-attributes');
const schema = require('../lib/schema99991');
const cfg = require('../data/hero_cfg.json');
const h = {id:123456, heroId:100003, level:10};
const mat = {id:123457, heroId:110997, advanceNum:0};
const c = {userid:123, serverId:1, name:'测试', heroes:[h,mat], armies:[], cities:[]};
let saves = 0;
const world = {
  saveCharsSoon() { saves++; },
  consumeHeroMaterial(char, sid, id) {
    const index = char.heroes.findIndex(x => x.id === id);
    if (index < 0) return {consumed:false};
    const card = char.heroes.splice(index,1)[0];
    return {consumed:true, card, refund:null};
  }
};
const change = (action, value) => border.change(c,action,h.id,value,world,1);
assert.ok(change('SEASON_HONOR_ACTIVE_CARD_BORDER',border.YULONG).error);
assert.ok(change('SEASON_HONOR_USE_CARD_BORDER',mat.id).error);
assert.ok(change('SEASON_HONOR_USE_CARD_BORDER',border.PANLONG).error);
assert.equal(c.heroes.length,2,'蟠龙素材不应被消耗');
let r=change('SEASON_HONOR_USE_CARD_BORDER',border.YULONG);
assert.equal(r.rows[0].facade_heroid,border.YULONG);
assert.ok(change('SEASON_HONOR_USE_CARD_BORDER',border.YULONG).error);
assert.equal(change('SEASON_HONOR_ACTIVE_CARD_BORDER',border.YULONG).hero.cardBorder,border.YULONG);
assert.equal(schema.heroRow(c,h)[schema.tableColumns('Tb_hero').indexOf('card_border')],border.YULONG);
assert.equal(change('ROTATE_CARD_BORDER_ADD',border.YULONG).rows[0].rotate,1);
assert.equal(change('ROTATE_CARD_BORDER_ADD',-2).rows[0].rotate,1);
c.armies=[{base:h.id}];
h.cardBorder=0;
assert.equal(change('ROTATE_CARD_BORDER_ADD',border.YULONG).rows[0].rotate,1);
assert.equal(h.cardBorder,border.YULONG,'上阵加入轮换后在未佩戴状态立即生效');
assert.equal(change('ROTATE_CARD_BORDER_ADD',0).rows[0].facade_heroid,border.DEFAULT,'客户端默认卡框0归一为-2');
assert.ok(change('SEASON_HONOR_ACTIVE_CARD_BORDER',0).error);
assert.equal(change('ROTATE_CARD_BORDER_REMOVE',border.YULONG).rows[0].rotate,0,'上阵时允许取消使用卡框');
assert.equal(h.cardBorder,0,'上阵取消使用后立即恢复默认卡框');
assert.equal(change('ROTATE_CARD_BORDER_REMOVE',0).rows[0].facade_heroid,border.DEFAULT,'上阵时允许取消默认卡框');
c.armies=[];
assert.equal(change('ROTATE_CARD_BORDER_REMOVE',border.YULONG).rows[0].rotate,0);
assert.equal(h.cardBorder,0);
assert.ok(saves>=3);
// 蟠龙三个变体必须独立记录，不能用 110998/110999 互相顶替或统一写成 110997。
const pbase=border.judgeId(h.heroId);
const prow=(fid)=>({id:90000+fid,userid:123,base_heroid:pbase,facade_heroid:fid,end_time:0,rotate:0});
assert.ok(change('SEASON_HONOR_USE_CARD_BORDER',110997).error,'蟠龙素材入口保持关闭');
assert.ok(change('SEASON_HONOR_ACTIVE_CARD_BORDER',110998).error,'未拥有的蟠龙变体不能使用');
c.facadeCards.push(prow(110998));
assert.equal(change('SEASON_HONOR_ACTIVE_CARD_BORDER',110998).hero.cardBorder,110998);
assert.ok(change('SEASON_HONOR_ACTIVE_CARD_BORDER',110999).error,'拥有蟠龙·攻不能顶替蟠龙·谋');
assert.equal(change('ROTATE_CARD_BORDER_ADD',110998).rows[0].facade_heroid,110998);
assert.ok(change('ROTATE_CARD_BORDER_ADD',110999).error,'轮换也不能混用蟠龙变体');
c.armies=[{base:h.id}]; h.cardBorder=0;
assert.equal(change('ROTATE_CARD_BORDER_ADD',110998).hero.cardBorder,110998,'上阵时使用已有蟠龙变体立即生效');
assert.equal(change('ROTATE_CARD_BORDER_REMOVE',110998).hero.cardBorder,0);
assert.equal(change('ROTATE_CARD_BORDER_REMOVE',110998).rows[0].rotate,0);
c.armies=[];
const temp=cfg['110997'].raw, old=temp[8];
try {
  temp[8]=250;
  const plain={...h,cardBorder:0}, equipped={...h,cardBorder:110997};
  assert.equal(attrs.add(equipped,0),attrs.add(plain,0),'下发的成长属性不重复计算卡框');
  assert.equal(attrs.stats(equipped).atk-attrs.stats(plain).atk,2.5,'战斗属性计入卡框');
} finally { temp[8]=old; }
console.log('PASS 卡框解锁、佩戴、轮换、出征限制、存档和属性');
