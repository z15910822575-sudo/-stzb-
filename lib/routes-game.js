'use strict';
// 客户端上报日志治理：分类限流 + 慢请求/异常专档完整保留 + 文件大小轮转（防止 REC_OPT 刷屏冲掉慢日志与撑满磁盘）。
const _clientLogBuckets = new Map(); // bucketKey -> { windowStart, count, dropped }
const _clientLogStreams = new Map(); // file -> { stream, bytes, limit, lastCheck }
const CLIENT_TELEMETRY_LIMIT_PER_MIN = 60; // 普通遥测（如 REC_OPT/CP:BEAT 常规心跳）每类每分钟最多 60 条入主缓冲
function appendClientLogFile(file, text, limitBytes = 32 * 1024 * 1024) {
  try {
    let st = _clientLogStreams.get(file);
    if (!st || !st.stream || st.stream.destroyed) {
      let size = 0;
      try { size = fs.statSync(file).size || 0; } catch (_) {}
      const stream = fs.createWriteStream(file, { flags: 'a' });
      stream.on('error', () => { _clientLogStreams.delete(file); });
      st = { stream, bytes: size, limit: limitBytes };
      _clientLogStreams.set(file, st);
    }
    const bytes = Buffer.byteLength(text);
    if (st.bytes + bytes > st.limit) {
      try { st.stream.end(); } catch (_) {}
      try { fs.renameSync(file, file + '.1'); } catch (_) {}
      const stream = fs.createWriteStream(file, { flags: 'a' });
      stream.on('error', () => { _clientLogStreams.delete(file); });
      st.stream = stream;
      st.bytes = 0;
    }
    if (st.stream.writableLength < 2 * 1024 * 1024) {
      st.stream.write(text);
      st.bytes += bytes;
    }
  } catch (_) {}
}
function flushClientLogBucket(key, b) {
  if (b.dropped > 0) {
    appendClientLogFile('/var/log/stzb-client.log',
      `${new Date().toISOString()} [客户端遥测限流汇总] ${key} 本窗口收到${b.count}条，限流合并丢弃${b.dropped}条\n`, 64 * 1024 * 1024);
  }
}
function handleClientLog(tag, msg) {
  const ts = new Date().toISOString();
  // 慢请求/慢回调/异常/掉帧白名单：不受普通遥测限流影响，100% 落专用慢日志文件。
  const msMatch = msg.match(/(?:ms|gap)=([\d.]+)/i);
  const msVal = msMatch ? Number(msMatch[1]) : 0;
  const isException = tag.indexOf('EXC') >= 0 || /\bERR\b|ERROR|Traceback|exception/i.test(msg);
  const isSlow = /postSlow|SLOW|slow|frameGap/.test(msg) || msVal >= 100;
  const line = `[客户端] ${tag} ${msg}`;
  if (isException || isSlow) {
    appendClientLogFile('/var/log/stzb-client-slow.log', `${ts} ${line}\n`, 32 * 1024 * 1024);
  }
  // 仅值得关注的慢/异常样本进主内存环（同类最多每秒 2 条），普通遥测按比例限流，均进独立文件轮转。
  const now = Date.now();
  const bucketKey = tag + '|' + (isException ? 'EXC' : isSlow ? 'SLOW' : msg.slice(0, 24));
  let b = _clientLogBuckets.get(bucketKey);
  if (!b || now - b.windowStart >= 60000) {
    if (b && b.dropped > 0) flushClientLogBucket(bucketKey, b);
    b = { windowStart: now, count: 0, dropped: 0 };
    if (_clientLogBuckets.size > 2000) _clientLogBuckets.clear();
    _clientLogBuckets.set(bucketKey, b);
  }
  b.count++;
  if (isException) {
    // 异常始终进主日志（设最高 120 条/分钟兜底防洪峰）
    if ((b.keptExc || 0) < 120) {
      b.keptExc = (b.keptExc || 0) + 1;
      logger.system(line, { level: 'error' });
    } else b.dropped++;
    return;
  }
  if (isSlow) {
    const lastAt = b.lastSampleAt || 0;
    if (now - lastAt >= 500 || msVal >= 300) {
      b.lastSampleAt = now;
      logger.system(line, { level: msVal >= 300 ? 'warn' : 'info' });
    } else {
      b.dropped++;
    }
    appendClientLogFile('/var/log/stzb-client.log', `${ts} ${line}\n`, 64 * 1024 * 1024);
    return;
  }
  if (b.count <= CLIENT_TELEMETRY_LIMIT_PER_MIN) {
    logger.system(line, { level: 'info' });
    appendClientLogFile('/var/log/stzb-client.log', `${ts} ${line}\n`, 64 * 1024 * 1024);
  } else {
    b.dropped++;
  }
}

/**
 * A. 游戏侧 HTTP 接口（文档 ①–⑮，端口 11752）
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Router } = require('./http');
const samples = require('./samples');
const pages = require('./pages');
const store = require('./store');
const logger = require('./logger');
const { remember, readCookie, setCookie, sameOrigin } = require('./remember-login');
const { createZip } = require('./zip');
const portraits = require('./portrait-assets');
const portraitRepair = require('./portrait-repair');
const mallSso = require('./mall-sso');

// Resource tracing is opt-in. Disk logging never blocks asset responses.
function assetTrace(file, line) {
  if (process.env.STZB_ASSET_TRACE === '1') fs.appendFile(file, line, () => {});
}
const miniDownloads = new Map();
const portraitManifests = new WeakMap();
async function loadMiniArchive(name, full, cacheDir) {
  try { return await fs.promises.readFile(full); } catch (_) {}
  if (!miniDownloads.has(name)) {
    const request = (async () => {
      const up = await fetch('https://g10.gsf.netease.com/mini2/' + name, { signal: AbortSignal.timeout(30000) });
      if (!up.ok) throw new Error('upstream ' + up.status);
      const buf = Buffer.from(await up.arrayBuffer());
      try {
        await fs.promises.mkdir(cacheDir, { recursive: true });
        await fs.promises.writeFile(full + '.tmp', buf);
        await fs.promises.rename(full + '.tmp', full);
      } catch (_) {}
      return buf;
    })().finally(() => miniDownloads.delete(name));
    miniDownloads.set(name, request);
  }
  return miniDownloads.get(name);
}

const AID = store.AID;
const HOTFIX_VERSION = '8.1.2612262124'; // also protect power panel during partial city refreshes
const HOTFIX_SIZE = 1320000; // 客户端会校验大小，必须 >= 实际 zip（脚本变长时要调大）

/* ---------- dev bridge：服务端 → 客户端命令队列 ---------- */
const DEV_TOKEN = process.env.STZB_DEV_TOKEN || 'stzb-dev-2026';
const devQueue = [];
const devPending = new Map();
const devResults = new Map();
let devSeq = 1;

function devCheck(ctx) {
  const token = String((ctx.query || {}).token || (ctx.body && ctx.body.token) || '');
  return token === DEV_TOKEN;
}

function devRequeueStale() {
  const now = Date.now();
  for (const [id, item] of devPending) {
    if (now - item.ts > 60000) {
      devPending.delete(id);
      devQueue.unshift(item);
    }
  }
}

