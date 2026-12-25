'use strict';
/**
 * B 类协议：原服数据 → 清洗后的骨架 + 本服可变配置
 *
 * 背景（见 doc/功能完成度清点-20261204.md 第三节 B 类）：
 *   100/103/106/111/135/142/143/3409/4159/711/871 这些协议原先没有 handler，
 *   走 cmd_samples 兜底原样返回原服玩家的报文 —— 界面上有内容，但那是原服
 *   「天神」同盟 81 个成员的数据。
 *
 * 本模块的做法：
 *   1) 骨架仍然取自原服样本（保证字段个数/顺序/类型与客户端预期完全一致）
 *   2) 先过 origin-sanitize 清洗（uid 换本地段、名字清空、时间戳 rebase）
 *   3) 再用 data/b_class.json 的可变配置覆盖业务字段
 *      配置为空 → 下发「本服没有这项内容」的合法空态，而不是别人的数据
 *
 * 配置按 mtime 热加载：改 data/b_class.json 下一次请求即生效。
 */

const fs = require('fs');
const path = require('path');
const sanitize = require('./origin-sanitize');

const FILE = path.join(__dirname, '..', 'data', 'b_class.json');

let cache = { mtime: 0, cfg: null, checkedAt: 0 };

function cfg() {
  const now = Date.now();
  if (cache.cfg && now - (cache.checkedAt || 0) < 1000) return cache.cfg;
  try {
    const st = fs.statSync(FILE);
    if (cache.cfg && cache.mtime === st.mtimeMs) return cache.cfg;
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    cache = { mtime: st.mtimeMs, cfg: raw, checkedAt: now };
    return raw;
  } catch (e) {
    return {};
  }
}

const now = () => Math.floor(Date.now() / 1000);
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** 取清洗后的样本骨架（字段结构 = 原服，值已洗掉原服数据） */
function skeleton(cmd, ctx) {
  const raw = sanitize.rawSample(cmd);
  if (raw === undefined) return null;
  return sanitize.scrubDeep(raw, ctx);
}

/* ============ 100 同盟总览 ============ */
/**
 * 原服：`[0, [union_id, 盟主名, 0, 0, {105 字段}, …, total_member]]`
 * 字段位置（原服实抓核对）：[0] 盟 id、[1] 盟主名、[8] 盟主 uid、[9] 副盟主 uid、
 *   [10] region、[11] junxian、[21] 成员数；[4] 是 105 键的详情字典。
 */
function unionOverview(ctx) {
  const sk = skeleton(100, ctx);
  if (!sk || !Array.isArray(sk[1])) return [0, null];
  const row = sk[1];
  const u = cfg().union || {};
  const on = !!u.enabled;

  const leaderUid = on ? num(u.leaderUid, 0) || num(ctx && ctx.uid, 0) : 0;
  const members = Array.isArray(u.members) ? u.members : [];
  const total = on ? Math.max(members.length, u.totalMember || 0) : 0;

  row[0] = on ? num(u.id, 1001) : 0;
  row[1] = on ? (u.leaderName || (ctx && ctx.name) || '') : '';
  row[8] = leaderUid;
  row[9] = on ? num(u.viceLeaderUid, 0) : 0;
  row[10] = on ? num(u.region, 11) : 11;
  row[11] = on ? num(u.junxian, 1101) : 1101;
  row[21] = total;

  const d = row[4] && typeof row[4] === 'object' ? row[4] : {};
  d.union_id = row[0];
  d.name = on ? String(u.name || '') : '';
  d.level = on ? num(u.level, 1) : 0;
  d.notice = on ? String(u.notice || '') : '';
  d.leader_id = leaderUid;
  d.vice_leader_id = row[9];
  d.total_member = total;
  d.junxian = row[11];
  d.region = row[10];
  d.create_time = on ? num(u.createTime, now()) : 0;
  d.apply_state = on ? 1 : 0;
  d.power = 0;
  d.force = 0;
  row[4] = d;

  return [0, row];
}

/* ============ 103 同盟成员列表 ============ */
/**
 * 原服：`[[uid, name, 0,0,0,0, 势力值, 0, 贡献, …共 36 列…], …]`
 * 列位经原服实抓核对：0 uid / 1 name / 6 势力值 / 8 贡献 / 21 region / 30 加入时间。
 * 其余列沿用骨架（都是 0、"" 这类中性值），避免猜错语义。
 */
function unionMembers(ctx) {
  const u = cfg().union || {};
  if (!u.enabled) return [];
  const sk = skeleton(103, ctx);
  const proto = Array.isArray(sk) && Array.isArray(sk[0]) ? sk[0] : null;
  const cols = proto ? proto.length : 36;

  let list = Array.isArray(u.members) ? u.members.slice() : [];
  if (!list.length) {
    list = [{ uid: num(ctx && ctx.uid, 0), name: (ctx && ctx.name) || '', power: 0, score: 0 }];
  }

  return list.map((m) => {
    const row = proto ? proto.slice() : new Array(cols).fill(0);
    row[0] = num(m.uid, 0) || num(ctx && ctx.uid, 0);
    row[1] = String(m.name || '');
    row[6] = num(m.power, 0);
    row[8] = num(m.score, 0);
    if (cols > 21) row[21] = num(m.region, num(u.region, 11));
    if (cols > 30) row[30] = num(m.joinTime, now());
    return row;
  });
}

