'use strict';

// Season results are frozen before delivery. Replaying the same cycle resumes
// delivery through mailbox source keys, including after a process restart.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const DATA = path.join(__dirname, '..', 'data');
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const positive = n => Number.isSafeInteger(n) && n > 0;

function validateConfig(c) {
  const errors = [];
  if (!c || !Number.isSafeInteger(c.minHallLevel) || c.minHallLevel < 1 || c.minHallLevel > 8)
    errors.push('城主府资格等级必须为 1 至 8');
  if (!c || !Number.isSafeInteger(c.conquestCapitals) || c.conquestCapitals < 1 || c.conquestCapitals > 13)
    errors.push('征服所需首府数量必须为 1 至 13');
  for (const kind of ['alliance', 'personal']) {
    const rows = c && c[kind];
    if (!Array.isArray(rows) || !rows.length || rows.length > 20) {
      errors.push(kind + ' 奖励档位无效'); continue;
    }
    let previous = -1;
    for (const row of rows) {
      if (!row || !Number.isSafeInteger(row.min) || row.min <= previous || row.min < 0 ||
          !Array.isArray(row.reward) || row.reward.some(p => !Array.isArray(p) || p.length !== 2 ||
            ![5, 98, 99].includes(p[0]) || !positive(p[1]) || p[1] > 100000000)) {
        errors.push(kind + ' 档位须递增，奖励仅支持铜钱、虎符、玉符及正整数数量'); break;
      }
      previous = row.min;
    }
    if (rows[0]?.min !== 0) errors.push(kind + ' 首档须从 0 开始');
  }
  if (c && c.conquestReward !== undefined) {
    const r = c.conquestReward;
    if (!Array.isArray(r) || r.some(p => !Array.isArray(p) || p.length !== 2 || ![5, 98, 99].includes(p[0]) || !positive(p[1])))
      errors.push('征服盟奖励格式无效');
  }
  return errors;
}

function tier(rows, value) {
  return rows.reduce((last, row) => value >= row.min ? row : last, rows[0]);
}
function combine(...groups) {
  const sums = new Map();
  for (const [id, n] of groups.flat()) sums.set(id, (sums.get(id) || 0) + n);
  return [...sums].sort((a, b) => a[0] - b[0]);
}

// Pure calculation, also used by the preview. Capitals include the national
// capital. The configured conquest threshold additionally requires Luoyang.
function calculate({ server, characters, unions, capitals, config, renownLevel, hallLevel }) {
  if (server.scenario === 'qunxiong_zhulu' && server.season === 's2') {
    const world = require('./world'), siege = require('./npc-siege');
    const states = { ...world.mapCityState(server.id) };
    for (const s of siege.touched(server.id)) states[s.wid] = s;
    return require('./qunxiong-zhulu').calculate({server, characters, unions, cities:world.mapCities(),
      states, hallLevel, renownLevel});
  }
  const errors = validateConfig(config);
  if (errors.length) throw new Error(errors.join('；'));
  const unionIds = new Set(unions.map(u => Number(u.id)));
  const standings = unions.map(u => {
    const owned = capitals.filter(c => Number(c.unionId) === Number(u.id));
    const luoyang = owned.some(c => c.national);
    const count = owned.length;
    const effective = luoyang ? count : Math.min(count, 3, config.conquestCapitals - 1);
    const rank = luoyang && count >= config.conquestCapitals ? '征服' : count > 0 ? '割据' : '乱世';
    return { id: Number(u.id), name: String(u.name || ''), capitals: count, luoyang, effective, rank };
  }).sort((a, b) => b.effective - a.effective || Number(b.luoyang) - Number(a.luoyang) || a.id - b.id);
  const byUnion = new Map(standings.map(u => [u.id, u]));
  const recipients = characters.filter(c => positive(Number(c.userid))).map(c => {
    const uid = Number(c.userid), hall = Math.max(0, Number(hallLevel(c)) || 0);
    const eligible = hall >= config.minHallLevel;
    const union = unionIds.has(Number(c.unionId)) ? byUnion.get(Number(c.unionId)) : null;
    const level = Math.max(1, Number(renownLevel(c)) || 1);
    const personal = eligible ? tier(config.personal, level) : null;
    // 2026-12-25 用户口径：赛季征服盟，全盟每人 15 万虎符（配置 conquestReward），优先于首府档位。
    const conquest = union && union.rank === '征服' && Array.isArray(config.conquestReward) && config.conquestReward.length
      ? { reward: config.conquestReward } : null;
    const alliance = eligible && union ? (conquest || tier(config.alliance, union.effective)) : null;
    const reward = combine(personal?.reward || [], alliance?.reward || []);
    return { uid, name: String(c.name || ''), hall, eligible, unionId: union?.id || 0,
      unionName: union?.name || '', rank: union?.rank || '乱世', renownLevel: level, reward };
  }).sort((a, b) => a.uid - b.uid);
  return { serverId: Number(server.id), season: server.season || 's1', openTime: Number(server.openTime),
    standings, recipients };
}

