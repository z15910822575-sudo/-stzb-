'use strict';
/**
 * 服务端入口
 *
 *   11752  游戏侧 HTTP（文档 ①–⑮）
 *    5092  充值商城 HTTP（文档 ⑯–⑱）
 *   22001  TCP 登录服（文档 ⑲）
 *   58209  TCP 游戏服（文档 ⑳）
 *    9000  日志面板（本服务端自带）
 *
 * 零依赖，直接 `node server.js` 即可。
 */

const http = require('http');
const { Router, attach } = require('./lib/http');
const logger = require('./lib/logger');

const cfg = {
  host: process.env.HOST || '0.0.0.0',
  httpPort: Number(process.env.HTTP_PORT || 11752),
  mallPort: Number(process.env.MALL_PORT || 5092),
  loginTcp: Number(process.env.LOGIN_TCP_PORT || 22001),
  gameTcp: Number(process.env.GAME_TCP_PORT || 58209),
  adminPort: Number(process.env.ADMIN_PORT || 9000),
  // 公网部署时可固定对外地址（反向代理/端口转发时 Host 头可能不是真实地址）
  publicHost: process.env.PUBLIC_HOST || null,
  // 公网部署时设置 ADMIN_PASS，面板就会要求 Basic Auth
  adminAuth: process.env.ADMIN_PASS
    ? { user: process.env.ADMIN_USER || 'admin', pass: process.env.ADMIN_PASS }
    : null,
};

const BANNER = `
  率土之滨 · 本地 mock 服务端（依据《游戏接口文档.md》实现）
  ────────────────────────────────────────────────────────────
   游戏侧 HTTP    http://127.0.0.1:${cfg.httpPort}      ①-⑮ 共 15 个接口
   充值商城 HTTP  http://127.0.0.1:${cfg.mallPort}       ⑯-⑱ 商城 + 支付回调
   TCP 登录服     127.0.0.1:${cfg.loginTcp}              98888 / 99992 / 20008 / 20003
   TCP 游戏服     127.0.0.1:${cfg.gameTcp}              打地、地图、邮件、聊天…
  ────────────────────────────────────────────────────────────
   ★ 日志面板     http://127.0.0.1:${cfg.adminPort}
     面板鉴权     ${cfg.adminAuth ? `已开启（${cfg.adminAuth.user} / 密码见部署输出）` : '未开启（公网部署请设置 ADMIN_PASS）'}
`;

function startHttp(router, info) {
  const server = http.createServer();
  attach(server, router, info);
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`[!] 端口 ${info.port} 已被占用（${info.label}）。用环境变量换端口，例如 HTTP_PORT=11753 node server.js`);
      process.exit(1);
    }
    throw e;
  });
  const listenHost = info.side === 'admin' ? (process.env.ADMIN_HOST || '127.0.0.1') : cfg.host;
  server.listen(info.port, listenHost, () => {
    logger.system(`${info.label} 已监听 http://${listenHost}:${info.port}`, { level: 'success' });
  });
  return server;
}

