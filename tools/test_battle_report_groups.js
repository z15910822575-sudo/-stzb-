'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-report-groups-'));
try {
  fs.cpSync(path.join(root, 'lib'), path.join(tmp, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'data'));
  for (const file of [
    'alliance-city-production.json', 'battle_skill_rules.json', 'card_pack.json',
    'city_defenders.json', 'city_siege_config.json', 'custom_heroes.json',
    'economy_market.json', 'fort_levels.json', 'fort_native.json', 'hero_cfg.json',
    'hero_exp_need.json', 'hero_star.json', 'hero_type_cfg.json', 'land_defenders.json',
    'login_rewards.json', 'nation_strategy_config.json', 'policy_cfg.json', 'recruit_timing.json',
    'renown_native.json', 'skill_periodic.json', 'skill_table.json', 'tianxia_cfg.json',
    'battle_report_skeleton.json', 'table_schema_99991.txt',
  ]) fs.copyFileSync(path.join(root, 'data', file), path.join(tmp, 'data', file));
  fs.symlinkSync(path.join(root, 'data/map'), path.join(tmp, 'data/map'), 'dir');
  const hero = [{ id: 11, heroId: 100741, pos: 'base', level: 10, hp: 1000 }];
  const base = { time: 1, serverId: 1, wid: 5150816, level: 1, win: false,
    heroSnapshot: hero, attackerSnapshot: hero, defenderSnapshot: [hero],
    pvp: { city: true, attackerUid: 1, defenderUid: 2 }, pvpCombat: true };
  const records = { 100: { ...base, id: 100, userid: 1, joinId: 100 } };
  for (let id = 101; id <= 105; id++) records[id] = {
    ...base, id, userid: 2, armyId: [31, 32, 33, 34, 31][id - 101], joinId: 100, defenderView: true,
  };
  records[106] = { ...base, id: 106, userid: 3, joinId: 100, defenderView: true };
  fs.writeFileSync(path.join(tmp, 'data/battles.json'), JSON.stringify(records));
  fs.writeFileSync(path.join(tmp, 'data/battles.json.log'), '');
  const world = require(tmp + '/lib/world'), schema = require(tmp + '/lib/schema99991');
  const state = require(tmp + '/lib/tcp-session-state');
  const col = schema.tableColumns('Tb_battle_report_defend').indexOf('join_id');
  const armyCol = schema.tableColumns('Tb_battle_report_defend').indexOf('armyid');
  assert(col >= 0 && armyCol >= 0);
  const clientKeys = new Set();
  for (let id = 101; id <= 105; id++) {
    const b = world.getBattle(id);
    assert.equal(world.battleDisplayJoinId(b), 101);
    const row = schema.battleIndexRow(b);
    assert.equal(row[col], 101);
    assert.equal(row[armyCol], 31);
    clientKeys.add(String(row[armyCol]) + String(row[col]));
    assert.equal(b.armyId, [31, 32, 33, 34, 31][id - 101]);
    assert.equal(world.battleReportOf(b, null).join_id, 101);
  }
  assert.equal(clientKeys.size, 1);
  assert.equal(world.battleDisplayJoinId(world.getBattle(100)), 100);
  assert.equal(world.battleDisplayJoinId(world.getBattle(106)), 106);
  assert(state.TABLES.includes('Tb_battle_report_defend'));
  console.log('PASS 五条防守战报索引、详情与跨账号折叠隔离');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
