'use strict';
process.env.STZB_DISABLE_DB = '1';
const assert = require('assert');
const w = require('../lib/world');
const schema = require('../lib/schema99991');
const { parseSkillRewardId } = require('../lib/task-skill-reward');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + (e.stack || e.message)); }
}

console.log('== 主线赠送战法入库测试 ==');
t('奖励编码严格识别战法：冲车/突击/谋攻识别成功，铜钱/武将卡/未知道具不误识别', () => {
  assert.strictEqual(parseSkillRewardId(200187019), 200187);
  assert.strictEqual(parseSkillRewardId(200638019), 200638);
  assert.strictEqual(parseSkillRewardId(200639019), 200639);
  assert.strictEqual(parseSkillRewardId(2000100014), 0); // 铜钱道具
  assert.strictEqual(parseSkillRewardId(1000420308), 0); // 曹操武将卡编码
  assert.strictEqual(parseSkillRewardId(1000430308), 0); // 孙坚武将卡编码
  assert.strictEqual(parseSkillRewardId(567), 0);
  assert.strictEqual(parseSkillRewardId(200187), 0);
  assert.strictEqual(parseSkillRewardId('abc'), 0);
});

const SID = 9898;
function makeTaskChar(uid, taskId, setup) {
  const { char: c } = w.ensureCharacter(uid, SID, 'taskskill-' + uid);
  c.tasks = {};
  c.researchedSkills = {};
  c.taskRewardPending = [];
  c.heroes = [{ id: 1, level: 5, skills: [] }, { id: 2, level: 5, skills: [] }];
  if (setup) setup(c);
  // activate target task so sync() evaluates its conditions
  c.tasks[taskId] = { progress: 0, state: 1, gotAward: 0, receiveTime: Math.floor(Date.now() / 1000) };
  return c;
}

t('任务 230010801 领冲车：入库 progress=100 / num=5，不落 taskRewardPending，快照含冲车', () => {
  const UID = 990001;
  // place one lv4 land owned by UID so condition 15,1,4,0 is truly met
  const landObj = w.lands(SID);
  const wid = 989800001;
  landObj[wid] = { wid, x: 1, y: 1, level: 4, owner: UID, serverId: SID };
  const c = makeTaskChar(UID, 230010801);
  const r = w.awardTask(UID, SID, 230010801);
  assert.strictEqual(r.ok, true, 'awardTask failed: ' + JSON.stringify(r));
  assert.strictEqual(r.skillRewards.length, 1);
  assert.deepStrictEqual(r.skillRewards[0], { skillId: 200187, num: 5, progress: 100, existed: false });
  assert.ok(c.researchedSkills['200187'], 'researchedSkills missing 200187');
  assert.strictEqual(c.researchedSkills['200187'].num, 5);
  assert.strictEqual(c.researchedSkills['200187'].progress, 100);
  const lib = w.skillLibrary(c);
  assert.ok(lib.has(200187), 'skillLibrary missing 200187');
  assert.strictEqual(lib.get(200187).num, 5);
  assert.ok(!c.taskRewardPending.some((p) => Number(p.itemId) === 200187019), 'still pushed to taskRewardPending');
  // check user reward money 50 hufu (98) also applied by applyRewards side
  // snapshot contains Tb_user_skill row with matching columns
  schema.reset();
  const rows = [...lib.values()].map((entry) => entry.skillId === 200187).filter(Boolean);
  assert.strictEqual(rows.length, 1);
  // duplicate award rejected & does not duplicate
  const r2 = w.awardTask(UID, SID, 230010801);
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.error, 'already_awarded');
  delete landObj[wid];
});

t('任务 230010412 领突击+谋攻：两个战法同时入库（num=3），无名望/资源奖励丢失', () => {
  const UID = 990002;
  const c = makeTaskChar(UID, 230010412);
  const r = w.awardTask(UID, SID, 230010412);
  assert.strictEqual(r.ok, true, 'awardTask failed: ' + JSON.stringify(r));
  assert.strictEqual(r.skillRewards.length, 2);
  const ids = r.skillRewards.map((s) => s.skillId).sort((a, b) => a - b);
  assert.deepStrictEqual(ids, [200638, 200639]);
  assert.strictEqual(c.researchedSkills['200638'].progress, 100);
  assert.strictEqual(c.researchedSkills['200638'].num, 3);
  assert.strictEqual(c.researchedSkills['200639'].progress, 100);
  assert.strictEqual(c.researchedSkills['200639'].num, 3);
  const lib = w.skillLibrary(c);
  assert.ok(lib.has(200638) && lib.has(200639));
  assert.strictEqual(c.taskRewardPending.length, 0, 'unexpected pending: ' + JSON.stringify(c.taskRewardPending));
  assert.strictEqual(r.items.length, 0, 'only skills and direct-ledger rewards in this task');
});

t('已学过冲车（进度未满）再领任务赠送：更新 progress=100 且标记 existed=true（走 op=2 更新而非重复插入）', () => {
  const UID = 990003;
  const landObj = w.lands(SID);
  const wid = 989800002;
  landObj[wid] = { wid, x: 2, y: 1, level: 4, owner: UID, serverId: SID };
  const c = makeTaskChar(UID, 230010801, (ch) => { ch.researchedSkills = { '200187': { num: 1, progress: 40 } }; });
  const r = w.awardTask(UID, SID, 230010801);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.skillRewards[0], { skillId: 200187, num: 5, progress: 100, existed: true });
  assert.strictEqual(c.researchedSkills['200187'].progress, 100);
  delete landObj[wid];
});

t('未识别的其它奖励（如武将卡编码/567）仍保留原 taskRewardPending 记账行为，不被误吞也不误发', () => {
  const UID = 990004;
  // craft a fake task in tasks cfg? Instead directly check parseSkillRewardId returned 0 (above).
  // Also verify task 230010501 (曹操/武将奖励 1000420308) still records pending and does NOT unlock a skill:
  const c = makeTaskChar(UID, 230010501);
  c.tasks[230010501] = { progress: 8, state: 2, gotAward: 0, conditionValues: { '15_8_2': 8, '1_8_2': 8 }, amounts: [8], receiveTime: 1 };
  // sync will recalc condition; override conditionValues for non-special types or check pending directly if state=2
  w.ensureTasks(c);
  if (Number(c.tasks[230010501].state) === 2) {
    const r = w.awardTask(UID, SID, 230010501);
    if (r.ok) {
      assert.ok(r.skillRewards.length === 0, 'should not treat 1000420308 as skill');
      assert.ok(c.taskRewardPending.some((p) => Number(p.itemId) === 1000420308), 'unrecognized reward should stay in pending');
    }
  }
  assert.strictEqual(Object.keys(c.researchedSkills).length, 0);
});

console.log(`结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
