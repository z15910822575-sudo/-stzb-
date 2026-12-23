'use strict';
const assert = require('assert');
const fs = require('fs');
const Module = require('module');
const path = require('path');
const world = require('../lib/world');
const schema = require('../lib/schema99991');
const events = require('../lib/map-events');

// Exercise the actual request handler without connecting to or writing player data.
const filename = require.resolve('../lib/tcp');
const testModule = new Module(filename, module);
testModule.filename = filename;
testModule.paths = Module._nodeModulePaths(path.dirname(filename));
testModule._compile(fs.readFileSync(filename, 'utf8') +
  '\nmodule.exports.testGameHandlers = gameHandlers;\n', filename);
const char = { userid: 42, cityWid: 4470178, res: { money: 100 } };
const other = { userid: 43, cityWid: 4470179, res: { money: 200 } };
const originalGet = world.getCharacter, originalAdd = world.addRes;
try {
  world.getCharacter = uid => Number(uid) === 42 ? char : other;
  world.addRes = (uid, sid, delta) => { char.res.money += delta.money; };
  const handlers = testModule.exports.testGameHandlers({ sdkuid: 42 });
  const rows = events.rowsOf(char, 1);
  const columns = schema.tableColumns('Tb_user_map_event');
  const id = rows[0][0];
  const response = handlers[4894]([id]);
  assert.strictEqual(response.reply[0], 4894);
  assert.strictEqual(response.reply[1][0].is_finish, 1);
  assert.strictEqual(response.pushFirst, true);
  const [cmd, ops] = response.pushes[0];
  assert.strictEqual(cmd, 90005);
  const [op, table, changes] = ops[0];
  assert.strictEqual(op, 2);
  assert.strictEqual(table, 'Tb_user_map_event');
  assert.strictEqual(changes[0], 0);
  assert.strictEqual(changes[1], id);
  const updated = rows[0].slice();
  for (let i = 0; i < changes.length; i += 2) updated[changes[i]] = changes[i+1];
  assert.strictEqual(updated[columns.indexOf('is_finish')], 1);
  assert(updated[columns.indexOf('end_time')] > 0);
  assert.strictEqual(ops[1][1], 'Tb_user_res');
  assert.strictEqual(ops[1][2][3], char.res.money);
  const money = char.res.money;
  assert(handlers[4894]([id]).pushes.some(p => p[0] === 90002));
  assert.strictEqual(char.res.money, money);
  assert.strictEqual(events.rowsOf(char, 1)[0][columns.indexOf('is_finish')], 1);
  assert.strictEqual(events.rowsOf(other, 1)[0][columns.indexOf('is_finish')], 0);
  const restored = require('../lib/tcp-session-state').snapshot(0, 0,
    { Tb_user_map_event: events.rowsOf(char, 1) });
  assert(restored.some(op => op[0] === 1 && op[1] === table && op[2][0] === id));
  assert(restored.some(op => op[0] === 2 && op[1] === table &&
    op[2][1] === id && op[2][2] === columns.indexOf('is_finish') && op[2][3] === 1));
  assert.strictEqual(restored.filter(op => op[0] === 2 && op[1] === table).length, 1);
  assert(handlers[4894]([-1]).pushes.some(p => p[0] === 90002));
  assert(!handlers[3807]().pushes, 'world event query must not re-add personal rows');
} finally {
  world.getCharacter = originalGet;
  world.addRes = originalAdd;
}
console.log('Map event click updates, rewards, persistence and duplicate protection verified');
