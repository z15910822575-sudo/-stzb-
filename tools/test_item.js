'use strict';
/**
 * 道具入背包自测（Tb_user_item）
 *
 * 覆盖：
 *   1. 首次领取 → 建行、created=true
 *   2. 同 item_id 再领 → 累加、不新建行
 *   3. Tb_user_item 行 8 列、列序与原服模板一致
 *   4. schema build 只下发我们自己的道具（原服模板 3 行被剔除）
 *   5. 多道具并存 + 非法入参拒绝
 *
 * 用法：node tools/test_item.js
 * 会临时改写 data/characters.json，跑完恢复原样。
 */
const fs = require('fs');
const path = require('path');

const CHAR = path.join(__dirname, '..', 'data', 'characters.json');
const backup = fs.existsSync(CHAR) ? fs.readFileSync(CHAR, 'utf8') : null;

const UID = 888888;
const SID = 9999;

function seed() {
  const c = {
    userid: UID, serverId: SID, name: '道具测试', cityWid: 3870472,
    createTime: 1795745235,
    res: { hufu: 0, wood: 1, stone: 1, iron: 1, food: 1, money: 1 },
    heroes: [], armies: [], builds: [], items: [],
  };
  fs.writeFileSync(CHAR, JSON.stringify({ [`${UID}:${SID}`]: c }, null, 2), 'utf8');
}

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? '  ' + extra : ''}`); }
}

try {
  seed();
  const world = require(path.join(__dirname, '..', 'lib', 'world'));
  const schema = require(path.join(__dirname, '..', 'lib', 'schema99991'));

  console.log('== 1. 首次入库 ==');
  const r1 = world.addItem(UID, SID, 2000100015, 3);
  ok('返回 ok', r1.ok === true, JSON.stringify(r1));
  ok('created=true', r1.created === true);
  ok('数量 3', r1.item.num === 3, String(r1.item.num));
  ok('repo_type 0', r1.item.repoType === 0);
  ok('itemId 正确', Number(r1.item.itemId) === 2000100015);

  console.log('== 2. 同 item_id 累加 ==');
  const r2 = world.addItem(UID, SID, 2000100015, 2);
  ok('created=false', r2.created === false);
  ok('数量累加到 5', r2.item.num === 5, String(r2.item.num));
  ok('没新建第二行', world.getCharacter(UID, SID).items.length === 1,
    String(world.getCharacter(UID, SID).items.length));

  console.log('== 3. 行结构与列序 ==');
  const cols = schema.tableColumns('Tb_user_item');
  ok('8 列', cols.length === 8, String(cols.length));
  ok('列序 = id,item_id,userid,repo_type,item_num,valid_time,season_item,get_time',
    cols.join(',') === 'id,item_id,userid,repo_type,item_num,valid_time,season_item,get_time', cols.join(','));
  const row = schema.itemRow(world.getCharacter(UID, SID), r2.item);
  ok('能取到行', Array.isArray(row), JSON.stringify(row));
  ok('行长度 8', row && row.length === 8, row && String(row.length));
  ok('id 匹配', Number(row[0]) === Number(r2.item.id));
  ok('item_id 匹配', Number(row[1]) === 2000100015);
  ok('userid 匹配', Number(row[2]) === UID);
  ok('item_num=5', Number(row[4]) === 5, String(row[4]));

  console.log('== 4. 登录下发只含自己的道具 ==');
  const idx = schema.tableIndex(world.getCharacter(UID, SID));
  const rows = idx['Tb_user_item'] || [];
  ok('只有 1 行', rows.length === 1, String(rows.length));
  ok('不是原服模板那行(2000100014)', rows.every((r) => Number(r[1]) !== 2000100014));

  console.log('== 5. 多道具 / 非法入参 ==');
  const r3 = world.addItem(UID, SID, 2000100016, 104);
  ok('第二个道具入库', r3.ok && r3.created === true);
  ok('共 2 行', world.getCharacter(UID, SID).items.length === 2);
  ok('itemCount 2000100016 = 104', world.itemCount(UID, SID, 2000100016) === 104);
  ok('itemCount 不存在 = 0', world.itemCount(UID, SID, 12345678) === 0);
  ok('数量 0 被拒', world.addItem(UID, SID, 2000100015, 0).ok === false);
  ok('itemId 空被拒', world.addItem(UID, SID, 0, 5).ok === false);
  ok('角色不存在被拒', world.addItem(1, 1, 2000100015, 1).ok === false);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
} finally {
  if (backup !== null) fs.writeFileSync(CHAR, backup, 'utf8');
  else fs.existsSync(CHAR) && fs.unlinkSync(CHAR);
  console.log('存档已恢复');
}

process.exitCode = fail ? 1 : 0;
