'use strict';
const assert = require('assert');
const me = require('../lib/map-events');
const tags = require('../data/world_event_tags.json');
const now = 1800000000;
const mk = (o) => ({
  serverId: 1, wid: 4470181, time: now - 120, userid: 42,
  myPower: 0, enemyPower: 0, mySoldierLoss: 0, enemySoldierLoss: 0,
  myLoss: 0, enemyLoss: 0, ...o,
});
const rows = me.battleEvents([
  // 同一 10×10 块：80,000 + 450,000 + 2,000,000 = 2,530,000 → 大型 + 大军压境
  mk({ id: 1, joinId: 1, myPower: 50000, enemyPower: 30000, mySoldierLoss: 30000, enemySoldierLoss: 10000, pvpMerit: 20000 }),
  mk({ id: 2, joinId: 1, defenderView: true, myPower: 50000, enemyPower: 30000 }), // 同 joinId 守方视角应被丢弃
  mk({ id: 3, joinId: 2, wid: 4470188, myPower: 250000, enemyPower: 200000, mySoldierLoss: 100000, enemySoldierLoss: 80000 }),
  mk({ id: 4, joinId: 3, wid: 4480185, myPower: 1000000, enemyPower: 1000000, mySoldierLoss: 400000, enemySoldierLoss: 300000 }),
  // 太师单边守方战报（无攻方副本）也要计入战役
  mk({ id: 5, joinId: 5, wid: 4500200, defenderView: true, myPower: 100000, enemyPower: 50000,
       pvp: { attackerUid: 1901000001, attackerName: '董·飞熊军·001', defenderUid: 42, defenderName: '甲' } }),
  // 已结束（超过 24h）但 7 天内 → 历史事件，end_time 非 0
  mk({ id: 6, joinId: 6, wid: 4600300, time: now - 2 * 86400, myPower: 60000, enemyPower: 30000 }),
  // 低于 8 万门槛 → 不出事件
  mk({ id: 7, joinId: 7, wid: 4700400, myPower: 20000, enemyPower: 20000 }),
  // intermediate 为战斗波次中间态；sweep/develop/其他服均排除
  mk({ id: 8, joinId: 8, wid: 4800500, intermediate: true, myPower: 100000, enemyPower: 0 }),
  mk({ id: 9, joinId: 9, wid: 4900600, sweep: true, myPower: 100000, enemyPower: 0 }),
  mk({ id: 10, joinId: 10, wid: 5000700, serverId: 2, myPower: 100000, enemyPower: 0 }),
], 1, now, (uid) => uid === 42 ? { unionId: 1001, name: '甲' } : null, 42);

assert.strictEqual(rows.length, 3, 'block active + taishi active + ended history');
const active = rows.filter(r => r[5] === 0);
const ended = rows.filter(r => r[5] !== 0);
assert.strictEqual(active.length, 2);
assert.strictEqual(ended.length, 1);
assert(rows.every(r => r.length === 15), 'client 3807 expects 15 fields');
assert(ended[0][4] === now - 2 * 86400 && ended[0][5] === now - 2 * 86400);

const big = rows.find(r => r[2] === 3 && r[3] === 4480185);
assert(big, 'large event representative wid comes from biggest battle');
const bigSp = JSON.parse(big[6]);
assert.strictEqual(bigSp.total_hp, 253);
assert.strictEqual(bigSp.total_kill, 92);
assert.strictEqual(bigSp.recent_wuxun, 20000, 'client loadDetailBattleEvent reads recent_wuxun');
const firstSide = bigSp.partake_union.slice(0, 6);
assert(firstSide[0] === 1001 ? (firstSide[1] === '天下第一' && firstSide[2] === 0) : (firstSide[0] === 0 && firstSide[1] === '甲'));
assert(bigSp.partake_union.slice(3, 6).every(v => v === 0));
assert.strictEqual(bigSp.partake_union.length % 6, 0);
const bigTag = JSON.parse(big[11]);
assert.deepStrictEqual(bigTag, { scale: [3], situation: [0], user_count: [7], personal: [10] });

