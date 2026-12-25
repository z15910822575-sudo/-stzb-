'use strict';

const fs = require('fs');
const path = require('path');

const METRICS = { power: '势力值', merit: '武勋', siege: '攻城次数', land: '翻地数量' };
const PRIZES = [100000, 80000, 50000];
// 2026-12-25 用户口径：每日只结算势力榜、武勋榜、翻地榜；攻城榜仍展示但不发奖
const DAILY_PRIZE_METRICS = ['power', 'merit', 'land'];
const dayAt = seconds => Math.floor((seconds + 28800) / 86400);
const dayLabel = day => new Date(day * 86400000).toISOString().slice(0, 10);
const count = v => Math.max(0, Math.floor(Number(v) || 0));
const blank = () => ({ merit: 0, siege: 0, land: 0 });
const seasonKey = s => [s.id, s.season || 's1', Number(s.openTime) || 0].join(':');

class Leaderboard {
  constructor({ file, world, servers, mail, notify = () => {}, now = () => Math.floor(Date.now() / 1000) }) {
    Object.assign(this, { file, world, servers, mail, notify, now });
    try {
      this.data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (this.data.version !== 1 || !this.data.servers) throw new Error('排行榜存档格式错误');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      this.data = { version: 1, servers: {} };
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }

  ensure(sid) {
    const server = this.servers.get(sid);
    if (!server) throw new Error('区服不存在');
    const key = seasonKey(server), day = dayAt(this.now());
    let s = this.data.servers[sid];
    if (!s) {
      s = this.data.servers[sid] = {
        season: key, day, users: {}, baseline: {}, power: {}, daily: {}, seasons: {}, closed: {}
      };
      s.seasons[key] = {};
      // Existing S1 counters are usable only when the character belongs to this season.
      const powers = this.world.powerValues(sid);
      for (const c of this.world.listCharacters(sid)) {
        if (!count(c.userid) || !count(c.createTime)) continue;
        const uid = String(c.userid), p = count(powers.get(Number(c.userid)));
        s.users[uid] = String(c.name || '无名');
        s.power[uid] = s.baseline[uid] = p;
        const initial = blank();
        if (require('./season-rules').rulesFor(server).dailyBaseline && count(c.createTime) >= count(server.openTime)) {
          initial.merit = count(c.res?.wu_xun_total);
          initial.land = count(c.renownCounters?.enemyLandCaptures);
        }
        s.seasons[key][uid] = initial;
      }
      this.save();
    }
    if (s.day < day) {
      // Freeze yesterday's result and reward jobs before accepting today's events.
      const ranks = {};
      for (const metric of Object.keys(METRICS)) ranks[metric] = this.ranks(s, metric, 'daily');
      const jobs = [];
      for (const [metric, rows] of Object.entries(ranks)) {
        if (!DAILY_PRIZE_METRICS.includes(metric)) continue;
        rows.slice(0, 3).forEach((r, i) => jobs.push({
          uid: r.uid, metric, rank: i + 1, value: r.value, amount: PRIZES[i], sent: false
        }));
      }
      s.closed[s.day] = { ranks, jobs };
      s.day = day;
      s.baseline = { ...s.power };
      s.daily = {};
      this.save();
    }
    if (s.season !== key) {
      s.season = key;
      s.seasons[key] ||= {};
      this.save();
    }
    return s;
  }

  ranks(s, metric, period) {
    const rows = [];
    const ids = new Set([...Object.keys(s.users), ...Object.keys(s.daily), ...Object.keys(s.seasons[s.season] || {})]);
    for (const uid of ids) {
      const value = metric === 'power'
        ? (period === 'daily' ? Math.max(0, count(s.power[uid]) - count(s.baseline[uid])) : count(s.power[uid]))
        : count((period === 'daily' ? s.daily[uid] : s.seasons[s.season]?.[uid])?.[metric]);
      if (value > 0) rows.push({ uid: Number(uid), name: s.users[uid] || '无名', value });
    }
    return rows.sort((a, b) => b.value - a.value || a.uid - b.uid).map((r, i) => ({ ...r, rank: i + 1 }));
  }

  checkpoint(sid) {
    const s = this.ensure(sid);
    let changed = false;
    const powers = this.world.powerValues(sid);
    for (const c of this.world.listCharacters(sid)) {
      if (!count(c.userid) || !count(c.createTime)) continue;
      const uid = String(c.userid), name = String(c.name || '无名');
      const p = count(powers.get(Number(c.userid)));
      this.powerReward(c, p);
      if (!(uid in s.baseline)) { s.baseline[uid] = 0; changed = true; }
      if (s.users[uid] !== name || s.power[uid] !== p) {
        s.users[uid] = name; s.power[uid] = p; changed = true;
      }
    }
    if (changed) this.save();
    return s;
  }

  powerReward(c, power) {
    if (!this.powerRewards || !count(c?.createTime)) return;
    try { this.powerRewards.sync(c.userid, c.serverId, power); }
    catch (e) { console.error('[power-rewards] 发奖失败', e.message); }
  }

  powerChanged(c) {
    if (!c || !count(c.userid)) return;
    const sid = Number(c.serverId), uid = String(c.userid), s = this.ensure(sid);
    const value = count(this.world.powerValue(c.userid, sid));
    this.powerReward(c, value);
    if (!(uid in s.baseline)) s.baseline[uid] = 0;
    s.users[uid] = String(c.name || '无名');
    if (s.power[uid] !== value) { s.power[uid] = value; this.save(); }
  }

  record(c, metric, amount = 1) {
    if (!c || !['merit', 'siege', 'land'].includes(metric) || !count(amount)) return;
    const sid = Number(c.serverId), uid = String(c.userid);
    const s = this.ensure(sid);
    s.users[uid] = String(c.name || '无名');
    s.daily[uid] ||= blank();
    s.seasons[s.season][uid] ||= blank();
    s.daily[uid][metric] += count(amount);
    s.seasons[s.season][uid][metric] += count(amount);
    this.save();
  }

  settle(sid) {
    const s = this.ensure(sid);
    for (const [day, closed] of Object.entries(s.closed)) {
      for (const job of closed.jobs) {
        if (job.sent) continue;
        const sourceKey = ['leaderboard', sid, day, job.metric].join(':');
        const mail = this.mail.send(job.uid, sid, {
          sourceKey, title: '每日排行榜奖励', from: '排行榜',
          body: dayLabel(Number(day)) + ' ' + METRICS[job.metric] + ' 第' + job.rank +
            '名，成绩 ' + job.value + '，奖励虎符 ' + job.amount + '。',
          reward: [[98, job.amount]]
        });
        this.mail.flush();
        job.sent = true;
        this.save();
        try { this.notify(job.uid, sid, mail); } catch (e) { console.warn('[leaderboard] 邮件通知失败', e.message); }
      }
    }
  }

  tick() {
    for (const server of this.servers.list()) {
      try { this.checkpoint(server.id); this.settle(server.id); }
      catch (e) { console.error('[leaderboard]', server.id, e.message); }
    }
  }

  view(sid, metric, period) {
    if (!Object.hasOwn(METRICS, metric) || !['daily', 'season'].includes(period)) throw new Error('排行榜参数无效');
    const s = this.checkpoint(sid);
    return { metric, period, day: dayLabel(s.day), season: s.season, prizes: PRIZES,
      rows: this.ranks(s, metric, period) };
  }
}

let instance;
function get() {
  if (!instance) instance = new Leaderboard({
    file: path.join(__dirname, '..', 'data', 'leaderboard.json'),
    world: require('./world'), servers: require('./servers'), mail: require('./mail'),
    notify(uid, sid, m) {
      const rows = require('./mail-rows');
      require('./tcp').pushFramesTo(uid, sid, [
        [90005, [[1, 'Tb_mail_send', rows.sendRow(m)], [1, 'Tb_mail_receive', rows.recvRow(m, uid)]], '排行榜奖励邮件'],
        [3758, [[m.id, m.from, m.title, m.time]], '排行榜奖励通知']
      ]);
    }
  });
  if (!instance.powerRewards) {
    const { PowerRewards } = require('./power-rewards');
    instance.powerRewards = new PowerRewards({
      file: path.join(__dirname, '..', 'data', 'power-rewards.json'),
      mail: instance.mail, notify: instance.notify
    });
  }
  return instance;
}

// Ranking persistence failures must not interrupt a battle settlement.
function record(c, metric, amount) {
  try { get().record(c, metric, amount); }
  catch (e) { console.error('[leaderboard] 统计失败', metric, e.message); }
}
function powerChanged(c) {
  try { get().powerChanged(c); }
  catch (e) { console.error('[leaderboard] 势力值统计失败', e.message); }
}
module.exports = { Leaderboard, METRICS, PRIZES, dayAt, dayLabel, get, record, powerChanged };
