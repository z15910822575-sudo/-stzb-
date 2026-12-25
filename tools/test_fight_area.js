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
  [519900, 1, 3, 10501, now - 100, 0, JSON.stringify(special), 234, 0, 0, 0, '{}', '', 0, 0],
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
  // union_id=0 的无同盟玩家/董卓太师等参战方也必须保留，不能因 id=0 被过滤。
  const reply = fa.unionReply(1, 51, now);
  assert.deepStrictEqual(reply, [51, [1001, '盟A', 0, 0, [], 0, '玩家甲', 0, 0, [], 1002, '盟B', 1, 0, []]]);
  const all = fa.unionReply(1, 0, now);
  assert.strictEqual(all[0], 0);
  assert.deepStrictEqual(all[1], [1001, '盟A', 0, 0, [], 0, '玩家甲', 0, 0, [], 1002, '盟B', 1, 0, []]);
  assert.deepStrictEqual(all[2], []);
  assert.deepStrictEqual(all[3], {});
  assert.deepStrictEqual(fa.unionReply(1, 999, now), [999, []]);
  const ev = fa.eventByBlock(1, 51, now);
  assert.strictEqual(ev.event_id, 519900);
  assert.strictEqual(ev.event_type, 1);
  assert.strictEqual(ev.event_subtype, 3);
  assert.strictEqual(ev.wid, 10501);
  assert.strictEqual(ev.begin_time, now - 100);
  assert.strictEqual(ev.end_time, 0);
  assert.strictEqual(ev.event_data, JSON.stringify(special));
  assert.strictEqual(ev.state, 0);
  assert.strictEqual(ev.tag, '{}');
  assert.strictEqual(fa.eventByBlock(1, 999, now), null);
  // 5207 连胜战况：同一 joinId/部队/视角连胜 >=2 输出 22 字段 JSON 行。
  const origGetBattle = world.getBattle;
  const origStreak = world.battleStreakBanner;
  const origChar = world.getCharacter;
  try {
    const raw = (id, time) => ({
      id, joinId: 77, userid: 571320, serverId: 1, armyId: 999, wid: 10501, time,
      defenderView: false, pvp: null, pvpMerit: 50,
      heroSnapshot: [{ heroId: 100001, pos: 'base' }, { heroId: 100002, pos: 'middle' }],
    });
    world.mapBattleFeed = () => [
      { id: 11, wid: 10501, time: now - 20, sweep: false, develop: false },
      { id: 12, wid: 10501, time: now - 10, sweep: false, develop: false },
    ];
    world.getBattle = id => id === 11 ? raw(11, now - 20) : (id === 12 ? raw(12, now - 10) : null);
    world.battleStreakBanner = () => ({ count: 2, xwc: 12300 });
    world.getCharacter = () => ({ userid: 571320, name: '诸葛亮', unionId: 0 });
    const records = fa.winRecords(1, 519900, now);
    assert.strictEqual(records.length, 1);
    const info = JSON.parse(records[0]);
    assert.strictEqual(info.length, 22);
    assert.strictEqual(info[0], 571320);
    assert.strictEqual(info[1], now - 10);
    assert.strictEqual(info[3], '诸葛亮');
    assert.strictEqual(info[11], 1);
    assert.strictEqual(info[12], 2);
    assert.strictEqual(info[13], 123);
    assert.deepStrictEqual(info.slice(14, 20), [0, 100001, 0, 100002, -1, 0]);
    assert.strictEqual(info[20], 0);
    assert.strictEqual(info[21], 0);
  } finally {
    world.getBattle = origGetBattle;
    world.battleStreakBanner = origStreak;
    world.getCharacter = origChar;
    world.mapBattleFeed = origFeed;
    me.battleEvents = origBE;
  }
  console.log('fight_area rows/725 union reply/5207 win records verified');
} finally {
  world.mapBattleFeed = origFeed;
  me.battleEvents = origBE;
}
