'use strict';
/**
 * 道具消耗 / 任务领奖 / 进度领奖 单测
 *   node tools/test_tasks_items.js
 *
 * 背景：400 / 872 / 6059 三个 handler 原来是「不看任何前置条件直接 addRes」的占位代码，
 *       等于无限刷资源。本测试锁死三件事：
 *         1) 道具必须真持有才能消耗，数量不足/不持有 → 拒绝且不扣
 *         2) 任务必须「已完成待领」才能发奖，配置里没有的任务 → 拒绝
 *         3) 进度必须达标才能发奖
 *       并且被拒绝时**资源一分都不能动**（这是原 bug 的回归防线）。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const w = require('../lib/world');

let passed = 0;
function ok(name, fn) {
  try { fn(); passed++; console.log(`  OK   ${name}`); }
  catch (e) { console.error(`  FAIL ${name}: ${e.message}`); process.exitCode = 1; }
}

console.log('== 道具消耗 / 任务领奖 单测 ==');

const CHAR_FILE = w.CHAR_FILE;
const TASK_FILE = path.join(path.dirname(CHAR_FILE), 'tasks.json');
const charBackup = fs.readFileSync(CHAR_FILE);
const taskBackup = fs.existsSync(TASK_FILE) ? fs.readFileSync(TASK_FILE) : null;

const uid = 999777666;
const sid = 9997;
const ITEM = 2000100014;   // 原服实抓、已在白名单里的合法 item_id

try {
  // 测试用任务配置（生产环境 data/tasks.json 允许为空 → 全部拒绝）
  fs.writeFileSync(TASK_FILE, JSON.stringify({
    tasks: [
      { id: 101967, next: 230010001, items: [[1, 2000], [5, 200]] },
      { id: 230010001, next: 0, items: [] },
    ],
    progress: [
      { id: 92, need: 100, items: [[1, 500]] },
    ],
  }, null, 2));
  w.resetTaskCfg();

  const { char: c } = w.ensureCharacter(uid, sid, 'task-test');
  c.items = [];
  c.tasks = {};
  c.progress = {};
  c.res = { hufu: 0, wood: 0, stone: 0, iron: 0, food: 0, money: 0, yufu: 0 };
  c.resTime = Math.floor(Date.now() / 1000);
  w.saveChars();

  const resOf = () => {
    const cc = w.getCharacter(uid, sid);
    return Number((cc.res || {}).wood) || 0;
  };

  /* ---------- 一、道具消耗 ---------- */

  ok('不持有该道具 → 拒绝（item_not_owned）', () => {
    const r = w.consumeItem(uid, sid, ITEM, 1);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'item_not_owned');
    assert.strictEqual(w.itemCount(uid, sid, ITEM), 0);
  });

  w.addItem(uid, sid, ITEM, 1);

  ok('持有 1 个、请求 2 个 → 拒绝（item_not_enough）且不扣减', () => {
    const r = w.consumeItem(uid, sid, ITEM, 2);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'item_not_enough');
    assert.strictEqual(w.itemCount(uid, sid, ITEM), 1, '拒绝时不能扣减');
  });

  ok('持有 1 个、消耗 1 个 → 扣到 0 并删除行（removed=true）', () => {
    const r = w.consumeItem(uid, sid, ITEM, 1);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.left, 0);
    assert.strictEqual(r.removed, true);
    assert.strictEqual(w.itemCount(uid, sid, ITEM), 0);
    const cc = w.getCharacter(uid, sid);
    assert.ok(!(cc.items || []).some((x) => Number(x.itemId) === ITEM), '数量为 0 的道具行应从背包移除');
  });

  w.addItem(uid, sid, ITEM, 3);
  ok('持有 3 个、消耗 1 个 → 剩 2、不删行', () => {
    const r = w.consumeItem(uid, sid, ITEM, 1);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.left, 2);
    assert.strictEqual(r.removed, false);
    assert.strictEqual(w.itemCount(uid, sid, ITEM), 2);
  });

  /* ---------- 二、任务领奖 ---------- */

  ok('配置里没有的任务 → 拒绝（task_not_configured），资源不动', () => {
    const before = resOf();
    const r = w.awardTask(uid, sid, 999999);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'task_not_configured');
    assert.strictEqual(resOf(), before, '被拒时资源必须保持不变（原 bug 防线）');
  });

  ok('任务未完成（state=1）→ 拒绝（task_not_completed）', () => {
    const cc = w.getCharacter(uid, sid);
    cc.tasks[101967] = { progress: 0, state: 1, gotAward: 0 };
    w.saveChars();
    const before = resOf();
    const r = w.awardTask(uid, sid, 101967);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'task_not_completed');
    assert.strictEqual(resOf(), before);
  });

  ok('任务已完成待领（state=2）→ 发放并标记已领、解锁 next', () => {
    const cc = w.getCharacter(uid, sid);
    cc.tasks[101967] = { progress: 1, state: 2, gotAward: 0 };
    w.saveChars();
    const r = w.awardTask(uid, sid, 101967);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.taskId, 101967);
    assert.strictEqual(r.nextTaskId, 230010001);
    assert.deepStrictEqual(r.items, [[1, 2000], [5, 200]]);
    const after = w.getCharacter(uid, sid);
    assert.strictEqual(Number(after.tasks[101967].gotAward), 1, '领取后必须标记已领');
    assert.strictEqual(Number(after.tasks[101967].state), 3);
    assert.ok(after.tasks[230010001], '必须解锁下一环任务');
  });

  ok('重复领同一任务 → 拒绝（already_awarded），资源不再增加', () => {
    const before = resOf();
    const r = w.awardTask(uid, sid, 101967);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'already_awarded');
    assert.strictEqual(resOf(), before);
  });

  /* ---------- 三、进度领奖 ---------- */

  ok('配置里没有的进度 → 拒绝（progress_not_configured）', () => {
    const before = resOf();
    const r = w.claimProgress(uid, sid, 88888);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'progress_not_configured');
    assert.strictEqual(resOf(), before);
  });

  ok('进度未达标（value<need）→ 拒绝（progress_not_reached）', () => {
    const cc = w.getCharacter(uid, sid);
    cc.progress[92] = { value: 30, gotAward: 0 };
    w.saveChars();
    const before = resOf();
    const r = w.claimProgress(uid, sid, 92);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'progress_not_reached');
    assert.deepStrictEqual([r.value, r.need], [30, 100]);
    assert.strictEqual(resOf(), before);
  });

  ok('进度达标 → 发放，回包 value=need', () => {
    const cc = w.getCharacter(uid, sid);
    cc.progress[92] = { value: 100, gotAward: 0 };
    w.saveChars();
    const r = w.claimProgress(uid, sid, 92);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.value, 100);
    assert.deepStrictEqual(r.items, [[1, 500]]);
    assert.strictEqual(Number(w.getCharacter(uid, sid).progress[92].gotAward), 1);
  });

  ok('重复领进度 → 拒绝（already_awarded）', () => {
    const r = w.claimProgress(uid, sid, 92);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, 'already_awarded');
  });

  /* ---------- 四、空配置（生产默认态）必须全部拒绝 ---------- */

  ok('data/tasks.json 为空时，任何任务/进度一律拒绝（不发资源）', () => {
    fs.writeFileSync(TASK_FILE, JSON.stringify({ tasks: [], progress: [] }));
    w.resetTaskCfg();
    const before = resOf();
    assert.strictEqual(w.awardTask(uid, sid, 101967).ok, false);
    assert.strictEqual(w.claimProgress(uid, sid, 92).ok, false);
    assert.strictEqual(resOf(), before, '空配置下绝不能发出任何资源');
  });
} finally {
  fs.writeFileSync(CHAR_FILE, charBackup);
  if (taskBackup) fs.writeFileSync(TASK_FILE, taskBackup);
  else if (fs.existsSync(TASK_FILE)) fs.unlinkSync(TASK_FILE);
  w.resetTaskCfg();
  w.reset();
}

console.log(`通过 ${passed} 项；存档与 tasks.json 已恢复`);
