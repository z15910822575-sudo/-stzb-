'use strict';
const assert = require('assert');
const world = require('../lib/world');
const me = require('../lib/map-events');
const fa = require('../lib/fight-area');

const now = 1800000000;
const origFeed = world.mapBattleFeed;
const origBE = me.battleEvents;
const special = {
  type: 0, fight_type: 0, land_level: 1,
  union_id: 1001, clan_id: 0, union_name: '盟A', strategy_id: 0,
  partake_union: [1001, '盟A', 0, 0, 0, 0, 0, '玩家甲', 0, 0, 0, 0, 1002, '盟B', 1, 0, 0, 0],
  partake_clan: [], total_hp: 234, total_kill: 56, recent_wuxun: 7890,
};
world.mapBattleFeed = () => [];
me.battleEvents = () => [
  // 进行中战役：block_id=51，begin=now-100 → event_id=519900
  [519900, 1, 3, 5100500, now - 100, 0, JSON.stringify(special), 234, 0, 0, 0, '{}', '', 0, 0],
  // 已结束战役（end_time 非 0）不应进入 Tb_fight_area
  [529900, 1, 2, 5200500, now - 90000, now - 90000, JSON.stringify(special), 50, 0, 0, 0, '{}', '', 0, 0],
];

try {
  const rows = fa.rows(1, now);
  assert.strictEqual(rows.length, 1, '仅输出进行中的战役区域');
  const row = rows[0];
  assert.strictEqual(row.length, 17, 'Tb_fight_area 17 列');
  assert.deepStrictEqual(row.slice(0, 8), [51, '51,', '1001,1002,', '', 3, now - 100, 234, 56]);
  assert.deepStrictEqual(row.slice(8), [0, 0, 7890, 0, 0, '51,7890;', '{}', '{}', 1]);
  assert.deepStrictEqual(fa.unionReply(1, 51, now), [51, [1001, '盟A', 0, 0, [], 1002, '盟B', 1, 0, []]]);
  const all = fa.unionReply(1, 0, now);
  assert.strictEqual(all[0], 0);
  assert.deepStrictEqual(all[1], [1001, '盟A', 0, 0, [], 1002, '盟B', 1, 0, []]);
  assert.deepStrictEqual(all[2], []);
  assert.deepStrictEqual(all[3], {});
  assert.deepStrictEqual(fa.unionReply(1, 999, now), [999, []]);
  const ev = fa.eventByBlock(1, 51, now);
  assert.strictEqual(ev.event_id, 519900);
  assert.strictEqual(ev.event_type, 1);
  assert.strictEqual(ev.event_subtype, 3);
  assert.strictEqual(ev.wid, 5100500);
  assert.strictEqual(ev.begin_time, now - 100);
  assert.strictEqual(ev.end_time, 0);
  assert.strictEqual(ev.event_data, JSON.stringify(special));
  assert.strictEqual(ev.state, 0);
  assert.strictEqual(ev.tag, '{}');
  assert.strictEqual(fa.eventByBlock(1, 999, now), null);
  console.log('fight_area rows and 725 union reply verified');
} finally {
  world.mapBattleFeed = origFeed;
  me.battleEvents = origBE;
}