/** 启动时就打好热更包，大小精确对齐 HOTFIX_SIZE */
function buildHotfix() {
  const portraitEntries = Object.entries(portraits.getIndex() || {}).map(
    ([name, info]) => ['res/' + name, info.version, info.size]
  );
  const repairPlan = require('../data/portrait_cipher_repair_plan.json');
  const repairBits = Buffer.alloc(Math.ceil(portraitEntries.length / 8));
  portraitEntries.forEach(([name, version], i) => {
    const entry = repairPlan[name.slice(4)];
    if (entry && entry.version === version) repairBits[i >> 3] |= 1 << (i & 7);
  });
  const idleHook = "\n_STZB_PORTRAIT_REPAIR_BITS = " + JSON.stringify(repairBits.toString('base64')) + '\n' +
    fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_portrait_idle.py'), 'utf8');
  const portraitHook = "\n_PORTRAIT_ENTRIES = __import__('json').loads(" + JSON.stringify(JSON.stringify(portraitEntries)) + ')\n' +
    fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_portrait.py'), 'utf8') + '\n' +
    fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_map_zoom.py'), 'utf8');
  const assetCatalog = require('../data/game_asset_catalog.json');
  const assetEntries = Object.entries(assetCatalog).map(([name, info]) => [name, info.version, info.size]);
  const seasonEntries = Object.entries(require('../data/season_presentation_assets.json'))
    .map(([name, info]) => [name, info.version, info.size]);
  const assetHook = "\n_STZB_GAME_ASSETS = __import__('json').loads(" + JSON.stringify(JSON.stringify(assetEntries)) + ')\n' +
    "_STZB_SEASON_ASSETS = __import__('json').loads(" + JSON.stringify(JSON.stringify(seasonEntries)) + ')\n' +
    fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_game_assets.py'), 'utf8');
  const taishiHook = "\n_STZB_TAISHI_DETAIL = __import__('json').loads(" + JSON.stringify(JSON.stringify(require('./taishi-client-detail').build())) + ')\n';
  const buf = createZip(
    [
      // 目录条目必须带上，客户端解压时要先建目录，否则 "can not open destination file"
      { name: 'script/', data: '' },
      { name: 'script/network/', data: '' },
      { name: 'script/network/_hotfix.py', data: fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_crash_probe.py'), 'utf8') + '\n' + samples.hotfixPy + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_locate_hide_taishi_camp.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_homepage_probe.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_friend_chat_probe.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_recruit_no_refresh.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_activity_hide.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_activity_link.py'), 'utf8') + "_BS_STAGE='A'\n" + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_boot_stage.py'), 'utf8') + assetHook + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_server_season_list.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_operation_guides.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_guide_entry.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_npc_city.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_hongyan.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_shop_goods.py'), 'utf8') + "_BS_STAGE='B'\n" + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_boot_stage.py'), 'utf8') + portraitHook + idleHook + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_army_energy_tip.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_entry_retry.py'), 'utf8') + '\n' + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_city_tips.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_garrison_probe.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_army29_diag.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_siege_camp.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_sound_bank_warmup.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_map_battle_sound.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_role_creation.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_world_map_gate.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_shop_leaderboard.py'), 'utf8') + '\n' + "_BS_STAGE='C'\n" + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_boot_stage.py'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_private_chat_probe.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_card_border.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_dynamic_skin_owned.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_solar_login.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_gear_protocol_probe.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_shared_fort.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_season_animation.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_season_settlement_button.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_union_military.py'), 'utf8') + '\n' + taishiHook + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_taishi_camp_detail.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_wild_fort_capacity.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_map_capture_result.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_land_notice.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_internal_provisions.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_tianxia_complete.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_minimap_stale_nodes.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_troop_unlock.py'), 'utf8') + '\n' + "_BS_STAGE='D'\n" + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_boot_stage.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_chat_share_probe.py'), 'utf8')  + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_chat_src_probe.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_chat_invite_probe.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_portrait_diag.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_card_transfer_4star.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_card_inspect.py'), 'utf8')  + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_city_sort_guard.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_hero_team_sort.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_report_skill_guard.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_task_lag_guard.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_mingjiang_full_roster.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_private_chat_receive.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_build_msg_effect_guard.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_client_exception_guards.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_guard_anim_guard.py'), 'utf8')  + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_subcity_build_cap.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_yingzheng.py'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'data', 'hotfix_march_hide_garrison.py'), 'utf8') },
    ],
    HOTFIX_SIZE
  );
  return { version: HOTFIX_VERSION, buffer: buf, size: buf.length };
}

function finishGameLogin(ctx, user, username, deviceId, wantsJson, rememberOptions = {}) {
  ctx.res.setHeader('Cache-Control', 'no-store');
  const sid = store.createSession(user.sdkuid, deviceId);
  logger.system(`⑥ 登录成功：${username} → sdkuid=${user.sdkuid}，已签发 sessionid`, { level: 'success' });
  logger.trace('LOGIN_OK', { username, sdkuid: user.sdkuid, sid: sid.slice(0, 8), deviceId,
    remember: !!rememberOptions.rememberToken, remote: (ctx.req.socket && ctx.req.socket.remoteAddress) || '' });

  if (wantsJson) {
    return ctx.json({ code: 200, subcode: 0, sessionid: sid, sdkuid: user.sdkuid, device_id: deviceId });
  }
  ctx.note(`已签发 sessionid，下一步 ⑦ uni_sauth 用它换 gas_token`);
  // 老服务器下发的 token 是「base64 后再 URL 编码」的形式，这里保持一致
  const token = encodeURIComponent(Buffer.from(sid, 'utf8').toString('base64'));
  ctx.html(
    pages.transitionPage({
      sessionId: sid,
      deviceId,
      username,
      sdkuid: user.sdkuid,
      token,
      loginTime: Math.floor(Date.now() / 1000),
      ...rememberOptions,
    })
  );
}