// 使用客户端已有的邮件行与 3758 通知。离线角色在登录快照中收到邮件。
function notifySettlement(uid, sid, message, presentation) {
  const rows = require('./mail-rows');
  require('./tcp').pushFramesTo(uid, sid, [
    [90005, [[1, 'Tb_mail_send', rows.sendRow(message)],
      [1, 'Tb_mail_receive', rows.recvRow(message, uid)],
      ...(presentation ? [[1, 'Tb_sys_user_config',
        [0, presentation[0], 1, presentation[1], 2, presentation[2]]]] : [])], '赛季结算邮件'],
    [3758, [[message.id, message.from, message.title, message.time]], '赛季结算通知'],
  ]);
}

function createService({ directory = DATA, mail = require('./mail'), inputs = liveInputs,
  notify = notifySettlement, servers = require('./servers') } = {}) {
  const file = path.join(directory, 'season_settlements.json');
  function read() {
    try {
      const cached = require('./db-state').get(file);
      if (cached !== undefined) return JSON.parse(JSON.stringify(cached));
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  }
  function write(data) {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2));
    fs.renameSync(file + '.tmp', file);
    require('./db-state').set(file, data);
  }
  function cycle(server) { return `${server.id}:${server.season || 's1'}:${server.openTime}`; }
  function preview(server) {
    const key = cycle(server), saved = read()[key];
    if (saved) return { key, token: saved.token, status: saved.status, snapshot: saved.snapshot,
      completedAt: saved.completedAt || 0 };
    const snapshot = calculate(inputs(server));
    return { key, token: hash(snapshot), status: 'preview', snapshot, completedAt: 0 };
  }
  function finalize(server, token, confirmId) {
    if (Number(confirmId) !== Number(server.id)) throw new Error('请确认区服 ID');
    const key = cycle(server), data = read();
    let entry = data[key];
    if (!entry) {
      const snapshot = calculate(inputs(server));
      if (hash(snapshot) !== token) throw new Error('预览已变化，请刷新后重新确认');
      if (snapshot.season !== 's2' && !snapshot.recipients.some(p => p.eligible)) throw new Error('没有符合资格的角色，无法结算');
      entry = data[key] = { token, snapshot, presentationVersion:1,
        ...(require('./season-rules').rulesFor({season:snapshot.season}).settlementDelivery !== 'current'
          ? {delivery:require('./season-rules').rulesFor({season:snapshot.season}).settlementDelivery} : {}),
        status: 'delivering', createdAt: Math.floor(Date.now()/1000) };
      write(data);
    } else if (entry.token !== token) throw new Error('结算快照不匹配，请刷新');
    if (entry.status === 'completed') return { key, status: entry.status, alreadyCompleted: true };
    const notifications = [];
    for (const p of entry.snapshot.recipients) {
      if (!p.eligible || ['s2','prep'].includes(entry.delivery)) continue;
      const message = mail.send(p.uid, server.id, { sourceKey: 'season-settlement:' + key,
        title: '赛季结算奖励', from: '系统', reward: p.reward, deferSave: true,
        body: `${entry.snapshot.season.toUpperCase()} 赛季结算完成。名望等级 ${p.renownLevel}，同盟结算 ${p.rank}。` });
      if (message) notifications.push([p.uid, message, p]);
    }
    // flush throws on failure. A retry uses the same source keys.
    if (!['s2','prep'].includes(entry.delivery)) mail.flush();
    entry.status = 'completed';
    entry.completedAt = Math.floor(Date.now()/1000);
    write(data);
    // 通知失败不影响已持久化的奖励，玩家重登仍可从邮箱查看。
    for (const [uid, message, player] of notifications) {
      try {
        const row=require('./season-presentation').store().rowFor(server,uid,entry,player);
        notify(uid, server.id, message, row);
      }
      catch (e) { console.error('[结算] 客户端通知失败：' + e.message); }
    }
    const tcp=require('./tcp');
    for (const player of entry.snapshot.recipients) {
      try {
        if(!tcp.isSeasonCharacterOnline(player.uid,server.id))continue;
        const row=require('./season-player-settlement').rowFor(server,player.uid,
          require('./world').getCharacter(player.uid,server.id));
        if(row)tcp.pushFramesTo(player.uid,server.id,
          [[90005,[[1,'Tb_sys_user_config',row]],'赛季结算查询入口']]);
      } catch(e) { console.error('[赛季结算查询] 在线信息推送失败：'+e.message); }
    }
    return { key, status: entry.status, alreadyCompleted: false };
  }
  function playerResults(uid) {
    const accountId = Number(uid);
    if (!Number.isSafeInteger(accountId) || accountId <= 0) return [];
    const packMeta = {
      704: { name: '赛季名将卡包', duration: 172800 },
      791: { name: '征服卡包', duration: 86400 },
      792: { name: '割据卡包', duration: 86400 },
    };
    return Object.entries(read()).flatMap(([key, entry]) => {
      if (!entry || !['delivering', 'completed'].includes(entry.status) ||
          !Array.isArray(entry.snapshot?.recipients)) return [];
      const [rawId, rawSeason, rawOpenTime] = key.split(':');
      const sourceId = Number(entry.snapshot.serverId) || Number(rawId);
      const player = entry.snapshot.recipients.find(row => Number(row.uid) === accountId);
      if (!player || !Number.isSafeInteger(sourceId) || sourceId <= 0) return [];
      const season = String(entry.snapshot.season || rawSeason || 's1');
      const rankPack = player.rank === '征服' ? 791 : player.rank === '割据' ? 792 : 0;
      const packIds = player.eligible && require('./season-rules').rulesFor({season}).settlementDelivery === 's2' ? [704, ...(rankPack ? [rankPack] : [])] : [];
      const reward = (Array.isArray(player.reward) ? player.reward : []).filter(row =>
        Array.isArray(row) && (entry.snapshot.scenario === 'qunxiong_zhulu' ? [5, 48, 49, 98, 99] : [5, 98, 99]).includes(Number(row[0])) &&
        Number.isSafeInteger(Number(row[1])) && Number(row[1]) > 0)
        .map(row => [Number(row[0]), Number(row[1])]);
      return [{
        key: `${sourceId}:${season}:${Number(entry.snapshot.openTime) || Number(rawOpenTime) || 0}`,
        sourceId,
        sourceName: servers.get(sourceId)?.name || `${sourceId}服`,
        season,
        openTime: Number(entry.snapshot.openTime) || Number(rawOpenTime) || 0,
        status: entry.status,
        completedAt: Number(entry.completedAt) || 0,
        eligible: !!player.eligible,
        name: String(player.name || ''),
        rank: String(player.rank || ''),
        unionName: String(player.unionName || ''),
        renownLevel: Number(player.renownLevel) || 0,
        reward,
        delivery: String(entry.delivery || 'source'),
        packs: entry.snapshot.scenario === 'qunxiong_zhulu' && Array.isArray(player.packs)
          ? player.packs.map(p => ({ ...p, ...packMeta[p.id] })) : packIds.map(id => ({ id, ...packMeta[id] })),
      }];
    }).sort((a, b) => b.openTime - a.openTime || a.sourceId - b.sourceId);
  }
  function completedFor(server) {
    const entry = read()[cycle(server)];
    return entry?.status === 'completed' ? entry : null;
  }
  return { preview, finalize, playerResults, completedFor };
}

function liveInputs(server) {
  if (!require('./season-rules').rulesFor(server).settlementSupported) throw new Error('当前仅支持经典 S1、S2 结算');
  const world = require('./world'), union = require('./union'), renown = require('./renown');
  const config = require('./config-center').read('season_settlement');
  const states = world.mapCityState(server.id);
  const capitals = world.mapCities().filter(c => Number(c.city_type) === 8 &&
    (String(c.description).includes('州州府') || String(c.description).includes('国都')))
    .map(c => ({ unionId: Number(states[c.wid]?.union_id) || 0, national: String(c.description).includes('国都') }));
  const levels = renown.levelConfig(server.openTime);
  return { server, config, capitals, characters: world.listCharacters(server.id).filter(c => Number(c.createTime) > 0), unions: union.listUnions(server.id),
    hallLevel: c => Math.max(Number(c.mainHallMaxLevel) || 0, world.completedCityBuildLevel(c, 10)),
    renownLevel: c => Math.max(1, ...levels.filter(l => renown.current(c) >= l.renown).map(l => l.level)) };
}

module.exports = { validateConfig, calculate, createService, liveInputs };
