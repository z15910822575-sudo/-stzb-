'use strict';
// 巡察（每日事务）状态：初始 1 次，每日 8:00（= UTC 0 点）+1，上限 5；治绩等级/进度。
const MAX_PATROL = 5;
const nowSec = () => Math.floor(Date.now() / 1000);
/** 最近一次每日 8:00（北京时间，恰为 UTC 0 点）的时间戳 */
function refreshBoundary(now = nowSec()) { return Math.floor(now / 86400) * 86400; }

function ensureDailyTask(c, now = nowSec()) {
  if (!c.dailyTask || typeof c.dailyTask !== 'object') {
    c.dailyTask = { level: 1, available: 1, finish: 0, total: 0, lastRefresh: refreshBoundary(now), refreshNewbie: 0, pending: '' };
  }
  const d = c.dailyTask;
  d.level = Math.max(1, Math.trunc(Number(d.level) || 1));
  d.available = Math.max(0, Math.min(MAX_PATROL, Math.trunc(Number(d.available) || 0)));
  d.finish = Math.max(0, Math.trunc(Number(d.finish) || 0));
  d.total = Math.max(0, Math.trunc(Number(d.total) || 0));
  const boundary = refreshBoundary(now);
  const last = Number(d.lastRefresh) || 0;
  if (last < boundary) {
    const days = Math.max(1, Math.floor((boundary - last) / 86400));
    d.available = Math.min(MAX_PATROL, d.available + days);
    d.lastRefresh = boundary;
  }
  if (d.pending === undefined || d.pending === null) d.pending = '';
  return d;
}

/** Tb_user_daily_task_level 行（列序：userid,level,available_num,finish_task_num,last_refresh_time,refresh_newbie,total_finish_num,newbie_pending_queue） */
function levelRow(c, now = nowSec()) {
  const d = ensureDailyTask(c, now);
  return [Number(c.userid), d.level, d.available, d.finish, d.lastRefresh, Number(d.refreshNewbie) || 0, d.total, d.pending];
}

module.exports = { ensureDailyTask, levelRow, refreshBoundary, MAX_PATROL };