const taishi = rows.find(r => r[3] === 4500200);
const tsSp = JSON.parse(taishi[6]);
const flat = tsSp.partake_union;
assert(flat.length % 6 === 0 && flat.length >= 12, 'taishi + player union');
assert(flat.some((v, i) => i % 6 === 0 && v === 0) && flat.includes('董卓·飞熊军') && flat.includes(48));
assert(tsSp.total_hp === 15 && tsSp.total_kill === 0);
assert.strictEqual(tsSp.recent_wuxun, 0);

assert.deepStrictEqual(Object.values(tags).filter(t => t.tag_type === 1).map(t => t.name),
  ['小型战役','中型战役','大型战役']);

// 保留个人 4894 事件与领奖逻辑回归断言
const c = { userid: 42, cityWid: 4470178 };
const list = me.list(c, 1);
assert.strictEqual(list.length, 5);
assert.strictEqual(new Set(list.map(e => e.eventId)).size, 3);
assert(me.claim(c, 1, list[0].id).ok);
assert.strictEqual(me.claim(c, 1, list[0].id).error, 'already');
assert.strictEqual(me.claim(c, 1, 999).error, 'not_found');
assert.deepStrictEqual(me.worldEvents(null, 999999), []);
console.log('Map event battle grouping, tagging, 15-col payload and 4894 claims verified');

// 第二层：攻占城池子类型分类
assert.strictEqual(me.occupySubtype({ description: '国都，河南尹郡城' }), 6);
assert.strictEqual(me.occupySubtype({ description: '永昌郡城，郡治之所在' }), 5);
assert.strictEqual(me.occupySubtype({ description: '小型城池，一方百姓所依' }), 4);

// 第二层：立国 / 国家解体 / 全盟沦陷 历史记录合成
const fs = require('fs');
const os = require('os');
const histFile = os.tmpdir() + '/stzb_map_event_history_test_' + process.pid + '.json';
try { fs.unlinkSync(histFile); } catch (_) {}
process.env.MAP_EVENT_HISTORY_FILE = histFile;
const histPath = require.resolve('../lib/map-event-history');
const nationPath = require.resolve('../lib/nation');
const oldNationCache = require.cache[nationPath];
delete require.cache[histPath];
require.cache[nationPath] = { id: nationPath, filename: nationPath, loaded: true, exports: { publicNations: () => [] } };
const hist = require('../lib/map-event-history');
hist.recordNationCreated({ sid: 999, unionId: 1008, unionName: '星火盟', title: 3, color: 2, capitalWid: 123456, leaderUid: 7, leaderName: '某君主', time: now });
hist.recordUnionFallen({ sid: 999, unionId: 1009, unionName: '旧盟', leaderUid: 8, leaderName: '旧盟主', attackerUid: 9, attackerName: '进攻者', joinedUnionId: 1008, wid: 222222, time: now });
hist.recordNationDissolved({ sid: 999, unionId: 1008, unionName: '星火盟', title: 3, color: 2, capitalWid: 123456, leaderUid: 7, leaderName: '某君主', reason: 'capital_lost', time: now });
const fakeWorld = { getCharacter: () => null, allChars: () => ({}) };
const otherRows = me.nationUnionEvents(999, now, fakeWorld);
const createRow = otherRows.find(r => r[1] === 3 && r[2] === 7);
const dissolveRow = otherRows.find(r => r[1] === 3 && r[2] === 8);
const fallenRow = otherRows.find(r => r[1] === 3 && r[2] === 9);
assert(createRow && dissolveRow && fallenRow, 'create/dissolve/union-fallen rows generated');
assert(otherRows.every(r => r.length === 15));
assert.strictEqual(JSON.parse(createRow[6]).union_name, '星火盟');
assert.strictEqual(JSON.parse(createRow[6]).nation_leader_username, '某君主');
assert.strictEqual(JSON.parse(dissolveRow[6]).disintegrate_reason, 2);
assert.strictEqual(JSON.parse(fallenRow[6]).final_attack_user_name, '进攻者');
assert.strictEqual(JSON.parse(fallenRow[6]).joined_union_id, 1008);
try { fs.unlinkSync(histFile); } catch (_) {}
delete process.env.MAP_EVENT_HISTORY_FILE;
delete require.cache[histPath];
if (oldNationCache) require.cache[nationPath] = oldNationCache; else delete require.cache[nationPath];
console.log('Map event layer2 city/nation/union rows verified');