function buildGameRouter(cfg) {
  const r = new Router('game');
  require('./season-preparation').addPlayerRoutes(r);
  require('./agent-routes').addPortalRoutes(r);
  r.get('/sdk-art/palace.jpg', (ctx) => {
    const file = path.join(__dirname, '..', 'public', 'mall-art', 'imperial-palace-v1.jpg');
    fs.readFile(file, (err, buf) => {
      if (err) return ctx.text('not found', 'text/plain', 404);
      ctx.res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
      ctx.res.end(buf);
    });
  });

  const hotfix = buildHotfix();

  /* ---------- ① 对时 ---------- */
  r.get('/gas3/g10/sdk/server_time', (ctx) => {
    ctx.note('客户端启动第一步，用于校准时钟');
    ctx.json(samples.serverTime());
  });

  /* ---------- ② 防沉迷规则（空） ---------- */
  r.get('/gas3/g10/sdk/get_sdk_aas_config', (ctx) => {
    const sign = ctx.req.headers['x-client-sign'];
    ctx.note(
      `防沉迷规则为空（aas.rules_detail=""）${sign ? '；X-Client-Sign 已记录但不校验' : '；未带签名'}`
    );
    ctx.json(samples.aasConfig());
  });

  /* ---------- ③ SDK 配置 ---------- */
  r.get('/ntunisdk/mpay/games/:gid/config', (ctx) => {
    // 支持 data/sdk_config.json 覆盖（拿真实 23KB 原文直接丢进去即可）
    const p = require('path').join(__dirname, '..', 'data', 'sdk_config.json');
    try {
      const raw = require('fs').readFileSync(p, 'utf8');
      const host = cfg.publicHost || (ctx.req.headers.host || '').split(':')[0];
      const body = JSON.parse(raw.replace(/\{\{HOST\}\}/g, `http://${host}:${cfg.httpPort}`));
      ctx.note(`返回 data/sdk_config.json（外部覆盖文件，${Buffer.byteLength(raw)} 字节）`);
      return ctx.json(body);
    } catch (e) {
      if (e.code !== 'ENOENT') ctx.note('data/sdk_config.json 解析失败，回退内置版：' + e.message);
      else ctx.note('23KB 配置的截取版；is_not_netease=0 表示伪装成官方');
      ctx.json(samples.sdkConfig(ctx.params.gid));
    }
  });

  /* ---------- ③-b 公共配置（SDK 登录界面会拉） ---------- */
  r.get('/ntunisdk/mpay/config/common.json', (ctx) => {
    ctx.note('公共配置：返回空对象（字段解析是容错的，缺了给默认值）');
    ctx.json({
      version: 1,
      service_url: {
        mailbox: '',
        urs_find_pwd: '',
        urs_appeal: '',
        yd_appeal: '',
        yd_reg_agreement: '',
        yd_privacy_agreement: '',
        privacy_agreement: '',
      },
      nettest: { limit_time: 0, limit_interval: 0 },
      aas: {},
      one_click_login: {},
      deposit: {},
      escape_dictionary: {},
      polling_interval: 0,
      polling_timeout: 0,
    });
  });

  /* ---------- ③-c 设备注册（SDK 登录前会先注册设备） ---------- */
  r.post('/ntunisdk/mpay/games/:gid/devices', (ctx) => {
    // 客户端会 POST mac / urs_udid / init_urs_device 等；响应要 {device:{id,key}}
    // key 必须是偶数长度的十六进制字符串（客户端按 hex 解码成字节）
    const id = 'dev' + crypto.randomBytes(6).toString('hex');
    const key = crypto.randomBytes(16).toString('hex');
    ctx.note(`设备注册：返回 device.id=${id}，key 为 32 位 hex`);
    ctx.json({ device: { id, key } });
  });

  /* ---------- ③-d 设备信息上传 ---------- */
  r.post('/ntunisdk/mpay/api/devices/upload', (ctx) => {
    ctx.note('设备信息上传：mock 直接接受，回 upload_time');
    ctx.json({ upload_time: Math.floor(Date.now() / 1000) });
  });

  /* ---------- 客户端日志上报（热更探针把客户端异常/调用栈发回来） ---------- */
  r.get('/api/client_log', (ctx) => {
    const q = ctx.query || {};
    const tag = String(q.tag || '-').slice(0, 48);
    const msg = String(q.msg || '').slice(0, 4000);
    handleClientLog(tag, msg);
    ctx.json({ ok: true });
  });

  /* ---------- dev bridge：入队一条客户端命令 ---------- */
  r.post('/api/dev/cmd', (ctx) => {
    if (!devCheck(ctx)) return ctx.json({ ok: false, error: 'bad token' }, 403);
    const b = ctx.body || {};
    let cmd = String(b.cmd || (ctx.query || {}).cmd || '').trim();
    let arg = String(b.arg != null ? b.arg : (ctx.query || {}).arg || '');
    // 支持把整条命令写成字符串，比如 "ping" 或 "dump|core_framework.network.net_mgr:NetMgr"
    if (!cmd && arg) {
      const parts = arg.split('|');
      cmd = parts.shift().trim();
      arg = parts.join('|');
    }
    if (!cmd) return ctx.json({ ok: false, error: 'cmd required' }, 400);
    const item = { id: devSeq++, cmd, arg, ts: Date.now(), status: 'queued' };
    devQueue.push(item);
    logger.system(`[dev] enqueue #${item.id} ${cmd} ${arg}`.trim(), { level: 'info' });
    ctx.note(`dev 命令入队 #${item.id} ${cmd}`);
    ctx.json({ ok: true, id: item.id, queued: devQueue.length });
  });

  /* ---------- dev bridge：客户端轮询取命令 ---------- */
  r.get('/api/dev/next', (ctx) => {
    if (!devCheck(ctx)) return ctx.json({ ok: false, error: 'bad token' }, 403);
    devRequeueStale();
    const item = devQueue.shift();
    if (!item) {
      ctx.note('dev 队列空');
      return ctx.json({ ok: true, cmd: 'idle' });
    }
    item.status = 'sent';
    item.ts = Date.now();
    devPending.set(String(item.id), item);
    ctx.note(`dev 下发 #${item.id} ${item.cmd}`);
    ctx.json({ ok: true, id: item.id, cmd: item.cmd, arg: item.arg });
  });

  /* ---------- dev bridge：客户端回传结果 ---------- */
  r.get('/api/dev/result', (ctx) => {
    if (!devCheck(ctx)) return ctx.json({ ok: false, error: 'bad token' }, 403);
    const q = ctx.query || {};
    const id = String(q.id || '');
    const data = String(q.data || '');
    const item = devPending.get(id);
    if (item) {
      devPending.delete(id);
      item.status = 'done';
    }
    devResults.set(id, { id, data, ts: Date.now() });
    try { const _df = path.join(__dirname, '..', 'data', 'dev_results.jsonl');
      if (!fs.existsSync(_df) || fs.statSync(_df).size < 4 * 1024 * 1024)
        fs.appendFileSync(_df, JSON.stringify({ id, data, ts: Date.now() }) + '\n'); } catch (_dr) {}
    if (devResults.size > 100) devResults.delete(devResults.keys().next().value);
    logger.system(`[dev] result #${id} ${data.slice(0, 300)}`, { level: 'info' });
    ctx.json({ ok: true, id, saved: true });
  });

  /* ---------- dev bridge：查结果 ---------- */
  r.get('/api/dev/result/:id', (ctx) => {
    if (!devCheck(ctx)) return ctx.json({ ok: false, error: 'bad token' }, 403);
    const id = String(ctx.params.id || '');
    const hit = devResults.get(id);
    if (!hit) return ctx.json({ ok: true, id, ready: false });
    ctx.json({ ok: true, id, ready: true, data: hit.data, ts: hit.ts });
  });

  /* ---------- dev bridge：帮助 ---------- */
  r.get('/api/dev/help', (ctx) => {
    if (!devCheck(ctx)) return ctx.json({ ok: false, error: 'bad token' }, 403);
    ctx.json({
      ok: true,
      token: DEV_TOKEN,
      commands: [
        'ping',
        'dump|module:Class[:attr]',
        'send|cmd|json',
        'call|module:Class:method|arg1;arg2',
        'table|module|attr[|outname]',
      ],
      endpoints: [
        'POST /api/dev/cmd  {cmd,arg,token}',
        'GET  /api/dev/next?token=...',
        'GET  /api/dev/result?token=...&id=...&data=...',
        'GET  /api/dev/result/:id?token=...',
      ],
    });
  });

  /* ---------- 桥探针（页面报告 typeof NeteaseMpayJSBridge） ---------- */
  r.get('/api/bridge_probe', (ctx) => {
    const q = ctx.query || {};
    logger.trace('BRIDGE_PROBE', { stage: q.stage || '', has: q.has || '', detail: q.detail || '', ip: (ctx.req.socket && ctx.req.socket.remoteAddress) || '' });
    logger.system(
      `[桥探针] ${q.stage || '-'}：typeof=${q.has || '-'}，Common 方法=[${q.detail || ''}]，UA=${q.ua || '-'}`,
      { level: q.has === 'object' ? 'success' : 'warn' }
    );
    ctx.json({ ok: true });
  });

  /* ---------- ④ 登录方式 ---------- */
  r.get('/ntunisdk/mpay/games/:gid/login_methods', (ctx) => {
    const host = cfg.publicHost || (ctx.req.headers.host || '').split(':')[0];
    let loginUrl = `http://${host}:${cfg.httpPort}/api/auth/login`;
    // 支持 data/login_url.txt 覆盖（例如走 adb reverse 时用 127.0.0.1 命中白名单）
    try {
      const override = require('fs')
        .readFileSync(require('path').join(__dirname, '..', 'data', 'login_url.txt'), 'utf8')
        .trim();
      if (override) loginUrl = override;
    } catch (_) {}
    ctx.note(`只有 type=25（自定义账号密码）；login_url=${loginUrl}`);
    logger.trace('LOGIN_METHODS', { loginUrl, ua: String(ctx.req.headers['user-agent'] || '').slice(0, 120) });
    ctx.json(samples.loginMethods(loginUrl));
  });

  /* ---------- ⑫ 按设备查历史用户 ---------- */
  r.get('/ntunisdk/mpay/games/:gid/devices/:did/users/by_oauth2', (ctx) => {
    ctx.note('文档实测返回 302，这里如实还原');
    ctx.redirect('/api/auth/login?device_id=' + encodeURIComponent(ctx.params.did));
  });

  /* ---------- ⑤ 打开登录页 ---------- */
  r.get('/api/auth/login', (ctx) => {
    // 没带 device_id 时自动生成一个，跟文档里的 32 位设备号格式一致
    const deviceId = ctx.query.device_id || crypto.randomBytes(16).toString('hex');
    ctx.note(`返回私服自己的 H5 登录页，device_id=${deviceId}`);
    ctx.res.setHeader('Cache-Control', 'no-store');
    const token = readCookie(ctx.req);
    const saved = remember.resolve(token, phone => store.findByPhone(phone));
    if (token && !saved) setCookie(ctx.res, ctx.req, '');
    const switchAccount = ctx.query.switch === '1';
    logger.trace('GET_LOGIN_PAGE', { deviceId, switchAccount, cookieRemember: !!token, cookieSaved: saved ? saved.phone : '',
      ua: String(ctx.req.headers['user-agent'] || '').slice(0, 120),
      ref: String(ctx.req.headers.referer || '').slice(0, 120) });
    ctx.html(pages.loginPage({ deviceId, switchAccount, rememberedUser: switchAccount ? '' : (saved?.phone || '') }));
  });

  /* ---------- ⑥ 提交账号密码 ---------- */
  r.post('/api/auth/login', (ctx) => {
    const b = ctx.body || {};
    const deviceId = b.device_id || ctx.query.device_id || '';
    const username = String(b.username || '').trim();
    const password = String(b.password || '');
    const wantsJson = /json/i.test(ctx.req.headers.accept || '') || /json/i.test(ctx.req.headers['content-type'] || '');
    logger.trace('POST_LOGIN', { username, deviceId, remember: b.remember, wantsJson,
      prevTok: String(b.previous_remember_token || '').slice(0, 8), cookieTok: String(readCookie(ctx.req) || '').slice(0, 8),
      ua: String(ctx.req.headers['user-agent'] || '').slice(0, 120) });

    if (!username || !password) {
      ctx.note('缺少账号或密码');
      return wantsJson
        ? ctx.json({ code: 400, msg: '账号密码不能为空' }, 400)
        : ctx.html(pages.loginPage({ deviceId, username, remember: !!b.remember, error: '账号密码不能为空' }), 200);
    }

    const user = store.findByPhone(username);
    if (!user || user.password !== password) {
      ctx.note(`登录失败：账号或密码错误（${username}）`);
      return wantsJson
        ? ctx.json({ code: 401, msg: '账号或密码错误' }, 401)
        : ctx.html(pages.loginPage({ deviceId, username, remember: !!b.remember, error: '账号或密码错误' }), 200);
    }

    const requested = b.remember === true || b.remember === '1' || b.remember === 'on';
    // JSON clients keep their existing behavior unless they explicitly opt in or out.
    const rememberOptions = {};
    if (!wantsJson || Object.prototype.hasOwnProperty.call(b, 'remember')) {
      const cookieToken = readCookie(ctx.req);
      const storedToken = b.previous_remember_token;
      if (requested) {
        const token = remember.issue(username, user, cookieToken || storedToken);
        if (cookieToken && storedToken !== cookieToken) remember.revoke(storedToken);
        setCookie(ctx.res, ctx.req, token);
        rememberOptions.rememberToken = token;
      } else {
        remember.revoke(cookieToken);
        if (storedToken !== cookieToken) remember.revoke(storedToken);
        if (cookieToken) setCookie(ctx.res, ctx.req, '');
        rememberOptions.clearRemember = true;
      }
    }
    return finishGameLogin(ctx, user, username, deviceId, wantsJson, rememberOptions);
  });

  // The browser may lose its cookie in an embedded WebView. The page can
  // submit its locally stored revocable token as a same-origin form fallback.
  r.post('/api/auth/remembered', (ctx) => {
    ctx.res.setHeader('Cache-Control', 'no-store');
    if (!sameOrigin(ctx.req)) return ctx.json({ code: 403, msg: '请求来源无效' }, 403);
    const deviceId = (ctx.body || {}).device_id || '';
    const cookieToken = readCookie(ctx.req);
    const storedToken = (ctx.body || {}).remember_token;
    const findUser = phone => store.findByPhone(phone);
    let token = cookieToken;
    let saved = remember.resolve(token, findUser);
    logger.trace('POST_REMEMBERED', { deviceId, cookieTok: String(cookieToken || '').slice(0, 8),
      storedTok: String(storedToken || '').slice(0, 8), saved: saved ? saved.phone : '' });
    if (!saved && storedToken) {
      token = storedToken;
      saved = remember.resolve(token, findUser);
    }
    if (!saved) {
      setCookie(ctx.res, ctx.req, '');
      return ctx.html(pages.loginPage({ deviceId, clearRemember: true, error: '记住的登录已失效，请重新输入账号密码' }));
    }
    const nextToken = remember.issue(saved.phone, saved.user, token);
    setCookie(ctx.res, ctx.req, nextToken);
    return finishGameLogin(ctx, saved.user, saved.phone, deviceId, false, { rememberToken: nextToken });
  });

  r.post('/api/auth/forget', (ctx) => {
    ctx.res.setHeader('Cache-Control', 'no-store');
    if (!sameOrigin(ctx.req)) return ctx.json({ code: 403, msg: '请求来源无效' }, 403);
    const cookieToken = readCookie(ctx.req);
    const storedToken = (ctx.body || {}).remember_token;
    remember.revoke(cookieToken);
    if (storedToken !== cookieToken) remember.revoke(storedToken);
    setCookie(ctx.res, ctx.req, '');
    const deviceId = (ctx.body || {}).device_id || '';
    ctx.redirect('/api/auth/login?device_id=' + encodeURIComponent(deviceId));
  });

  /* ---------- 注册（文档里登录页有「注册账号」入口） ---------- */
  r.get('/api/auth/register', (ctx) => {
    ctx.note('登录页的注册入口');
    ctx.html(pages.registerPage({ deviceId: ctx.query.device_id || '' }));
  });

  r.post('/api/auth/register', (ctx) => {
    const b = ctx.body || {};
    const phone = String(b.username || b.phone || '').trim();
    const pwd = String(b.password || '');
    const deviceId = b.device_id || '';
    if (!/^\d{6,20}$/.test(phone)) {
      return ctx.html(pages.registerPage({ deviceId, error: '请输入 6–20 位数字手机号' }), 200);
    }
    if (pwd.length < 6) {
      return ctx.html(pages.registerPage({ deviceId, error: '密码至少 6 位' }), 200);
    }
    const affiliateService = require('./agent-affiliates').affiliates;
    if (!affiliateService.rateLimit('register:' + (ctx.req.socket.remoteAddress || 'unknown'), 30))
      return ctx.html(pages.registerPage({ deviceId, username: phone, error: '注册尝试过于频繁，请稍后重试' }));
    const invite = String(b.invite_code || '').trim();
    let configured;
    try { configured = require('./config-center').read('registration_invite'); }
    catch (_) { configured = { code: '' }; }
    let expected = configured ? String(configured.code || '').trim() : String(process.env.STZB_REGISTRATION_INVITE || '').trim();
    if (!expected) {
      try { expected = fs.readFileSync(path.join(__dirname, '..', 'data', 'registration-invite-code'), 'utf8').trim(); }
      catch (_) { /* 未配置邀请码时禁止注册 */ }
    }
    const agent = affiliateService.resolveInvite(invite);
    const givenHash = crypto.createHash('sha256').update(invite).digest();
    const expectedHash = crypto.createHash('sha256').update(expected).digest();
    if (!agent && (!invite || !expected || !crypto.timingSafeEqual(givenHash, expectedHash))) {
      return ctx.html(pages.registerPage({ deviceId, username: phone, error: invite ? '邀请码无效，请联系管理员' : '请填写邀请码' }), 200);
    }
    if (store.findByPhone(phone)) {
      return ctx.html(pages.registerPage({ deviceId, error: '该账号已注册' }), 200);
    }
    let u;
    try { u = store.createUser(phone, pwd, agent ? agent.id : null); }
    catch (e) { return ctx.html(pages.registerPage({ deviceId, username: phone, error: e.message })); }
    ctx.note(`注册成功 sdkuid=${u.sdkuid}`);
    ctx.html(pages.loginPage({ deviceId, error: '' }));
  });

  /* ---------- ⑦ 换取登录凭据 ★ ---------- */
  r.post('/gas3/g10/sdk/uni_sauth', (ctx) => {
    const b = ctx.body || {};
    const now = Math.floor(Date.now() / 1000);
    const sid = String(b.sessionid || '');
    let session = store.getSession(sid);
    let sdkuid = String(b.sdkuid || '');
    let loose = false;
    let fallback = false;

    // ★ 2026-12-14 身份修复：本次登录签发的 session 最可信；其次才是客户端带来的 sdkuid，
    //   且必须能在账号库里查到。绝不把"session 失效"一律静默归到内置测试号 571286——
    //   那正是「注册新账号登录却仍是老号数据」的根因。
    if (session) {
      sdkuid = session.sdkuid;
    } else if (sdkuid && store.hasSdkUid(sdkuid)) {
      // sessionid 没命中（如客户端重连），但客户端 sdkuid 在账号库中存在 → 兼容
      loose = true;
    } else {
      // session 失效且没有有效账号：回落到内置演示账号，并显式告警（不再静默）
      sdkuid = store.defaultSdkuid;
      loose = true;
      fallback = true;
    }

    const { token, expiresAt } = store.issueToken(sdkuid, b.deviceid || '');
    logger.trace('UNI_SAUTH', { sidIn: String(sid).slice(0, 12), sidLen: String(sid).length, sessionHit: !!session,
      sessionSdkUid: session ? session.sdkuid : '', bSdkuid: b.sdkuid || '', bDeviceId: b.deviceid || '',
      loose, fallback, finalSdkuid: sdkuid, tokenOut: String(token).slice(0, 10),
      loginChannel: b.login_channel || '', sn: b.client_login_sn || '', ua: String(ctx.req.headers['user-agent'] || '').slice(0, 120) });
    logger.trace('UNI_SAUTH_BODY', { keys: Object.keys(b).sort().join(','), appChannel: b.app_channel || '', platform: b.platform || '',
      udid: b.udid || '', sdkVersion: b.sdk_version || '', isGuest: b.is_unisdk_guest, hostid: b.hostid,
      srcAppChannel: b.source_app_channel || '', srcPlatform: b.source_platform || '', deviceid: String(b.deviceid || '').slice(0, 80),
      getAccessToken: b.get_access_token, step: b.step, step2: b.step2, ip: String(b.ip || '').slice(0, 40),
      aimInfo: String(b.aim_info || '').slice(0, 160), sdklog: String(b.sdklog || '').slice(0, 700) });
    const loginJson = samples.unisdkLoginJson({
      aid: AID,
      sdkuid,
      token,
      serverTime: now,
      expiresAt,
    });

    const sign = ctx.req.headers['x-client-sign'];
    const notes = [
      `签发 gas_token（有效期 7 天，至 ${new Date(expiresAt * 1000).toLocaleString('zh-CN')}）`,
      `unisdk_login_json 里的 username 是伪造邮箱 ${sdkuid}@ad.netease.win.163.com`,
      'chl_sdk_json.sign = 64 个 0（文档 ②：签名是摆设）',
    ];
    if (sign) notes.push('X-Client-Sign 已记录，未校验');
    if (fallback) notes.push(`⚠ sessionid 未命中且无有效账号，回落到内置测试号 ${sdkuid}；若是新注册号请回登录页重新登录（账号已持久化，重启不再清空）`);
    else if (loose) notes.push('⚠ sessionid 未命中，但客户端 sdkuid 在账号库有效，按宽松模式放行');
    ctx.note(notes.join('；'));

    ctx.json({
      code: 200,
      subcode: 0,
      status: 'ok',
      aid: AID,
      sdkuid,
      gas_token: token,
      newtm: now,
      unisdk_login_json: Buffer.from(JSON.stringify(loginJson), 'utf8').toString('base64'),
      data: { app_channel: 'netease', login_type: 1 },
      // 与登录样本的外层实名信息结构一致；账号库不保存真实身份资料。
      realname_msg: { oversea: false, verify_status: 2, age_range: 3, update_guide: 0, age: 25, age_range_v2: 4 },
      aas_ban: { ban: -1, ban_msg: '' },
      first_login_platform: 'ad',
    });
  });

  /* ---------- ⑧ 准入检查 ---------- */
  r.post('/gas3/g10/sdk/check_enter', (ctx) => {
    const b = ctx.body || {};
    logger.trace('CHECK_ENTER', { sdkuid: b.sdkuid || '', aid: b.aid || '', hostid: b.hostid, roleid: b.roleid,
      sn: b.client_login_sn || '', loginChannel: b.login_channel || '', body: JSON.stringify(b).slice(0, 900), ua: String(ctx.req.headers['user-agent'] || '').slice(0, 120) });
    ctx.note('直接放行：成年人，无需角色验证（subcode=8）');
    ctx.json(samples.checkEnter());
  });

  /* ---------- ⑨ 用户协议模板（空） ---------- */
  r.get('/protocol/api/template/v89/latest.json', (ctx) => {
    let decoded = '';
    try {
      decoded = Buffer.from(ctx.query.data || '', 'base64').toString('utf8');
    } catch (_) {}
    ctx.note(`返回空对象 {}${decoded ? '；data 解出 ' + decoded : ''}`);
    ctx.json({});
  });

  /* ---------- ⑩ 补丁清单（明文 Python） ---------- */
  const patchHandler = (ctx) => {
    const host = cfg.publicHost
      ? `http://${cfg.publicHost}:${cfg.httpPort}`
      : `http://${(ctx.req.headers.host || '').split(':')[0]}:${cfg.httpPort}`;
    try { assetTrace("/var/log/stzb-hotfix-dl.log", new Date().toISOString() + " PATCHLIST " + ((ctx.req && ctx.req.url)||"") + " ip=" + ((ctx.req.socket && ctx.req.socket.remoteAddress)||"") + "\n"); } catch (_) {}

    // 支持用 data/patch_list.py 覆盖内置内容（改格式不用重新部署代码）
    const overridePath = require('path').join(__dirname, '..', 'data', 'patch_list.py');
    let body;
    try {
      const raw = require('fs').readFileSync(overridePath, 'utf8');
      // 防呆：覆盖文件里的版本号必须和当前热更版本一致，否则当过期忽略
      if (!raw.includes(hotfix.version)) {
        throw new Error('stale override');
      }
      body = raw.replace(/\{\{HOST\}\}/g, host);
      ctx.note(`返回 data/patch_list.py（${Buffer.byteLength(body)} 字节，外部覆盖文件）`);
    } catch (_) {
      body = samples.patchList({ host, version: hotfix.version, size: hotfix.size });
      ctx.note(
        `返回内置补丁清单（${Buffer.byteLength(body)} 字节）；_getUpdateInfo → (1, "${hotfix.version},${hotfix.size},${host}/${hotfix.version}.zip")`
      );
    }
    // The client derives its minifile download cache from the retail manifests.
    // Keep the native filename convention so it also derives a usable file URL.
    if (fs.existsSync(path.join(__dirname, '..', 'data', 'portrait_assets', 'index.json')) &&
        !body.includes('def getRetailUrlFormat')) {
      body += '\ndef getRetailUrlFormat(branch=None):\n    return ' +
        JSON.stringify(host + '/portrait-assets/{}retail1.{}.stzb5.all.txt') + '\n';
    }
    ctx.text(body, 'text/plain; charset=utf-8');
  };
  r.get('/pl/patch_list8', patchHandler);
  r.add('HEAD', '/pl/patch_list8', patchHandler);
  r.get('/pl/patch_list:channel', patchHandler);
  r.get('/pl/patch_list', patchHandler);

  /* ---------- ⑭ 零售资源清单（返回空，让客户端用内置资源） ---------- */
  /**
   * 零售资源清单：优先读 data/retail/<文件名>
   * 没有就返回 404（返回空 200 会让客户端认为"所有资源都不存在"，主城模型就不会下载）
   */
  const DATA = path.join(__dirname, '..', 'data');
  const servePortrait = async (ctx) => {
    const index = portraits.getIndex();
    if (!index) {
      ctx.res.writeHead(503).end('portrait index unavailable');
      return;
    }
    const requested = ctx.url.pathname;
    try { assetTrace('/var/log/stzb-portrait.log', new Date().toISOString() + ' ' + ((ctx.req && ctx.req.method) || '') + ' ' + requested + ' ' + ((ctx.req && ctx.req.socket && ctx.req.socket.remoteAddress) || '') + ' R=' + ((ctx.req && ctx.req.headers && ctx.req.headers.range) || '-') + '\n'); } catch (_e) {}
    if (/\/(?:main\.)?retail[1-9]\d*\.[\d.]+\.stzb5\.all\.txt$/.test(requested)) {
      const isMain = /\/main\./.test(requested) ? 1 : 0;
      let manifests = portraitManifests.get(index);
      if (!manifests) { manifests = {}; portraitManifests.set(index, manifests); }
      if (manifests[isMain] == null) {
        manifests[isMain] = Object.entries(index).map(([name, info]) =>
          `${isMain},${info.version},${info.size},res/${name}`).join('\n');
      }
      ctx.text(manifests[isMain], 'text/plain; charset=utf-8');
      return;
    }
    const match = requested.match(/\/res\/((?:card\/(?:card_big\/big_card_\d+\.jpg|card_picture\/pic_card_\d+\.(?:astc|png)|card_(?:images|summon|long_icon|report)\/card_\d+\.(?:astc|png)|(?:card_icon|card_report)\/card_icon_\d+\.(?:astc|png)|head_frame\/frame_\d+\.astc|card_videos_new\/new_video_\d+_1\.mp4|card_videos\/video_\d+_\d+\.mp4|card_2d_videos\/(?:big_\d+_\d+|map_videos\/map_video_\d+|facade_videos\/\d+_\d+)\.mp4)|cg\/(?:card_play\/(?:card|card_op|card_op_p)_\d+_\d+|zhaomu\/zhaomu_shuai)\.mp4))$/);
    const rel = match && match[1];
    const info = rel && portraits.getResourceInfo(rel);
    if (!info) {
      ctx.res.writeHead(404).end('portrait not found');
      return;
    }
    const isVideo = rel.endsWith('.mp4');
    const contentType = isVideo ? 'video/mp4' : 'application/octet-stream';
    const total = info.size;
    if (ctx.req && ctx.req.method === 'HEAD') {
      ctx.res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': total,
        'Accept-Ranges': 'bytes'
      }).end();
      return;
    }
    try {
      let data = await portraits.getPortrait(rel);
      const range = ctx.req.headers.range;
      if (range) {
        const rm = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
        if (rm) {
          let rStart = rm[1] === '' ? NaN : Number(rm[1]);
          let rEnd = rm[2] === '' ? NaN : Number(rm[2]);
          if (isNaN(rStart)) { rStart = Math.max(0, data.length - (isNaN(rEnd) ? 0 : rEnd)); rEnd = data.length - 1; }
          if (isNaN(rEnd) || rEnd >= data.length) rEnd = data.length - 1;
          if (rStart <= rEnd) {
            const slice = data.subarray(rStart, rEnd + 1);
            ctx.res.writeHead(206, {
              'Content-Type': contentType,
              'Content-Length': slice.length,
              'Content-Range': 'bytes ' + rStart + '-' + rEnd + '/' + data.length,
              'Accept-Ranges': 'bytes'
            });
            ctx.res.end(slice);
            return;
          }
        }
      }
      ctx.res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': data.length, 'Accept-Ranges': 'bytes' });
      ctx.res.end(data);
    } catch (error) {
      ctx.note('立绘资源下载失败 ' + rel + ' ' + error.message);
      ctx.res.writeHead(502).end('portrait unavailable');
    }
  };
  r.get('/portrait-assets/*', servePortrait);
  r.add('HEAD', '/portrait-assets/*', servePortrait);
  r.get('/portrait-repair/*', async (ctx) => {
    const name = ctx.url.pathname.slice('/portrait-repair/'.length).replace(/^res\//, '');
    try {
      const data = await portraitRepair.getRepairedPortrait(name);
      if (!data) { ctx.res.writeHead(404).end('portrait not found'); return; }
      ctx.res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': data.length });
      ctx.res.end(data);
    } catch (error) {
      ctx.note('立绘修复资源不可用 ' + name + ' ' + error.message);
      ctx.res.writeHead(409).end('portrait source changed');
    }
  });
  // Native Wwise downloads may request either the archive or its extracted bank.
  const serveSoundBank = async (ctx) => {
    const name = ctx.url.pathname.slice('/sound-assets/'.length);
    const archive = 'mf.wwise@iteration_01.bnk@798834.mf';
    const rawNames = ['wwise/iteration_01.bnk', 'res/wwise/iteration_01.bnk'];
    const archiveNames = [archive, 'mf.wwise@iteration_01.bnk@23000000.mf'];
    if (!rawNames.includes(name) && !archiveNames.includes(name)) {
      ctx.res.writeHead(404).end('sound bank not found'); return;
    }
    try {
      const cacheDir = path.join(DATA, 'portrait_assets', 'mf_cache');
      const zip = await loadMiniArchive(archive, path.join(cacheDir, archive), cacheDir);
      const bank = portraits.extractMember(zip, 'wwise/iteration_01.bnk');
      const key = Buffer.from('8e509fe8596791fb', 'hex');
      if (bank.length !== 1855775 || bank.subarray(0, 4).some((v, i) => (v ^ key[i]) !== Buffer.from('BKHD')[i]))
        throw new Error('invalid Wwise bank');
      const data = archiveNames.includes(name) ? zip : bank;
      const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': data.length, 'Accept-Ranges': 'bytes' };
      const range = /^bytes=(\d+)-(\d*)$/.exec(String(ctx.req.headers.range || ''));
      if (range) {
        const start = Number(range[1]), end = Math.min(data.length - 1, range[2] ? Number(range[2]) : data.length - 1);
        if (start > end || start >= data.length) { ctx.res.writeHead(416, { 'Content-Range': 'bytes */' + data.length }).end(); return; }
        headers['Content-Length'] = end - start + 1;
        headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + data.length;
        ctx.res.writeHead(206, headers).end(ctx.req.method === 'HEAD' ? undefined : data.subarray(start, end + 1)); return;
      }
      ctx.res.writeHead(200, headers).end(ctx.req.method === 'HEAD' ? undefined : data);
    } catch (_) { ctx.res.writeHead(502).end('sound bank unavailable'); }
  };
  r.get('/sound-assets/*', serveSoundBank);
  r.add('HEAD', '/sound-assets/*', serveSoundBank);
  const gameAssets = require('./game-assets');
  const serveGameAsset = async (ctx) => {
    const name = ctx.url.pathname.slice('/game-assets/res/'.length);
    try {
      const data = await gameAssets.load(name, loadMiniArchive, DATA);
      const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': data.length, 'Accept-Ranges': 'bytes' };
      const range = /^bytes=(\d+)-(\d*)$/.exec(String(ctx.req.headers.range || ''));
      if (range) {
        const start = Number(range[1]), end = Math.min(data.length - 1, range[2] ? Number(range[2]) : data.length - 1);
        if (start > end || start >= data.length) { ctx.res.writeHead(416, { 'Content-Range': 'bytes */' + data.length }).end(); return; }
        headers['Content-Length'] = end - start + 1;
        headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + data.length;
        ctx.res.writeHead(206, headers).end(ctx.req.method === 'HEAD' ? undefined : data.subarray(start, end + 1));
        return;
      }
      ctx.res.writeHead(200, headers).end(ctx.req.method === 'HEAD' ? undefined : data);
    } catch (err) {
      ctx.res.writeHead(err.code === 'UNKNOWN_ASSET' ? 404 : 502).end('asset unavailable');
    }
  };
  r.get('/game-assets/res/*', serveGameAsset);
  r.add('HEAD', '/game-assets/res/*', serveGameAsset);

  // Fallback for native VideoLayer: official minifile archives under /mini2/<mf>.mf
  const serveMini2 = async (ctx) => {
    const name = path.basename(ctx.url.pathname);
    if (!/^mf\.[A-Za-z0-9_@.\-]+\.mf$/.test(name)) {
      ctx.res.writeHead(404).end('not found');
      return;
    }
    try { assetTrace('/var/log/stzb-portrait.log', new Date().toISOString() + ' MINI2 ' + name + ' ' + ((ctx.req && ctx.req.socket && ctx.req.socket.remoteAddress) || '') + '\n'); } catch (_e) {}
    const cacheDir = path.join(DATA, 'portrait_assets', 'mf_cache');
    const full = path.join(cacheDir, name);
    let buf;
    try { buf = await loadMiniArchive(name, full, cacheDir); }
    catch (error) { ctx.res.writeHead(502).end(error.message.startsWith('upstream ') ? error.message : 'upstream error'); return; }
    const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': buf.length, 'Accept-Ranges': 'bytes' };
    if (ctx.req && ctx.req.method === 'HEAD') { ctx.res.writeHead(200, headers).end(); return; }
    ctx.res.writeHead(200, headers);
    ctx.res.end(buf);
  };
  r.get('/mini2/*', serveMini2);
  r.add('HEAD', '/mini2/*', serveMini2);
  const serveData = (relPath, type) => {
    const full = path.join(DATA, relPath);
    if (!fs.existsSync(full)) return null;
    return { buf: fs.readFileSync(full), type };
  };

  const retailManifest = (ctx) => {
    const name = path.basename(ctx.url.pathname);
    const hit = serveData(path.join('retail', name), 'text/plain; charset=utf-8');
    if (!hit) {
      // 返回空 200 而不是 404：404 会让客户端弹「更新错误」，空清单至少能进游戏
      ctx.note(`零售清单 ${name} 不存在（data/retail/ 下没放文件），返回空清单让客户端跳过热下载`);
      ctx.text('', 'text/plain; charset=utf-8');
      return;
    }
    ctx.note(`零售清单 ${name} → ${hit.buf.length} 字节`);
    ctx.res.writeHead(200, { 'Content-Type': hit.type, 'Content-Length': hit.buf.length });
    ctx.res.end(hit.buf);
  };

  r.get('/main.retail*', retailManifest);
  r.get('/retail*', retailManifest);          // 客户端请求 retail{版本}.stzb5.all.txt
  r.get('/hotfix-retail/*', retailManifest);
  r.get('/hotfix-retail/:ver', retailManifest);
  // 官方返回一段 Python 函数，客户端用它拿「新包/资源」地址；返回空会导致 cdn list 为空
  r.get('/pl/z_new_package_url', async (ctx) => {
    try {
      const res = await fetch('https://g10.update.netease.com/pl/z_new_package_url', {
        headers: { 'User-Agent': 'Dalvik/2.1.0' },
      });
      const body = await res.text();
      ctx.note(`代理 z_new_package_url → ${body.length} 字节`);
      ctx.text(body, 'text/plain; charset=utf-8');
    } catch (e) {
      ctx.note(`z_new_package_url 代理失败：${e.message}`);
      ctx.text('def getUrl(os, lc, ac):\n\treturn "http://stzb.163.com/index.html"', 'text/plain; charset=utf-8');
    }
  });
  // 小文件清单：代理官方 CDN 的真实清单
  // 客户端按「mf.路径@hash.mf」格式匹配资源，清单为空就认为模型不存在
  const OFFICIAL_MINIFILE = 'https://g10.update.netease.com/pl/minifile_list2';
  let minifileCache = null;
  let minifileAt = 0;
  const proxyMinifile = async (ctx) => {
    const now = Date.now();
    if (!minifileCache || now - minifileAt > 10 * 60 * 1000) {
      try {
        const res = await fetch(OFFICIAL_MINIFILE, { headers: { 'User-Agent': 'Dalvik/2.1.0' } });
        if (res.ok) {
          minifileCache = Buffer.from(await res.arrayBuffer());
          minifileAt = now;
          ctx.note(`已拉取官方小文件清单 ${minifileCache.length} 字节`);
        }
      } catch (e) {
        ctx.note(`拉取官方清单失败：${e.message}`);
      }
    }
    if (!minifileCache) {
      ctx.res.writeHead(503);
      ctx.res.end('upstream unavailable');
      return;
    }
    ctx.res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': minifileCache.length,
      'Cache-Control': 'no-cache',
    });
    ctx.res.end(minifileCache);
  };
  r.get('/pl/minifile_list2', proxyMinifile);
  r.get('/pl/preminifile_list2', proxyMinifile);

  /**
   * 热下载资源：data/cdn/ 下的文件按原路径提供
   * 例如 data/cdn/real3d/mini_zip/npc_city/A_jiangnan.zip
   */
  r.get('/real3d/*', (ctx) => {
    const rel = ctx.url.pathname.replace(/^\//, '');
    const hit = serveData(path.join('cdn', rel), 'application/octet-stream');
    if (!hit) {
      ctx.res.writeHead(404, { 'Content-Type': 'text/plain' });
      ctx.res.end('not found');
      return;
    }
    ctx.note(`CDN 资源 ${rel} → ${hit.buf.length} 字节`);
    ctx.res.writeHead(200, { 'Content-Type': hit.type, 'Content-Length': hit.buf.length });
    ctx.res.end(hit.buf);
  });

  r.get('/map_ink/*', (ctx) => {
    const rel = ctx.url.pathname.replace(/^\//, '');
    const hit = serveData(path.join('cdn', rel), 'application/octet-stream');
    if (!hit) {
      ctx.res.writeHead(404, { 'Content-Type': 'text/plain' });
      ctx.res.end('not found');
      return;
    }
    ctx.res.writeHead(200, { 'Content-Type': hit.type, 'Content-Length': hit.buf.length });
    ctx.res.end(hit.buf);
  });

  /* ---------- ⑮ 热更包 zip（真发一个 zip 出去） ---------- */
  const zipHandler = (ctx) => {
    try { assetTrace("/var/log/stzb-hotfix-dl.log", new Date().toISOString() + " ZIP " + ctx.params.version + " range=" + (ctx.req.headers.range||"") + " ip=" + ((ctx.req.socket && ctx.req.socket.remoteAddress)||"") + "\n"); } catch (_) {}
    const buf = hotfix.buffer;
    const range = ctx.req.headers.range;

    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
      if (m) {
        let start = m[1] === '' ? NaN : Number(m[1]);
        let end = m[2] === '' ? NaN : Number(m[2]);
        if (isNaN(start)) {
          const len = isNaN(end) ? 0 : end;
          start = Math.max(0, buf.length - len);
          end = buf.length - 1;
        }
        if (isNaN(end) || end >= buf.length) end = buf.length - 1;
        if (start <= end) {
          const slice = buf.subarray(start, end + 1);
          ctx.note(`热更包 Range ${range} → 206，共 ${buf.length} 字节`);
          ctx.res.writeHead(206, {
            'Content-Type': 'application/zip',
            'Content-Length': slice.length,
            'Content-Range': `bytes ${start}-${end}/${buf.length}`,
            'Accept-Ranges': 'bytes',
          });
          ctx.res.end(slice);
          return;
        }
      }
    }

    ctx.note(
      `热更包 ${ctx.params.version}.zip → ${buf.length} 字节（清单里声明 ${hotfix.size}，含 script/network/_hotfix.py）`
    );
    ctx.res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Length': buf.length,
      'Accept-Ranges': 'bytes',
      'Content-Disposition': `attachment; filename="${hotfix.version}.zip"`,
      'Cache-Control': 'no-cache',
    });
    ctx.res.end(buf);
  };
  r.get('/:version.zip', zipHandler);
  r.add('HEAD', '/:version.zip', zipHandler);

  /* ---------- ⑪ 充值入口 → 302 跳商城 ---------- */
  r.get('/pay/recharge', (ctx) => {
    const q = ctx.query;
    const ts = Math.floor(Date.now() / 1000);
    const sign = crypto.createHash('md5').update(`mock|${q.accountId || ''}|${q.role_id || ''}|${ts}`).digest('hex');
    let host = cfg.publicHost || (ctx.req.headers.host || 'localhost').split(':')[0];
    if (host === '0.0.0.0' || host === '::' || host === '[::]') host = '127.0.0.1';
    // 默认区服取「区服管理」里的第一个，别写死 3209 —— 线上 servers.json 的 id 是 1/2
    const srvList = require('./servers').list();
    const defServer = (() => {
      // 优先用上次进入的区服（否则全服维护时永远落到列表第一个，和玩家实际在玩的区不一致）
      const last = Number(require('./last-server').get(Number(q.accountId || q.userId || 0) || 0)) || 0;
      if (last && srvList.some((s) => Number(s.id) === last)) return last;
      return ((srvList.find((s) => s.status !== 'maintenance') || srvList[0] || {}).id) || 1;
    })();
    const payer = String(q.accountId || q.role_id || q.userId || '').trim();
    if (!payer) return ctx.text('缺少账号参数，请从游戏内重新打开充值中心', 'text/plain; charset=utf-8', 400);
    const payServer = Number(q.server_id || defServer) || 1;
    const ssoTicket = mallSso.issueTicket({
      accountId: payer,
      serverId: payServer,
      roleId: Number(q.role_id) || 0,
      goodId: Number(q.good_id) || 0,
    });
    const loc =
      `http://${host}:${cfg.mallPort}/mall?accountId=${encodeURIComponent(payer)}` +
      `&serverId=${encodeURIComponent(payServer)}` +
      `&sso=${encodeURIComponent(ssoTicket)}` +
      `&userId=${encodeURIComponent(q.role_id || '0')}` +
      `&goodId=${encodeURIComponent(q.good_id || '4')}` +
      `&timestamp=${ts}&sign=${sign}&invitationCode=8896&agentId=274`;
    ctx.note(`302 跳转到商城（另一台服务器 / 另一个端口 ${cfg.mallPort}）`);
    ctx.redirect(loc);
  });

  /* ---------- 首页：接口清单（方便对照文档） ---------- */
  r.get('/favicon.ico', (ctx) => {
    ctx.noContent();
  });

  r.get('/', (ctx) => {
    ctx.json({
      service: 'stzb mock server · game side',
      doc: '游戏接口文档.md',
      dashboard: `http://127.0.0.1:${cfg.adminPort}/`,
      endpoints: [
        'GET  /gas3/g10/sdk/server_time',
        'GET  /gas3/g10/sdk/get_sdk_aas_config',
        'POST /gas3/g10/sdk/uni_sauth',
        'POST /gas3/g10/sdk/check_enter',
        'GET  /ntunisdk/mpay/games/:gid/config',
        'GET  /ntunisdk/mpay/games/:gid/login_methods',
        'GET  /ntunisdk/mpay/games/:gid/devices/:did/users/by_oauth2',
        'GET  /api/auth/login',
        'POST /api/auth/login',
        'GET  /protocol/api/template/v89/latest.json',
        'GET  /pl/patch_list8',
        'GET  /hotfix-retail/:ver',
        'GET  /:version.zip',
        'GET  /pay/recharge',
      ],
      tcp: [`${cfg.host}:${cfg.loginTcp} 登录服`, `${cfg.host}:${cfg.gameTcp} 游戏服`],
    });
  });

  // 使用登录票据鉴权，区服角色由票据账号确定。
  r.post('/api/city/rebel', ctx => {
    const match=/^Bearer\s+(.+)$/i.exec(ctx.req.headers.authorization||'');
    const verified=store.verifyToken(match?.[1]);
    const uid=verified.ok?verified.rec.sdkuid:null;
    if(!uid)return ctx.json({ok:false,error:'unauthorized'},401);
    const b=ctx.body||{}, sid=Number(b.serverId);
    if(!Number.isSafeInteger(sid)||sid<1)return ctx.json({ok:false,error:'invalid_server'},400);
    const r=require('./city-siege').rebel(uid,sid,b.resources);
    if(r.ok) {
      const tcp=require('./tcp');
      for(const c of new Set([r.char,...r.changed]))tcp.syncCityRole(c);
      if(r.changed.length)tcp.broadcastCityRelations(r.char);
    }
    return ctx.json({ok:r.ok,error:r.error,remaining:r.remaining},r.ok?200:400);
  });

  // 根路径别名：SDK 的 CHANNEL_MAIN_HOST 指到根时，会直接请求 /uni_sauth、/server_time
  const origMatch = r.match.bind(r);
  const ROOT_ALIAS = {
    '/uni_sauth': '/gas3/g10/sdk/uni_sauth',
    '/server_time': '/gas3/g10/sdk/server_time',
    '/get_sdk_aas_config': '/gas3/g10/sdk/get_sdk_aas_config',
    '/check_enter': '/gas3/g10/sdk/check_enter',
  };
  r.match = (method, pathname) => origMatch(method, ROOT_ALIAS[pathname] || pathname);

  return r;
}

module.exports = { buildGameRouter };

