'use strict';
// Exercise the native login layouts against an isolated data directory.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const config = process.env.STZB_TEST_CONFIG_DIR || path.join(root, 'data');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-season-login-'));
try {
  fs.cpSync(path.join(root,'config'),path.join(tmp,'config'),{recursive:true});
  fs.cpSync(path.join(root, 'lib'), path.join(tmp, 'lib'), { recursive: true });
  const data = path.join(tmp, 'data');
  fs.mkdirSync(data);
  // Only static configuration is linked. Mutable player files are created below.
  const configs = ['hero_exp_need','city_siege_config','garrison_city_cfg','fort_native','fort_levels',
    'land_defenders','city_defenders','policy_cfg','hero_cfg','hero_skills','hero_ref','hero_star',
    'world','build_cfg','build_cost','build_res','land_production','power_value','skill_table',
    'affair_cfg','alliance-city-production','card_pack','custom_heroes','economy_market','gacha_pity',
    'game_asset_catalog','hero_type_features','hero_type_innate','login_rewards','nation_strategy_config',
    'recruit_timing','renown_native','scenic_map','skill_periodic','tianxia_cfg','world_event_tags',
    'taishi_s1','taishi_camps_s1','taishi_native_armies','gear_config','battle_skill_rules','land_info_template','game_config','hero_hp','hero_type_cfg','b_class'];
  for (const name of [...configs.map(n => n + '.json'), 'table_schema_99991.txt']) {
    const src = path.resolve(config, name);
    if (fs.existsSync(src)) fs.symlinkSync(src, path.join(data, name));
  }
  fs.mkdirSync(path.join(data, 'map', 'instance'), { recursive: true });
  for (const name of ['layers', 'template']) {
    const src = path.resolve(config, 'map', name);
    if (fs.existsSync(src)) fs.symlinkSync(src, path.join(data, 'map', name), 'dir');
  }
  fs.mkdirSync(path.join(data, 'seasons', 's2'), { recursive: true });
  for (const name of ['map-rules.json', 'defenders.json', 'hero-exchanges.json'])
    fs.copyFileSync(path.join(root, 'data', 'seasons', 's2', name), path.join(data, 'seasons', 's2', name));
  fs.writeFileSync(path.join(data, 'servers.json'), JSON.stringify([
    { id: 1, name: '一区', season: 's1', openTime: 1700000000 },
    { id: 2, name: '二区', season: 's2', openTime: 1700000001 },
  ]));
  for (const name of ['characters', 'lands', 'battles'])
    fs.writeFileSync(path.join(data, name + '.json'), '{}');
  const { selectionPacket } = require(path.join(tmp, 'lib/role-creation'));
  const identity = require(path.join(tmp, 'lib/card-pack-seasons'));
  const schema = require(path.join(tmp, 'lib/schema99991'));
  for (const [id, season] of [[1, 1], [2, 2]]) {
    const selection = selectionPacket(900001, id, 1700000002);
    assert.equal(selection[7], season);
    assert.equal(selection[8], 2001);
    assert.equal(selection[20], id);
    assert.equal(identity.classicServerListConfigId({season: season === 2 ? 's2' : 's1'}, 2300), season === 2 ? 2 : 2300);
    const login = JSON.parse(schema.build({ char: null, serverId: id }));
    assert.equal(login[3], 2001);
    const param = login[4][0].find(row => row[0] === 'Tb_sys_param')[1].find(row => Number(row[0]) === 12);
    assert.equal(String(param[1]), String(season));
  }
  const world = require(path.join(tmp, 'lib/world'));
  const { char } = world.ensureCharacter(900001, 2, '测试');
  const full = JSON.parse(schema.build({ char, serverId: 2 }));
  const special = full[4][0].find(row => row[0] === 'Tb_junxian_special_weather');
  assert.deepEqual(special[1], [], 'login must not invent an active disaster');
  const red = full[4][0].find(row => row[0] === 'Tb_user_red_dot_new')[1][0];
  const cols = schema.tableColumns('Tb_user_red_dot_new');
  const permanent = JSON.parse(red[cols.indexOf('red_dot_permanent_0')]);
  const completed = require(path.join(tmp, 'lib/b-class')).seasonProgress(1700000001, 2).filter(r => r.state === 1);
  assert.equal(String(permanent['5541'] || '').split(',').filter(Boolean).length, completed.length);
  console.log('PASS S1/S2 selection, login configuration, season parameters and S2 progress display record');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