async function boot() {
  // 核心状态（accounts/lands/mail/chat…）以 MySQL collections 为权威源：先加载完再 require 业务模块，
  // 因为 store 等模块在 require 时就会同步取状态。
  const allowJsonFallback = process.env.STZB_ALLOW_JSON_FALLBACK === '1';
  let dbInitOk = false;
  try {
    dbInitOk = await require('./lib/db-state').init();
    logger.system(dbInitOk ? '核心状态已切换 MySQL 权威源' : 'MySQL 不可用，核心状态未能加载', { level: dbInitOk ? 'success' : 'error' });
  } catch (e) {
    logger.system('核心状态 DB 初始化失败：' + e.message, { level: 'error' });
  }
  if (!dbInitOk && !allowJsonFallback) {
    console.error('[BOOT] MySQL 不可用，拒绝以本地旧存档进入可写游戏状态，等待数据库恢复后自动重启');
    process.exit(1);
  }
  // 玩家存档同样必须在监听端口前从 MySQL 加载完成，避免玩家在存档未就绪时进入可写状态。
  const world = require('./lib/world');
  const charsInitOk = await world.initFromDb();
  logger.system(charsInitOk ? '玩家存档已切换 MySQL 权威源' : 'MySQL 不可用，玩家存档未能加载', { level: charsInitOk ? 'success' : 'error' });
  if (!charsInitOk && !allowJsonFallback) {
    console.error('[BOOT] 玩家存档 MySQL 加载失败，拒绝进入可写游戏状态，等待数据库恢复后自动重启');
    process.exit(1);
  }
  const { buildGameRouter } = require('./lib/routes-game');
  const { buildMallRouter } = require('./lib/routes-mall');
  const { buildAdminRouter } = require('./lib/routes-admin');
  const { startTcpServers, pushFramesTo } = require('./lib/tcp');
  const schema99991 = require('./lib/schema99991');
  require('./lib/battle-profile').startReporter();
  console.log(BANNER);

  // Report short stalls even when individual request handlers are fast.
  const { monitorEventLoopDelay } = require('perf_hooks');
  const loopDelay = monitorEventLoopDelay({ resolution: 20 });
  loopDelay.enable();
  const loopMonitor = setInterval(() => {
    const maxMs = loopDelay.max / 1e6;
    const p95Ms = loopDelay.percentile(95) / 1e6;
    if (maxMs >= 150) logger.system(
      '主线程停顿 最大 ' + maxMs.toFixed(1) + 'ms，P95 ' + p95Ms.toFixed(1) + 'ms',
      { level: 'warn' }
    );
    loopDelay.reset();
  }, 10000);
  loopMonitor.unref();

  const servers = [
    startHttp(buildGameRouter(cfg), { side: 'game', port: cfg.httpPort, label: '游戏侧 HTTP' }),
    startHttp(buildMallRouter(cfg), { side: 'mall', port: cfg.mallPort, label: '充值商城 HTTP' }),
    startHttp(buildAdminRouter(cfg), {
      side: 'admin',
      port: cfg.adminPort,
      label: '日志面板',
      basicAuth: cfg.adminAuth,
    }),
  ];

  const tcp = startTcpServers(cfg);

  // ⑱ 充值到账：每 1.5 秒扫一次 Tb_user_pay_notify（store.payNotifies），把 read=0 的记录按 goodsid 发玉符并置 read=1
  setInterval(() => {
    try { require('./lib/routes-mall').deliverPendingPay(); } catch (e) { logger.system('充值到账轮询失败：' + e.message, { level: 'error' }); }
  }, 1500);

  // 平局续战：每 30 秒检查一次到点的战斗（8 回合没打完 → 5 分钟后继续）

  // 存档防漏存兜底：每 60 秒一次快照比对（未变化角色自动跳过，不写 DB），防止漏标脏导致丢档。
  const verifyCharsTimer = setInterval(() => {
    try { world.verifyCharsPersisted(); } catch (_) {}
  }, 60000);
  verifyCharsTimer.unref();

  // MySQL 权威源：从 DB 加载玩家存档（DB 空则从文件导入；文件较新则回灌；DB 不可用则沿用文件）
  try {
    world.initFromDb()
      .then(ok => logger.system(ok ? '玩家存档已切换 MySQL 权威源' : 'MySQL 不可用，玩家存档沿用 JSON 文件', { level: ok ? 'success' : 'warn' }))
      .catch(e => logger.system('玩家存档 DB 初始化失败：' + e.message, { level: 'error' }));
  } catch (e) {
    logger.system('玩家存档 DB 初始化异常：' + e.message, { level: 'error' });
  }

  const seasonMerge = require('./lib/season-merge').get();
  const tickSeasonMerge = () => {
    try { seasonMerge.tick(); }
    catch (e) { logger.system('合服计划检查失败：' + e.message, { level: 'error' }); }
  };
  tickSeasonMerge();
  setInterval(tickSeasonMerge, 5000);
  const tickWarPreparation = () => {
    try { require('./lib/war-preparation').get().tick(); }
    catch (e) { logger.system('备战区转入检查失败：' + e.message, {level:'error'}); }
  };
  tickWarPreparation();
  setInterval(tickWarPreparation, 5000);
  const leaderboard = require('./lib/leaderboard').get();
  leaderboard.tick();
  setInterval(() => leaderboard.tick(), 30000);
  for (const shard of require('./lib/servers').list()) {
    try {
      require('./lib/city-first-rewards').reconcile(shard.id, world, shard.openTime);
    } catch (e) {
      logger.system('城池首占奖励补算失败：' + e.message, { level: 'error' });
    }
  }
  setInterval(() => {
    try {
      const done = world.resumeDueBattles();
      for (const b of done) {
        logger.system(
          `[续战] 账号 ${b.userid} 大区 ${b.serverId} 地块 ${b.wid}（Lv.${b.level}）第 ${b.round} 轮 → ` +
          `${b.result === 'win' ? '胜' : b.result === 'lose' ? '败' : '平局（再等 5 分钟）'}，` +
          `剩余兵力 ${b.aRemain} vs 守军 ${b.bRemain}` +
          (b.expGains && b.expGains.length ? `，经验 +${b.expGains.reduce((a, g) => a + g.gain, 0)}` : ''),
          { level: 'info' },
        );
        // 续战经验/等级/兵力的变化必须推 Tb_hero，否则在线玩家要重登才看得到
        try {
          const c = world.getCharacter(b.userid, b.serverId);
          const rows = schema99991.heroRows(c, (b.heroIds || []).map(id => ({ id })));
          const batch = rows.map(row => schema99991.updateRow('Tb_hero', row));
          if (batch.length) pushFramesTo(b.userid, b.serverId, [[90005, batch, '推送（续战经验）']]);
        } catch (e) {
          logger.system(`[续战] 推送 Tb_hero 失败：${e.message}`, { level: 'error' });
        }
      }
    } catch (e) {
      logger.system(`[续战] 处理失败：${e.message}`, { level: 'error' });
    }
  }, 30000);
  servers.push(tcp.login, ...(tcp.games || []));

  logger.system('服务端已启动', { level: 'success' });
  // 启动只预载战报（主文件 + journal）；不再紧接着整份重写 battles.json。
  try { world.preloadBattles(); } catch (e) { console.error('[BOOT] 战报预载失败：' + e.message); }

  const shutdown = () => {
    console.log('\n正在关闭…');
    for (const s of servers) {
      try {
        s.close();
      } catch (_) {}
    }
    // 延迟合并写窗口内的最后改动必须在退出前落库。
    let flushDone = Promise.resolve();
    try {
      const w = require('./lib/world');
      const tasks = [];
      if (w.flushChars) tasks.push(Promise.resolve(w.flushChars()));
      if (w.flushBattles) { try { tasks.push(Promise.resolve(w.flushBattles())); } catch (e2) { console.error('[SHUTDOWN] flushBattles 失败：' + e2.message); } }
      tasks.push(Promise.resolve(require('./lib/mysql-store').flushCollections()));
      flushDone = Promise.all(tasks);
    } catch (e) { console.error('[SHUTDOWN] flush 失败：' + e.message); }
    // 最多等 3 秒落库，超时强制退出，避免进程挂死
    const hardExit = setTimeout(() => process.exit(0), 3000);
    flushDone.catch(() => {}).then(() => { clearTimeout(hardExit); process.exit(0); });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('uncaughtException', (e) => {
    logger.system('未捕获异常：' + (e.stack || e.message), { level: 'error' });
    console.error(e);
    // 不再在这里同步 flush：一个 HTTP/TCP 请求异常会触发 1.4MB + 10MB
    // 同步写盘，直接把整个进程卡住。持久化由 saveCharsSoon/flushChars 定时器
    // 和 SIGTERM/SIGINT 关服流程负责；异常本身不应成为写盘风暴的触发器。
  });
}

boot().catch((e) => {
  console.error('[BOOT] 启动失败：' + (e && e.stack || e));
  process.exit(1);
});
