'use strict';

const fs = require('fs');
const path = require('path');

const STEP = 1000;
const MIN_POWER = 5000; // 5000 势力值为第一档
const AMOUNT = 10000;
const CAP = 200000; // 2026-12-25 用户口径：20 万虎符封顶
const MAX_STEPS = Math.floor(CAP / AMOUNT);

function earnedSteps(power) {
  const p = Number(power);
  if (!Number.isFinite(p) || p < MIN_POWER) return 0;
  return Math.min(MAX_STEPS, 1 + Math.floor((p - MIN_POWER) / STEP));
}

// A separate durable ledger keeps claims independent of current land ownership.
// Mail is flushed first; deterministic source keys make retries after a crash safe.
class PowerRewards {
  constructor({ file, mail, notify = () => {} }) {
    Object.assign(this, { file, mail, notify });
    this.data = null;
  }

  load() {
    if (this.data) return this.data;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (data.version !== 1 || !data.steps || typeof data.steps !== 'object')
        throw new Error('势力奖励存档格式错误');
      return (this.data = data);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      return (this.data = { version: 1, steps: {} });
    }
  }

  save(data) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, this.file);
  }

  sync(uid, sid, power) {
    uid = Number(uid); sid = Number(sid);
    if (!Number.isSafeInteger(uid) || uid <= 0 || !Number.isSafeInteger(sid) || sid <= 0) return 0;
    const target = earnedSteps(power);
    if (!target) return 0;
    const data = this.load(), key = sid + ':' + uid;
    const previous = Math.max(0, Math.min(MAX_STEPS, Math.trunc(Number(data.steps[key]) || 0)));
    if (target <= previous) return 0;
    const messages = [];
    for (let step = previous + 1; step <= target; step++) {
      const reachedPower = MIN_POWER + (step - 1) * STEP;
      messages.push(this.mail.send(uid, sid, {
        sourceKey: ['power-milestone-v1', sid, uid, step].join(':'),
        title: '势力值达成奖励', from: '系统',
        body: '势力值达到 ' + reachedPower + '，奖励 ' + AMOUNT + ' 虎符。',
        reward: [[98, AMOUNT]], deferSave: true
      }));
    }
    this.mail.flush();
    const next = { version: 1, steps: { ...data.steps, [key]: target } };
    this.save(next);
    this.data = next;
    for (const message of messages) {
      try { this.notify(uid, sid, message); }
      catch (e) { console.warn('[power-rewards] 邮件通知失败', e.message); }
    }
    return messages.length;
  }
}

module.exports = { PowerRewards, earnedSteps, STEP, MIN_POWER, AMOUNT, CAP };
