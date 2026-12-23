'use strict';
// Run against a disposable copy so login preparation can never alter live saves.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const root = path.resolve(__dirname, '..');

if (!process.argv[2]) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-perf-test-'));
  try {
    for (const dir of ['lib', 'data']) {
      fs.cpSync(path.join(root, dir), path.join(temp, dir), {
        recursive: true,
        filter: source => !['portrait_assets', 'portrait_updates', 'portrait_native_refresh',
          '_config_backups'].includes(path.basename(source))
      });
    }
    const result = spawnSync(process.execPath, [__filename, temp], { stdio: 'inherit' });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
} else {
  const copy = path.resolve(process.argv[2]);
  assert.notStrictEqual(copy, root);
  // Resource and renown rows depend on the current second.
  const fixedNow = Date.now();
  Date.now = () => fixedNow;
  const world = require(path.join(copy, 'lib/world'));
  const schema = require(path.join(copy, 'lib/schema99991'));
  const logger = require(path.join(copy, 'lib/logger'));
  const normalize = row => row?.map(value => {
    const now = Math.floor(Date.now() / 1000);
    if (typeof value === 'number' && Math.abs(value - now) < 10) return '<now>';
    if (typeof value === 'string') return value.replace(/\b1[0-9]{9}\b/g,
      s => Math.abs(Number(s) - now) < 10 ? '<now>' : s);
    return value;
  });
  const same = (a, b) => assert.deepStrictEqual(normalize(a), normalize(b));
  let count = 0;
  for (const char of Object.values(world.allChars())) {
    const tables = schema.tableIndex(char);
    const user = schema.userUnionRows(char);
    same(user.Tb_user, tables.Tb_user?.[0]);
    same(user.Tb_user_union_attr, tables.Tb_user_union_attr?.[0]);
    for (const army of char.armies || []) {
      same(schema.armyRow(char, army) || undefined,
        tables.Tb_army?.find(row => Number(row[0]) === Number(army.armyId)));
    }
    for (const hero of (char.heroes || []).filter((_, i) => i % 37 === 0)) {
      same(schema.heroRow(char, hero) || undefined,
        tables.Tb_hero?.find(row => Number(row[0]) === Number(hero.id)));
      same(schema.heroTempRow(char, hero) || undefined,
        tables.Tb_hero_temp?.find(row => Number(row[0]) === Number(hero.id)));
    }
    for (const item of (char.items || []).slice(0, 3)) {
      same(schema.itemRow(char, item) || undefined,
        tables.Tb_user_item?.find(row => Number(row[0]) === Number(item.id)));
    }
    const copyChar = JSON.parse(JSON.stringify(char));
    const expected = (copyChar.heroes || []).map(h => world.barracksLevel(copyChar, world.heroCityWid(copyChar, h)));
    world.syncBarracksLv(copyChar);
    assert.deepStrictEqual(copyChar.heroes.map(h => h.barracksLv), expected);
    count++;
  }
  logger.clear();
  for (let i = 0; i < 6500; i++) logger.tcp({ direction: 'out', n: i });
  assert.deepStrictEqual(logger.recent(3).map(e => e.n), [6497, 6498, 6499]);
  assert.strictEqual(logger.recent(5000).length, 3000);
  assert.strictEqual(logger.recent(5000)[0].n, 3500);
  logger.clear();
  assert.deepStrictEqual(logger.recent(5), []);
  logger.system('after clear');
  assert.strictEqual(logger.recent(1)[0].message, 'after clear');
  console.log('Performance regression checks passed for', count, 'characters');
}
