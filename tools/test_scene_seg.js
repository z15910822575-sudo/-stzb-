#!/usr/bin/env node
/**
 * 5028 场景增量帧段结构 + 段6 部队建模单测。
 * 硬证据：原服 log_old_0/1/2/3/5/6 的 5028 帧均为 31 段定长，段17=null、段18=数字；
 * 私服 2026-12-09 16:46 客户端因段18={} 抛 TypeError: AttrDict <= int，
 * MapDataCommon.receivePostMapData 整帧中断，野外部队不显示。
 * 纯函数测试，不写存档。
 */
'use strict';
const assert = require('assert');
const w = require('../lib/world');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  OK   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message); }
}

console.log('== 5028 段结构（原服 31 段） ==');
t('31 段定长', () => assert.strictEqual(w.sceneChange(3900469, 571286, 5, { noLand: true }).length, 31));
t('段17=null（原服固定）', () => assert.strictEqual(w.sceneChange(3900469, 571286, 5, { noLand: true })[17], null));
t('段18=数字（AttrDict<=int 崩溃根因）', () => {
  const v = w.sceneChange(3900469, 571286, 5, { noLand: true })[18];
  assert.strictEqual(typeof v, 'number', '实得 ' + typeof v);
});
t('段20=数组，段21-24={}，段30=null', () => {
  const s = w.sceneChange(3900469, 571286, 5, { noLand: true });
  assert.ok(Array.isArray(s[20]));
  for (const i of [21, 22, 23, 24]) assert.ok(s[i] && typeof s[i] === 'object' && !Array.isArray(s[i]), '段' + i);
  assert.strictEqual(s[30], null);
});
t('带地块时仍保持 31 段与段17/18 类型', () => {
  const s = w.sceneChange(3900469, 571286, 5);
  assert.strictEqual(s.length, 31);
  assert.strictEqual(s[17], null);
  assert.strictEqual(typeof s[18], 'number');
  assert.ok(s[14] && s[14][3900469], '段14 缺地块');
});

console.log('== 段6 野外部队建模 ==');
const c = {
  userid: 571286,
  heroes: [{ id: 704681, heroId: 100162, level: 10, armyId: 38704721, heroType: 2 }],
};
const armyStay = { armyId: 38704721, state: 5, resideWid: 3900469, front: 704681, middle: 0, base: 0 };
const armyGarrison = Object.assign({}, armyStay, { state: 7 });
t('5028 停留部队行首=5、begin/end=0', () => {
  const s = w.sceneChange(3900469, 571286, 5, { noLand: true, stayArmies: [{ army: armyStay, char: c }] });
  const r = s[6][38704721];
  assert.ok(r, '段6 无部队');
  assert.strictEqual(r[0], 5);
  assert.strictEqual(r[4], 0);
  assert.strictEqual(r[5], 0);
  assert.strictEqual(r[2], 3900469);
  assert.strictEqual(r[3], 3900469);
});
t('5028 驻守部队行首=7', () => {
  const s = w.sceneChange(3900469, 571286, 5, { noLand: true, stayArmies: [{ army: armyGarrison, char: c }] });
  assert.strictEqual(s[6][38704721][0], 7);
});
t('行军部队行首=25（原服行军态）', () => {
  const m = { armyId: 38704721, userid: 571286, lastWid: 3870472, targetWid: 3900469, beginTime: 100, endTime: 200, shiqi: 118 };
  const s = w.sceneChange(3900469, 571286, 5, { noLand: true, marches: [{ march: m, army: armyStay, char: c }] });
  assert.strictEqual(s[6][38704721][0], 25);
});
t('5026 全量 scenePayload 段6 结构（有野外部队时用停留行）', () => {
  const seg = w.scenePayload(3870, 469, 390, 472, 1);
  assert.ok(seg[6] && typeof seg[6] === 'object' && !Array.isArray(seg[6]), '段6 不是对象');
  const keys = Object.keys(seg[6]);
  // 视野内没有非待命部队时段6 合法为空（取决于实时存档），有则必须是停留/驻守行
  for (const k of keys) {
    assert.ok([5, 7].indexOf(seg[6][k][0]) >= 0, '行首=' + seg[6][k][0]);
  }
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
