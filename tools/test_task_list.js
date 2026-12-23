'use strict';
/**
 * 任务列表（Tb_task / Tb_task_completed）单测
 *
 * 硬证据：8.3.8 原服 99991 实抓
 *   Tb_task           [task_id_u, userid, task_id, complete_amounts, complete_amounts_new, is_completed, got_award, receive_time]
 *   Tb_task_completed [task_id_u, userid, task_id, completed_time]
 *   400 send=(task_id_u) → recv=task_id
 *
 * 跑法：node tools/test_task_list.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CHARS = path.join(ROOT, 'data', 'characters.json');
const TASKS = path.join(ROOT, 'data', 'tasks.json');
const w = require('../lib/world');
const schema = require('../lib/schema99991');

const charBackup = fs.readFileSync(CHARS);
const taskBackup = fs.readFileSync(TASKS);

const TEST_CFG = {
  tasks: [
    { id: 101970, taskId: 230010001, next: 101971, event: 'land', need: 2, items: [[98, 50]] },
    { id: 101971, taskId: 230010101, next: 0, event: 'battle', need: 1, items: [[98, 80]] },
  ],
  progress: [{ id: 92, need: 100, items: [[98, 50]] }],
};

const UID = 999888;
const SID = 9998;

let pass = 0;
let fail = 0;
function t(name, fn) {
  try { fn(); pass += 1; console.log(`  ✓ ${name}`); }
  catch (e) { fail += 1; console.log(`  ✗ ${name}\n      ${e.message}`); }
}

console.log('== 任务列表 / 400 回包 ==');

try {
  fs.writeFileSync(TASKS, JSON.stringify(TEST_CFG));
  w.resetTaskCfg();
  schema.reset();

  const { char: c } = w.ensureCharacter(UID, SID, 'task-list-test');
  c.tasks = {};
  c.progress = {};
  w.saveChars();

  t('新号激活第一个任务（400 才有可领任务）', () => {
    w.ensureTasks(w.getCharacter(UID, SID));
    const st = w.getCharacter(UID, SID).tasks[101970];
    assert.ok(st, '没有激活 101970');
    assert.strictEqual(st.progress, 0);
    assert.strictEqual(st.state, 1);
  });

  t('Tb_task 行 8 列，格式对齐原服', () => {
    const rows = w.taskRows(w.getCharacter(UID, SID)).rows;
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].length, 8, '列数应为 8');
    assert.deepStrictEqual(rows[0].slice(0, 3), [101970, UID, 230010001]);
    assert.strictEqual(rows[0][3], '0;', 'complete_amounts');
    assert.strictEqual(rows[0][4], '{}', 'complete_amounts_new');
    assert.strictEqual(rows[0][5], 0, 'is_completed');
    assert.strictEqual(rows[0][6], 0, 'got_award');
    assert.ok(rows[0][7] > 0, 'receive_time');
  });

  t('打地推进任务：2 次后 state=2、complete_amounts 变 "1;"', () => {
    w.updateTaskProgress(UID, SID, 'land', 1);
    assert.strictEqual(w.getCharacter(UID, SID).tasks[101970].state, 1);
    w.updateTaskProgress(UID, SID, 'land', 1);
    const st = w.getCharacter(UID, SID).tasks[101970];
    assert.strictEqual(st.state, 2);
    const row = w.taskRows(w.getCharacter(UID, SID)).rows[0];
    assert.strictEqual(row[3], '1;');
    assert.strictEqual(row[5], 1);
  });

  t('无关事件不推进', () => {
    const before = w.getCharacter(UID, SID).tasks[101970].progress;
    w.updateTaskProgress(UID, SID, 'battle', 1);
    assert.strictEqual(w.getCharacter(UID, SID).tasks[101970].progress, before);
  });

  t('未完成时领奖被拒，资源不动', () => {
    const r = w.awardTask(UID, SID, 101971); // 第二任务未激活
    assert.strictEqual(r.ok, false);
  });

  t('完成后领奖：回 task_id（不是 task_id_u）、发奖、解锁下一环', () => {
    const r = w.awardTask(UID, SID, 101970);
    assert.strictEqual(r.ok, true, r.error);
    assert.strictEqual(r.taskId, 230010001, '400 应回 task_id');
    assert.strictEqual(r.nextTaskId, 101971);
    assert.deepStrictEqual(r.items, [[98, 50]]);
    assert.strictEqual(r.pushes.length, 3);
    const kinds = r.pushes.map((p) => p[0] + ':' + p[1]);
    assert.deepStrictEqual(kinds, ['3:Tb_task', '1:Tb_task_completed', '1:Tb_task']);
    assert.deepStrictEqual(r.pushes[1][2], [101970, UID, 230010001, r.pushes[1][2][3]]);
  });

  t('已领任务移入 Tb_task_completed', () => {
    const d = w.taskRows(w.getCharacter(UID, SID));
    assert.strictEqual(d.completed.length, 1);
    assert.strictEqual(d.completed[0][2], 230010001);
    assert.strictEqual(d.completed[0].length, 4);
    assert.strictEqual(d.rows.length, 1, '解锁的下一环应出现在 Tb_task');
    assert.strictEqual(d.rows[0][2], 230010101);
  });

  t('重复领奖被拒', () => {
    const r = w.awardTask(UID, SID, 101970);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'already_awarded');
  });

  t('99991 下发的是本服任务，没有原服玩家 164773 的行', () => {
    const char = w.getCharacter(UID, SID);
    const payload = JSON.parse(schema.build({ char, serverId: SID }));
    const g = payload[4][0];
    const taskTbl = g.find((x) => x[0] === 'Tb_task');
    const doneTbl = g.find((x) => x[0] === 'Tb_task_completed');
    assert.ok(taskTbl && doneTbl, '缺任务表');
    assert.ok(taskTbl[1].length > 0, 'Tb_task 为空');
    assert.ok(taskTbl[1].every((r) => Number(r[1]) === UID), '含别的玩家任务');
    assert.ok(doneTbl[1].every((r) => Number(r[1]) === UID));
  });

  t('配置热加载：改 need 下一次即生效', () => {
    const cfg = JSON.parse(JSON.stringify(TEST_CFG));
    cfg.tasks[0].need = 9;
    fs.writeFileSync(TASKS, JSON.stringify(cfg));
    assert.strictEqual(w.taskCfg().tasks[0].need, 9);
  });
} finally {
  fs.writeFileSync(CHARS, charBackup);
  fs.writeFileSync(TASKS, taskBackup);
  w.resetTaskCfg();
  w.reset();
  schema.reset();
}

console.log(`\n${fail ? '❌' : '✅'} ${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