/* ============ 111 附近同盟列表 ============ */
/**
 * 原服：`[[union_id, name, ?, ?, ?, 积分, 0,0,0, leader_uid, leader_name, …, junxian], …]`
 * 列数 23。id/名/盟主/junxian 有明确位置，其余沿用骨架。
 */
function nearbyUnions(ctx) {
  const list = Array.isArray(cfg().nearbyUnions) ? cfg().nearbyUnions : [];
  if (!list.length) return [];
  const sk = skeleton(111, ctx);
  const proto = Array.isArray(sk) && Array.isArray(sk[0]) ? sk[0] : null;
  const cols = proto ? proto.length : 23;

  return list.map((u) => {
    const row = proto ? proto.slice() : new Array(cols).fill(0);
    row[0] = num(u.id, 0);
    row[1] = String(u.name || '');
    row[2] = num(u.level, 1);
    row[3] = num(u.memberCount, 0);
    row[4] = num(u.region, num(u.region, 11));
    row[9] = num(u.leaderUid, 0);
    row[10] = String(u.leaderName || '');
    if (cols > 22) row[22] = num(u.junxian, 1101);
    return row;
  });
}

/* ============ 143 同盟成员（聊天用） ============ */
/** 原服：`[[uid, 0, ""], …]` —— 只给 uid 列表，客户端自己去拉成员信息 */
function unionChatMembers(ctx) {
  const u = cfg().union || {};
  if (!u.enabled) return [];
  const list = Array.isArray(u.members) ? u.members : [];
  const rows = list.length
    ? list
    : [{ uid: num(ctx && ctx.uid, 0) }];
  return rows.map((m) => [num(m.uid, 0) || num(ctx && ctx.uid, 0), 0, '']);
}

/* ============ 106 申请加入同盟 ============ */
/** 原服回显请求的 union_id；本服没有这个同盟就回 0，客户端据此提示申请失败 */
function unionApply(p, ctx) {
  const want = num(Array.isArray(p) ? p[0] : 0, 0);
  const list = Array.isArray(cfg().nearbyUnions) ? cfg().nearbyUnions : [];
  const exists = list.some((u) => num(u.id, 0) === want);
  return exists ? want : 0;
}

/* ============ 135 NPC 城池列表 ============ */
function unionNpcCities() {
  const cities = Array.isArray(cfg().unionNpcCities) ? cfg().unionNpcCities : [];
  return [cities, {}, {}, {}, {}];
}

/* ============ 142 同盟分组 ============ */
function unionGroups() {
  const g = cfg().unionGroups;
  return Array.isArray(g) ? g : [];
}

/* ============ 871 赛季进度 ============ */
/**
 * 原服：对象数组，字段固定 12 个。客户端按 progress_id 读，不认二维数组。
 * 之前直接回 cmdSamples 的原服进度（begin_time=1795755600，赛季已结束）。
 */
function seasonProgress(openTime, serverId) {
  const list = Array.isArray(cfg().season?.progress) ? cfg().season.progress : [];
  return require('./tianxia-progress').rows(list, openTime, serverId);
}

/* ============ 711 聊天历史 ============ */
/** 原服回 18 个频道的历史数组。配置 chat.history 支持逐频道填消息。 */
function chatHistory() {
  const c = cfg().chat || {};
  const count = Math.max(1, num(c.channelCount, 18));
  const hist = Array.isArray(c.history) ? c.history : [];
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const ch = hist[i];
    out.push(Array.isArray(ch) ? ch : []);
  }
  return out;
}

/* ============ 3409 剧情/地块记录 ============ */
/** 原服：设置型协议，回 null（不是 []，空数组会被当成有数据） */
function plotRecord(p) {
  const s = cfg().story || {};
  if (s.enabled === false) return null;
  return null;
}

/* ============ 4159 部队关联要塞 ============ */
function armyFort() {
  const f = cfg().fort || {};
  const rel = f.related && typeof f.related === 'object' ? f.related : {};
  return { 33: Array.isArray(rel[33]) ? rel[33] : [], 4: Array.isArray(rel[4]) ? rel[4] : [] };
}

module.exports = {
  cfg,
  skeleton,
  unionOverview,
  unionMembers,
  nearbyUnions,
  unionChatMembers,
  unionApply,
  unionNpcCities,
  unionGroups,
  seasonProgress,
  chatHistory,
  plotRecord,
  armyFort,
  FILE,
};

