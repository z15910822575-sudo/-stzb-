'use strict';
/**
 * 日志面板后端（端口 9000）：页面、SSE 实时流、统计、TCP 测试台
 */

const fs = require('fs');
const path = require('path');
const gameConfig = require('./game-config');
const net = require('net');
const { Router } = require('./http');
const logger = require('./logger');
const store = require('./store');
const servers = require('./servers');
const world = require('./world');
const schema99991 = require('./schema99991');
const configCenter = require('./config-center');
const unionSys = require('./union');
const { encodeUp, FrameParser, cmdName, tryParse, serializeLoose, hexDump, CMD_NAMES } = require('./protocol');

const PUB = path.join(__dirname, '..', 'public');

// 确保卡包开放配置文件存在（内容与重做前的写死列表一致）
try { configCenter.ensureCardPackActive(); } catch (_) {}

function buildAdminRouter(cfg) {
  const r = new Router('admin');
  require('./agent-routes').addAdminRoutes(r, cfg);
  const seasonSettlement = require('./season-settlement').createService();
  function settlementServer(ctx) {
    const id = Number(ctx.params.sid);
    return Number.isSafeInteger(id) && id > 0 ? servers.get(id) : null;
  }
  function settlementAuthorized(ctx, mutation = false) {
    if (!cfg.adminAuth) {
      ctx.json({ ok: false, error: '请先启用管理员鉴权' }, 503);
      return false;
    }
    ctx.res.setHeader('Cache-Control', 'no-store');
    if (mutation) {
      let same = false;
      try { same = new URL(ctx.req.headers.origin).host === ctx.req.headers.host; } catch (_) {}
      if (!same || ctx.req.headers['x-agent-request'] !== '1' ||
          !/^application\/json\b/i.test(ctx.req.headers['content-type'] || '') ||
          ctx.req.headers['sec-fetch-site'] === 'cross-site') {
        ctx.json({ ok: false, error: '请求来源无效' }, 403);
        return false;
      }
    }
    return true;
  }
  r.get('/tianxia-test', ctx => {
    if (!settlementAuthorized(ctx)) return;
    ctx.html(fs.readFileSync(path.join(PUB, 'tianxia-test.html'), 'utf8'));
  });
  r.get('/api/tianxia-test', ctx => {
    if (!settlementAuthorized(ctx)) return;
    const progress = require('./tianxia-progress');
    return ctx.json({ok:true, servers:servers.list().filter(s => s.season === 's1').map(s =>
      ({id:s.id, name:s.name, mode:progress.testSettings(s.id)}))});
  });
  r.post('/api/tianxia-test/:sid', ctx => {
    if (!settlementAuthorized(ctx, true)) return;
    const s = settlementServer(ctx), body = ctx.body || {};
    if (!s || s.season !== 's1') return ctx.json({ok:false,error:'请选择 S1 区服'}, 400);
    try {
      const mode = require('./tianxia-progress').setTestSettings(s.id, body.enabled, Number(body.seconds));
      ctx.note(`天下测试进度设置 ${s.id} ${mode.enabled ? '启用' : '停用'}，间隔 ${mode.seconds} 秒`);
      return ctx.json({ok:true, mode});
    } catch (e) { return ctx.json({ok:false,error:e.message}, 400); }
  });
  r.get('/qunxiong', ctx => {
    if (!settlementAuthorized(ctx)) return;
    ctx.html(fs.readFileSync(path.join(PUB,'qunxiong.html'),'utf8'));
  });
  r.get('/api/qunxiong/:sid', ctx => {
    if (!settlementAuthorized(ctx)) return;
    const sid=Number(ctx.params.sid), server=servers.get(sid), theme=require('./qunxiong-zhulu');
    if (!server || !theme.enabled(sid)) return ctx.json({ok:false,error:'该区未启用群雄逐鹿'},400);
    try {
      const chars=world.listCharacters(sid).filter(c=>Number(c.createTime)>0);
      const preview=seasonSettlement.preview(server);
      return ctx.json({ok:true,server:{id:sid,name:server.name},factions:theme.cfg.factions.map(f=>({id:f.id,name:f.name,region:f.region,tech:f.tech})),
        players:chars.map(c=>({uid:c.userid,name:c.name,faction:theme.faction(c)?.id||''})),
        status:preview.status,standings:preview.snapshot.standings});
    } catch(e) { return ctx.json({ok:false,error:e.message},400); }
  });
  r.post('/api/qunxiong/:sid/faction', ctx => {
    if (!settlementAuthorized(ctx,true)) return;
    const sid=Number(ctx.params.sid), body=ctx.body||{}, theme=require('./qunxiong-zhulu');
    if (!theme.enabled(sid) || Number(body.confirmId)!==sid || !theme.byId(body.faction))
      return ctx.json({ok:false,error:'区服或阵营参数无效'},400);
    try {
      if(require('./war-preparation').get().sourceLocked(sid)) throw Error('已结算，无法调整阵营');
      const c=world.getCharacter(Number(body.uid),sid);
      if(!c?.createTime) throw Error('角色不存在');
      world.tickRes(c,{persist:false});
      c.qunxiongFaction=body.faction;
      world.saveChars(c);
      logger.system('群雄逐鹿阵营调整，区服 '+sid+' 角色 '+Number(c.userid),{level:'info'});
      return ctx.json({ok:true});
    } catch(e) { return ctx.json({ok:false,error:e.message},400); }
  });
  function rolloverArgs(ctx) {
    const source=settlementServer(ctx), id=Number(ctx.params.target);
    const target=Number.isSafeInteger(id)&&id>0?servers.get(id):null;
    return {source,target,store:require('./season-rollover').store(),
      online:(uid,sid)=>require('./tcp').isSeasonCharacterOnline(uid,sid)};
  }
  r.get('/api/season-rollover/:sid/:target/preview', ctx => {
    if (!settlementAuthorized(ctx)) return;
    try {
      const {source,target,store,online}=rolloverArgs(ctx);
      return ctx.json({ok:true,...store.preview(source,target,world,online)});
    } catch(e) { return ctx.json({ok:false,error:e.message},400); }
  });
  r.post('/api/season-rollover/:sid/:target/:action', ctx => {
    if (!settlementAuthorized(ctx,true)) return;
    try {
      const {source,target,store,online}=rolloverArgs(ctx), body=ctx.body||{};
      let result;
      if(ctx.params.action==='stage') result=store.stage(source,target,world,online,String(body.token||''),body.confirmId);
      else result=store.manage(source,target,world,ctx.params.action,body.confirmId);
      logger.system('转季操作 '+ctx.params.action+' '+ctx.params.sid+' → '+ctx.params.target,{level:'info'});
      return ctx.json({ok:true,...result});
    } catch(e) { return ctx.json({ok:false,error:e.message},400); }
  });
  r.get('/api/war-preparation/status', ctx => {
    if (!settlementAuthorized(ctx)) return;
    try { return ctx.json({ok:true, cycles:require('./war-preparation').get().status()}); }
    catch(e) { return ctx.json({ok:false,error:e.message},400); }
  });
  r.post('/api/war-preparation/retry', ctx => {
    if (!settlementAuthorized(ctx,true)) return;
    try { return ctx.json({ok:true, cycles:require('./war-preparation').get().retry()}); }
    catch(e) { return ctx.json({ok:false,error:e.message},400); }
  });
  require('./season-preparation').addRoutes(r, cfg, settlementAuthorized);
  require('./season-merge').addRoutes(r, settlementAuthorized);
  r.get('/api/season-settlement/:sid/preview', ctx => {
    if (!settlementAuthorized(ctx)) return;
    const server = settlementServer(ctx);
    if (!server) return ctx.json({ ok: false, error: '区服不存在' }, 404);
    try { return ctx.json({ ok: true, ...seasonSettlement.preview(server) }); }
    catch (e) { return ctx.json({ ok: false, error: e.message }, 400); }
  });
  r.post('/api/season-settlement/:sid/finalize', ctx => {
    if (!settlementAuthorized(ctx, true)) return;
    const server = settlementServer(ctx);
    if (!server) return ctx.json({ ok: false, error: '区服不存在' }, 404);
    try {
      const body = ctx.body || {};
      const result = seasonSettlement.finalize(server, String(body.token || ''), body.confirmId);
      logger.system('赛季结算 ' + result.key + ' ' + result.status, { level: 'success' });
      return ctx.json({ ok: true, ...result });
    } catch (e) { return ctx.json({ ok: false, error: e.message }, 400); }
  });
  // 复用登录时的结算信号，供在线客户端验证动画接收。
  r.post('/api/season-settlement/:sid/presentation-test', ctx => {
    if (!settlementAuthorized(ctx, true)) return;
    const server = settlementServer(ctx), body = ctx.body || {};
    if (!server || Number(body.confirmId) !== Number(server.id))
      return ctx.json({ ok: false, error: '请确认区服 ID' }, 400);
    try {
      const preview = seasonSettlement.preview(server);
      if (preview.status !== 'completed')
        return ctx.json({ ok: false, error: '需要已完成的结算' }, 400);
      const tcp = require('./tcp'), presentation = require('./season-presentation').store();
      if (body.replayUid !== undefined) {
        const uid = Number(body.replayUid);
        const player = preview.snapshot.recipients.find(p => Number(p.uid) === uid && p.eligible);
        if (!Number.isSafeInteger(uid) || !player || body.dryRun ||
            (!body.queueOnly && !tcp.isSeasonCharacterOnline(uid, server.id)))
          return ctx.json({ok:false,error:'重播需要指定在线且有资格的角色'},400);
        const row = presentation.replay(server, uid, { ...preview, status:'completed' }, player);
        if (body.queueOnly) return ctx.json({ok:!!row,queued:!!row});
        const sent = row ? tcp.pushFramesTo(uid, server.id, [[90005, [
          [3, 'Tb_sys_user_config', row[0]], [1, 'Tb_sys_user_config', row]
        ], '赛季结算动画重播']]) : 0;
        return ctx.json({ok:!!sent,sent});
      }
      let online = 0, sent = 0;
      for (const player of preview.snapshot.recipients) {
        if (!player.eligible || !tcp.isSeasonCharacterOnline(player.uid, server.id)) continue;
        online++;
        const row = presentation.rowFor(server, player.uid, { ...preview, status: 'completed' }, player);
        if (row && !body.dryRun)
          sent += tcp.pushFramesTo(player.uid, server.id, [[90005, [[1, 'Tb_sys_user_config', row]], '赛季结算动画']]);
      }
      return ctx.json({ ok: true, online, sent });
    } catch (e) { return ctx.json({ ok: false, error: e.message }, 400); }
  });
  const monitor = new (require('./system-monitor').SystemMonitor)();
  monitor.start();
  r.get('/api/system/metrics', ctx => {
    ctx.res.setHeader('Cache-Control','no-store');
    ctx.json(monitor.snapshot({http:cfg.httpPort,mall:cfg.mallPort,loginTcp:cfg.loginTcp,gameTcp:cfg.gameTcp,admin:cfg.adminPort}));
  });

  /* ---------------- 静态资源 ---------------- */
  const staticFile = (file, type) => (ctx) => {
    const p = path.join(PUB, file);
    fs.readFile(p, (err, buf) => {
      if (err) return ctx.text('not found', 'text/plain', 404);
      ctx.res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      ctx.res.end(buf);
      ctx.note(null);
    });
  };

  r.get('/', (ctx) => {
    // ★ 2026-12-16：首页切到新的单页工作台。旧版仍在 /index.html（保留回退余地）。
    const p = path.join(PUB, 'app-new.html');
    fs.readFile(p, (err, buf) => {
      if (err) return ctx.text('app-new.html 缺失', 'text/plain', 500);
      ctx.res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      ctx.res.end(buf);
    });
  });
  r.get('/index.html', staticFile('index.html', 'text/html; charset=utf-8'));
  r.get('/app.js', staticFile('app.js', 'application/javascript; charset=utf-8'));
  r.get('/style.css', staticFile('style.css', 'text/css; charset=utf-8'));
  r.get('/servers.html', staticFile('servers.html', 'text/html; charset=utf-8'));
  r.get('/servers.js', staticFile('servers.js', 'application/javascript; charset=utf-8'));
  r.get('/world.html', staticFile('world.html', 'text/html; charset=utf-8'));
  r.get('/world.js', staticFile('world.js', 'application/javascript; charset=utf-8'));
  r.get('/config.html', staticFile('config.html', 'text/html; charset=utf-8'));
  r.get('/config.js', staticFile('config.js', 'application/javascript; charset=utf-8'));
  r.get('/gm.html', staticFile('gm.html', 'text/html; charset=utf-8'));
  r.get('/gm.js', staticFile('gm.js', 'application/javascript; charset=utf-8'));
  r.get('/cdk.html', staticFile('cdk.html', 'text/html; charset=utf-8'));
  r.get('/cdk.js', staticFile('cdk.js', 'application/javascript; charset=utf-8'));
  r.get('/mail-hero-picker.js', staticFile('mail-hero-picker.js', 'application/javascript; charset=utf-8'));
  r.get('/app-new.html', staticFile('app-new.html', 'text/html; charset=utf-8'));
  r.get('/app-new.js', staticFile('app-new.js', 'application/javascript; charset=utf-8'));
  r.get('/app-new.css', staticFile('app-new.css', 'text/css; charset=utf-8'));
  r.get('/system-dashboard.js', staticFile('system-dashboard.js', 'application/javascript; charset=utf-8'));
  r.get('/favicon.ico', (ctx) => {
    ctx.noContent();
  });

  /* ---------------- 手机端上传客户端日志 ----------------
   * 手机不在电脑跟前时用：手机浏览器打开 http://<ip>:9000/upload
   * 手机端只上传末尾 3MB（客户端日志动辄几 MB，卡住的关键信息都在末尾）。
   */
  const LOG_DIR = path.join(__dirname, '..', 'data', 'client_logs');

  /* ---------------- CDK 兑换码管理 ---------------- */
  r.get('/api/cdk/list', (ctx) => {
    const cdk = require('./cdk');
    const data = cdk.list({ q: ctx.query.q, status: ctx.query.status, limit: ctx.query.limit });
    ctx.res.setHeader('Cache-Control', 'no-store');
    ctx.json(Object.assign({ ok: true }, data));
  });

  r.post('/api/cdk/generate', (ctx) => {
    const cdk = require('./cdk');
    const b = ctx.body || {};
    const out = cdk.generate({ count: b.count, rewards: b.rewards, note: b.note, expiresDays: b.expiresDays, prefix: b.prefix });
    if (!out.ok) return ctx.json({ ok: false, error: out.error }, 400);
    ctx.note(`GM 生成 CDK ${out.codes.length} 张：${out.rewardText}`);
    ctx.json({
      ok: true, batchId: out.batchId, count: out.codes.length, codes: out.codes,
      rewardText: out.rewardText, entries: out.entries.map((e) => ({ code: e.code, expiresAt: e.expiresAt })),
    });
  });

  r.post('/api/cdk/toggle', (ctx) => {
    const cdk = require('./cdk');
    const b = ctx.body || {};
    const out = cdk.setDisabled(b.code, !!b.disabled);
    if (!out.ok) return ctx.json({ ok: false, error: out.error, msg: out.msg }, 400);
    ctx.note(`GM ${out.entry.disabled ? '停用' : '启用'} CDK ${out.entry.code}`);
    ctx.json({ ok: true, entry: { code: out.entry.code, disabled: !!out.entry.disabled } });
  });

  r.get('/api/cdk/settings', (ctx) => {
    ctx.res.setHeader('Cache-Control', 'no-store');
    ctx.json({ ok: true, settings: require('./cdk').getSettings() });
  });

  r.post('/api/cdk/settings', (ctx) => {
    const out = require('./cdk').updateSettings(ctx.body || {});
    if (!out.ok) return ctx.json({ ok: false, error: out.error }, 400);
    ctx.note(`GM 更新 CDK 设置：${JSON.stringify(out.settings)}`);
    ctx.json({ ok: true, settings: out.settings });
  });

  r.get('/upload', (ctx) => {
    ctx.html(`<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>上传客户端日志</title>
<style>
 body{font:16px/1.6 -apple-system,"PingFang SC","Noto Sans CJK SC",sans-serif;margin:0;padding:18px;background:#14161a;color:#e8eaed}
 h1{font-size:19px;margin:0 0 14px;font-weight:600}
 .box{background:#1d2026;border:1px solid #2c313a;border-radius:12px;padding:16px;margin-bottom:16px}
 .path{word-break:break-all;color:#8ab4f8;font-size:13px;background:#111318;padding:10px;border-radius:8px;margin:10px 0;font-family:monospace}
 .tip{color:#9aa4b2;font-size:13px}
 input[type=file]{width:100%;padding:14px;background:#111318;border:1px dashed #3a4150;border-radius:10px;color:#e8eaed;font-size:15px;box-sizing:border-box}
 button{width:100%;padding:15px;margin-top:12px;font-size:17px;font-weight:600;border:0;border-radius:10px;background:#2f7cf6;color:#fff}
 button:disabled{background:#39424f;color:#98a2b3}
 #out{margin-top:14px;font-size:14px;white-space:pre-wrap;color:#9fe6a0;font-family:monospace}
 ol{padding-left:22px;margin:8px 0} li{margin:7px 0}
</style></head><body>
<h1>上传客户端日志</h1>
<div class="box">
<ol>
<li>打开手机自带「文件管理」</li>
<li>进入下面这个目录，把 <b>log.txt</b> 复制到「下载 / Download」</li>
<li>回到本页，点选择框选 Download 里的 log.txt，再点上传</li>
</ol>
<div class="path">内部存储/Android/data/com.netease.stzb.netease.d35p11752/files/netease/stzb/log.txt</div>
<div class="tip">文件管理器进不去 Android/data 时：先在文件管理里开启「显示隐藏文件」，或直接用 MT 管理器 / ES 文件浏览器。只上传末尾 3MB，够定位。</div>
</div>
<div class="box">
<input id="f" type="file" multiple>
<button id="b" disabled>上传</button>
<div id="out"></div>
</div>
<script>
var f=document.getElementById('f'),b=document.getElementById('b'),out=document.getElementById('out'),files=[];
f.onchange=function(){files=[].slice.call(f.files||[]);b.disabled=!files.length;out.textContent=files.map(function(x){return x.name+'  '+Math.round(x.size/1024)+'KB';}).join('\\n');};
b.onclick=async function(){
  b.disabled=true;out.textContent='';
  for(var i=0;i<files.length;i++){
    var file=files[i];
    try{
      var start=Math.max(0,file.size-3000000);
      var text=await file.slice(start).text();
      out.textContent+='上传 '+file.name+'（'+Math.round(text.length/1024)+'KB）…\\n';
      var r=await fetch('/api/upload-log',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:file.name,text:text})});
      var j=await r.json();
      out.textContent += j.ok ? ('✓ 已收到 '+j.file+'（'+j.bytes+' 字节 / '+j.lines+' 行）\\n') : ('✗ '+(j.msg||'失败')+'\\n');
    }catch(e){ out.textContent += '✗ '+e.message+'\\n'; }
  }
  b.disabled=false;
};
</script></body></html>`);
  });

  r.post('/api/upload-log', (ctx) => {
    const b = ctx.body && typeof ctx.body === 'object' ? ctx.body : {};
    const text = String(b.text || '');
    if (!text) return ctx.json({ ok: false, msg: '没收到内容' }, 400);
    const safe = String(b.name || 'log.txt').replace(/[^\w.\-]+/g, '_').slice(-50) || 'log.txt';
    try {
      fs.mkdirSync(LOG_DIR, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file = `${stamp}-${safe}`;
      fs.writeFileSync(path.join(LOG_DIR, file), text, 'utf8');
      const bytes = Buffer.byteLength(text);
      ctx.note(`收到客户端日志 ${file}（${bytes} 字节）`);
      return ctx.json({ ok: true, file, bytes, lines: text.split('\n').length });
    } catch (e) {
      return ctx.json({ ok: false, msg: `写入失败：${e.message}` }, 500);
    }
  });

  r.get('/api/client-logs', (ctx) => {
    let list = [];
    try {
      list = fs.readdirSync(LOG_DIR).map((f) => {
        const st = fs.statSync(path.join(LOG_DIR, f));
        return { file: f, bytes: st.size, mtime: st.mtimeMs };
      }).sort((a, b) => b.mtime - a.mtime);
    } catch (_) {}
    ctx.json({ dir: LOG_DIR, logs: list });
  });

  /* ---------------- 日志 ---------------- */
  r.get('/api/logs', (ctx) => {
    const limit = Math.min(Number(ctx.query.limit || 300), 3000);
    ctx.json({ logs: logger.recent(limit), stats: logger.snapshotStats() });
  });

  r.get('/api/stats', (ctx) => {
    ctx.json({
      stats: logger.snapshotStats(),
      state: {
        users: store.users.size,
        sessions: store.sessions.size,
        tokens: store.tokens.size,
        payNotifies: store.payNotifies.length,
      },
      ports: {
        http: cfg.httpPort,
        mall: cfg.mallPort,
        loginTcp: cfg.loginTcp,
        gameTcp: cfg.gameTcp,
      },
    });
  });

  r.post('/api/logs/clear', (ctx) => {
    logger.clear();
    ctx.json({ ok: true });
  });

  /* ---------------- SSE 实时流 ---------------- */
  r.get('/api/logs/stream', (ctx) => {
    const res = ctx.res;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    // 先补发最近日志，避免刷新后空白
    for (const e of logger.recent(200)) res.write(`data: ${JSON.stringify(e)}\n\n`);

    const unsub = logger.subscribe(res);
    const hb = setInterval(() => {
      try {
        res.write(': hb\n\n');
      } catch (_) {}
    }, 20000);

    ctx.req.on('close', () => {
      clearInterval(hb);
      unsub();
    });
  });

  /* ---------------- 消息号字典 ---------------- */
  r.get('/api/cmd-names', (ctx) => {
    ctx.json(CMD_NAMES);
  });

  /* ---------------- TCP 测试台 ---------------- */
  // 连胜播报调试：手动往在线玩家推一条 2200 跑马灯（force 跳过档位节流）
  r.post('/api/notice/test', (ctx) => {
    const b = ctx.body || {};
    const pushed = require('./tcp').broadcastStreakNotice({
      serverId: Number(b.serverId || 1),
      wid: Number(b.wid || 4470181),
      joinId: Number(b.joinId || (Date.now() % 100000000)),
      uid: Number(b.uid || 0),
      enemyUid: Number(b.enemyUid || 0),
      count: Number(b.count || 12),
      attacker: b.attacker || '无敌的我',
      defender: b.defender || '陪练小号',
      force: true,
    });
    ctx.json({ ok: true, pushed });
  });


  r.post('/api/occupation/test', (ctx) => {
    const b = ctx.body || {};
    ctx.json(require('./tcp').testWorldOccupation(Number(b.serverId || 1), Number(b.wid || 7670103), Number(b.uid || 571286)));
  });
  r.post('/api/nation/notice-test', (ctx) => {
    const b = ctx.body || {};
    ctx.json(require('./tcp').testNationNotice(Number(b.serverId || 1), b.kind || 'start', Number(b.unionId || 1001)));
  });
  r.post('/api/streak/army-effect-test', (ctx) => {
    const b = ctx.body || {};
    const pushed = require('./tcp').broadcastArmyEffectTest({
      serverId: Number(b.serverId || 1),
      wid: Number(b.wid || 4470178),
      uid: Number(b.uid || 571286),
      armyId: Number(b.armyId || 0),
      index: b.index,
      battleEffect: b.battleEffect || '',
    });
    ctx.json({ ok: true, pushed });
  });

  r.post('/api/streak/army-battle-show', (ctx) => {
    const b = ctx.body || {};
    ctx.json({ ok: true, result: require('./tcp').broadcastArmyBattleShow({
      serverId: Number(b.serverId || 1), uid: Number(b.uid || 571286),
      armyId: Number(b.armyId || 0), clear: !!b.clear, battleShow: b.battleShow,
    }) });
  });

  r.post('/api/streak/demo', (ctx) => {
    const b = ctx.body || {};
    const data = ctx.json;
    const r = require('./tcp').streakDemo({
      serverId: Number(b.serverId || 1), uid: Number(b.uid || 571286),
      armyId: Number(b.armyId || 0), wid: Number(b.wid || 4470181),
      restoreMs: Number(b.restoreMs || 25000),
      battleShow: b.battleShow || JSON.stringify({ type: 1, time: Math.floor(Date.now()/1000),
        wid: Number(b.wid || 4470181), hero: b.hero || [100035,100028,100023],
        solider: [5000,5000,5000], name: b.name || '无敌的我', num: Number(b.num) || 2,
        user_id: Number(b.uid || 571286), union_id: 0, force: 0, bg_num: Number(b.bg) || 101636 }),
    });
    data({ ok: true, result: r });
  });

  r.post('/api/streak/army-dict-test', (ctx) => {
    const b = ctx.body || {};
    ctx.json({ ok: true, result: require('./tcp').armyEffectDictTest({
      serverId: Number(b.serverId || 1), uid: Number(b.uid || 571286),
      wid: Number(b.wid || 4470181), armyId: Number(b.armyId || 998877),
      name: b.name, battleEffect: b.battleEffect || '',
    }) });
  });

  r.post('/api/tcp/send', (ctx) => {
    const b = ctx.body || {};
    const port = Number(b.port || cfg.gameTcp);
    const cmd = Number(b.cmd);
    const waitMs = Math.min(Number(b.wait || 1200), 8000);
    if (!cmd) return ctx.json({ ok: false, error: 'cmd 必填' }, 400);

    let payloadText;
    if (typeof b.payload === 'string') {
      // 允许直接写 [1,2] 这种紧凑格式，也允许写 JSON
      payloadText = b.payload.trim();
      if (payloadText.startsWith('{') || payloadText.startsWith('[')) {
        const t = tryParse(payloadText);
        if (t.ok) payloadText = serializeLoose(t.value);
      }
    } else if (b.payload !== undefined) {
      payloadText = serializeLoose(b.payload);
    } else {
      payloadText = '[]';
    }

    const seq = Number(b.seq || 1);
    const serverId = Number(b.serverId != null ? b.serverId : port === cfg.gameTcp ? 3209 : 0);
    const auth = b.auth || '';

    const socket = new net.Socket();
    const received = [];
    const parser = new FrameParser('down');
    let settled = false;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch (_) {}
      ctx.json({
        ok: !err,
        error: err || null,
        sent: { port, cmd, cmdName: cmdName(cmd), seq, serverId, payload: payloadText },
        frames: received,
      });
    };

    socket.setTimeout(waitMs, () => finish(null));
    socket.on('connect', () => {
      const frame = encodeUp(cmd, { seq, serverId, auth, plain: payloadText });
      socket.write(frame);
      logger.tcp({
        direction: 'in',
        port,
        connId: 0,
        remote: 'dashboard-test',
        cmd,
        cmdName: cmdName(cmd),
        seq,
        payload: payloadText,
        bytes: frame.length,
        hex: hexDump(frame),
        note: '来自日志面板的 TCP 测试台',
      });
    });
    socket.on('data', (chunk) => {
      try {
        for (const f of parser.push(chunk)) {
          const parsed = tryParse(f.plainText);
          received.push({
            cmd: f.cmd,
            cmdName: cmdName(f.cmd),
            seq: f.seq,
            payload: f.plainText,
            parsed: parsed.ok ? parsed.value : undefined,
            bytes: f.total,
            hex: hexDump(f.raw),
          });
          logger.tcp({
            direction: 'out',
            port,
            connId: 0,
            remote: 'dashboard-test',
            cmd: f.cmd,
            cmdName: cmdName(f.cmd),
            seq: f.seq,
            payload: f.plainText.slice(0, 4000),
            bytes: f.total,
            hex: hexDump(f.raw),
            note: '测试台收到',
          });
        }
      } catch (e) {
        finish('拆帧失败：' + e.message);
      }
    });
    socket.on('error', (e) => finish(e.message));
    socket.connect(port, cfg.host);
  });

  /* ---------------- 数据状态 ---------------- */
  /* ---- 地图与战斗配置 ---- */
  r.get('/api/config', (ctx) => {
    ctx.json(gameConfig.load());
  });

  r.post('/api/config', (ctx) => {
    const body = ctx.body || {};
    const errs = gameConfig.validate(body);
    if (errs.length) return ctx.json({ ok: false, errors: errs });
    try {
      const saved = gameConfig.save(body);
      ctx.json({ ok: true, config: saved });
    } catch (e) {
      ctx.json({ ok: false, error: e.message });
    }
  });

  /* ---------------- 配置中心 ----------------
   * 统一管理 data/ 下的运营可配置 JSON：列表 / 读取 / 保存 / 回滚 / 备份列表。
   * 白名单 + 自动备份 + 校验，避免误改存档。
   */
  r.get('/api/market-catalog', ctx => {
    ctx.res.setHeader('Cache-Control', 'no-store');
    ctx.json({ ok: true, ...require('./market-settings').list() });
  });

  r.get('/api/config-center', (ctx) => {
    ctx.json({ ok: true, items: configCenter.meta() });
  });

  // 卡包清单：供配置中心的卡包勾选编辑器展示（全部卡包 + 是否默认/赛季包的标记）
  r.get('/api/packs', (ctx) => {
    const def = configCenter.DEFAULT_ACTIVE_PACKS.map(Number);
    const all = world.cardPackList ? world.cardPackList() : null;
    const raw = all || require('../data/card_pack.json');
    const packs = {};
    for (const [id, p] of Object.entries(raw)) {
      const nid = Number(id);
      if (!nid || !p) continue;
      packs[id] = {
        id: nid,
        name: p.name || null,
        heroes: Array.isArray(p.heroes) ? p.heroes.length : 0,
        isDefault: def.indexOf(nid) >= 0 && [801, 101, 1910, 725, 281, 906, 907].indexOf(nid) >= 0,
        category: require('./card-pack-seasons').categoryFor(nid),
        isSeason: nid >= 901 && nid <= 907,
      };
    }
    ctx.json({ ok: true, packs });
  });

  r.get('/api/config-center/:key', (ctx) => {
    const j = configCenter.get(ctx.params.key);
    ctx.json(j);
  });

  r.post('/api/config-center/:key', (ctx) => {
    const key = ctx.params.key;
    const b = ctx.body || {};
    if (b.value === undefined) return ctx.json({ ok: false, error: '缺少 value' }, 400);
    const res = configCenter.save(key, b.value);
    if (!res.ok) return ctx.json(res, 400);
    const it = configCenter.meta().find((x) => x.key === key);
    logger.system(`配置中心更新「${it ? it.title : key}」→ 已备份 ${res.backup}`, { level: 'success' });
    ctx.json({ ok: true, ...res });
  });

  r.get('/api/config-center/:key/backups', (ctx) => {
    ctx.json({ ok: true, backups: configCenter.listBackups(ctx.params.key) });
  });

  r.post('/api/config-center/:key/restore', (ctx) => {
    const b = ctx.body || {};
    if (!b.name) return ctx.json({ ok: false, error: '缺少备份名 name' }, 400);
    const res = configCenter.restore(ctx.params.key, b.name);
    if (!res.ok) return ctx.json(res, 400);
    logger.system(`配置中心回滚 ${ctx.params.key} ← ${b.name}`, { level: 'warn' });
    ctx.json({ ok: true, ...res });
  });

  r.get('/api/state', (ctx) => {
    ctx.json({
      users: [...store.users.entries()].map(([phone, u]) => ({ phone, sdkuid: u.sdkuid, nickname: u.nickname })),
      tokens: store.tokenCount(),
      sessions: store.sessions.size,
      payNotifies: store.payNotifies,
    });
  });

  /* ---------------- GM：发虎符 / 玉符 ----------------
   * POST /api/gm/currency
   *   { userid, serverId, hufu, yufu, absolute }
   * 虎符 → Tb_user.hufu_cur，玉符 → Tb_user.yuan_bao_cur；
   * 在线时立刻推 90005 刷顶栏，离线则只落存档（下次登录生效）。
   */
  r.get('/api/custom-heroes', (ctx) => {
    ctx.json({ heroes: [require('./custom-heroes').definition], clientBuild: 'yingzheng-v1' });
  });

  r.post('/api/gm/custom-hero', (ctx) => {
    const b = ctx.body || {};
    const custom = require('./custom-heroes');
    if (b.clientBuild !== custom.definition.clientBuild)
      return ctx.json({ ok: false, error: 'custom_client_required', required: custom.definition.clientBuild }, 400);
    const userid = Number(b.userid), serverId = Number(b.serverId || 1);
    if (!Number.isSafeInteger(userid) || userid <= 0 || !Number.isSafeInteger(serverId) || serverId <= 0)
      return ctx.json({ ok: false, error: 'invalid_character' }, 400);
    const char = world.getCharacter(userid, serverId);
    if (!char) return ctx.json({ ok: false, error: 'character_not_found' }, 404);
    const existing = (char.heroes || []).find(h => custom.isCustom(h.heroId));
    if (existing) return ctx.json({ ok: true, existing: true, hero: existing, reloginRequired: true });
    const granted = world.addHero(userid, serverId, custom.heroId);
    ctx.note(`GM 自定义武将 ${userid}:${serverId} 嬴政 ${granted.hero.id}（重登加载）`);
    // Deliberately no unsolicited push to connections that may still run the old APK.
    ctx.json({ ok: true, hero: granted.hero, reloginRequired: true, clientBuild: custom.definition.clientBuild });
  });

  r.post('/api/gm/currency', (ctx) => {
    const b = ctx.body || {};
    const userid = Number(b.userid || b.uid || 0);
    const serverId = Number(b.serverId || b.sid || 1);
    const hufu = b.hufu === undefined || b.hufu === null || b.hufu === '' ? undefined : Number(b.hufu);
    const yufu = b.yufu === undefined || b.yufu === null || b.yufu === '' ? undefined : Number(b.yufu);
    if (!userid) return ctx.json({ ok: false, error: 'userid 必填' }, 400);
    if (hufu === undefined && yufu === undefined) {
      return ctx.json({ ok: false, error: 'hufu / yufu 至少给一个' }, 400);
    }
    const r = world.giveCurrency(userid, serverId, { hufu, yufu, absolute: !!b.absolute });
    if (!r || !r.ok) {
      return ctx.json({ ok: false, error: `找不到角色 ${userid}:${serverId}` }, 404);
    }
    let pushed = 0;
    try {
      pushed = require('./tcp').pushUserRow(userid, serverId, r.char);
    } catch (e) {
      logger.system(`GM 推送失败：${e.message}`, { level: 'error' });
    }
    ctx.note(
      `GM 发放 ${userid}:${serverId} 虎符=${r.hufu} 玉符=${r.yufu}` +
        `（${b.absolute ? '置为' : '累加'}，在线推送 ${pushed} 帧）`
    );
    ctx.json({ ok: true, userid, serverId, hufu: r.hufu, yufu: r.yufu, pushed });
  });

  /* ---------------- GM：发放战法经验 ----------------
   * POST /api/gm/skill_exp { userid, serverId, amount, absolute }
   * 战法经验在 Tb_user_res 列91（skill_value_cur），存档字段 char.res.skill。
   */
  r.post('/api/gm/skill_exp', (ctx) => {
    const b = ctx.body || {};
    const userid = Number(b.userid || b.uid || 0);
    const serverId = Number(b.serverId || b.sid || 1);
    const amount = Number(b.amount !== undefined && b.amount !== null && b.amount !== '' ? b.amount : 0);
    if (!userid) return ctx.json({ ok: false, error: 'userid 必填' }, 400);
    if (!Number.isFinite(amount)) return ctx.json({ ok: false, error: 'amount 必须是数字' }, 400);
    const c = world.getCharacter(userid, serverId);
    if (!c) return ctx.json({ ok: false, error: `找不到角色 ${userid}:${serverId}` }, 404);
    const res = world.ensureRes(c);
    const before = Number(res.skill || 0);
    res.skill = b.absolute ? Math.max(0, amount) : Math.max(0, before + amount);
    world.saveChars(c);
    let pushed = 0;
    try {
      pushed = require('./tcp').pushResRow(userid, serverId, c);
    } catch (e) {
      logger.system(`GM 战法经验推送失败：${e.message}`, { level: 'error' });
    }
    ctx.note(`GM 战法经验 ${userid}:${serverId} ${before} → ${res.skill}（在线推送 ${pushed} 帧）`);
    ctx.json({ ok: true, userid, serverId, before, skill: res.skill, pushed });
  });


  /* ---------------- GM：发放四项资源 ----------------
   * POST /api/gm/resource { userid, serverId, wood, stone, iron, food, absolute, raiseCap }
   * 资源存 char.res.{wood,stone,iron,food}，对应 Tb_user_res。
   * 默认增量发放；absolute=true 则置为指定值。
   * raiseCap=true（默认）：发放后若超过上限，自动把对应 *Max 提到新值，
   *   否则 tickRes 结算时会把超出部分截断掉。
   */
  r.post('/api/gm/resource', (ctx) => {
    const b = ctx.body || {};
    const userid = Number(b.userid || b.uid || 0);
    const serverId = Number(b.serverId || b.sid || 1);
    if (!userid) return ctx.json({ ok: false, error: 'userid 必填' }, 400);
    const c = world.getCharacter(userid, serverId);
    if (!c) return ctx.json({ ok: false, error: `找不到角色 ${userid}:${serverId}` }, 404);
    const res = world.ensureRes(c);
    const keys = ['wood', 'stone', 'iron', 'food'];
    const delta = {}, before = {};
    for (const k of keys) {
      if (b[k] === undefined || b[k] === null || b[k] === '') continue;
      const n = Number(b[k]);
      if (!Number.isFinite(n)) return ctx.json({ ok: false, error: `${k} 必须是数字` }, 400);
      delta[k] = Math.trunc(n);
    }
    if (!Object.keys(delta).length)
      return ctx.json({ ok: false, error: 'wood/stone/iron/food 至少给一个' }, 400);
    for (const k of Object.keys(delta)) {
      before[k] = Number(res[k]) || 0;
      res[k] = b.absolute ? Math.max(0, delta[k]) : Math.max(0, before[k] + delta[k]);
      const maxKey = k + 'Max';
      if (b.raiseCap !== false && res[k] > (Number(res[maxKey]) || 0)) res[maxKey] = res[k];
    }
    world.saveChars(c);
    let pushed = 0;
    try {
      pushed = require('./tcp').pushResRow(userid, serverId, c);
    } catch (e) {
      logger.system(`GM 资源推送失败：${e.message}`, { level: 'error' });
    }
    const after = {}, caps = {};
    for (const k of Object.keys(delta)) { after[k] = res[k]; caps[k + 'Max'] = res[k + 'Max']; }
    ctx.note(`GM 资源 ${userid}:${serverId} ` +
      Object.keys(delta).map((k) => `${k}=${before[k]}→${res[k]}`).join(' ') +
      `（在线推送 ${pushed} 帧）`);
    ctx.json({ ok: true, userid, serverId, before, after, caps, pushed });
  });

  /* ---------------- GM：补满部队兵力 ----------------
   * POST /api/gm/army/refill { userid, serverId }
   * 存量存档里大量武将 hp=0 / hpMax=350，客户端表现成「上阵 0 兵」、
   * 出征 soldiers<=0 必败。这里按统一口径补满，并在线推送 Tb_hero / Tb_army。
   */
  r.post('/api/gm/army/refill', (ctx) => {
    const b = ctx.body || {};
    const userid = Number(b.userid || b.uid || 0);
    const serverId = Number(b.serverId || b.sid || 1);
    if (!userid) return ctx.json({ ok: false, error: 'userid 必填' }, 400);
    const c = world.getCharacter(userid, serverId);
    if (!c) return ctx.json({ ok: false, error: `找不到角色 ${userid}:${serverId}` }, 404);

    const armies = c.armies || [];
    const heroes = [];
    const before = [];
    for (const a of armies) {
      for (const k of ['front', 'middle', 'base']) {
        const h = (c.heroes || []).find((x) => Number(x.id) === Number(a[k]));
        if (!h) continue;
        before.push({ id: h.id, hp: Number(h.hp) || 0, hpMax: Number(h.hpMax) || 0 });
        heroes.push(h);
      }
      world.refillArmyFull(c, a);
    }
    world.saveChars(c);

    let pushed = 0;
    try {
      const tcp = require('./tcp');
      const schema = require('./schema99991');
      const frames = [];
      for (const a of armies) {
        const ar = schema.armyRow(c, a);
        if (ar) frames.push([90005, [schema.updateRow('Tb_army', ar)], 40]);
      }
      const t = schema.tableIndex(c);
      const map = new Map((t['Tb_hero'] || []).map((row) => [Number(row[0]), row]));
      const batch = [];
      for (const h of heroes) {
        const row = map.get(Number(h.id));
        if (row) batch.push(schema.updateRow('Tb_hero', row));
      }
      if (batch.length) frames.push([90005, batch, 60]);
      pushed = tcp.pushFramesTo(userid, serverId, frames);
    } catch (e) {
      logger.system(`GM 补兵推送失败：${e.message}`, { level: 'error' });
    }
    const after = heroes.map((h) => ({ id: h.id, hp: h.hp, hpMax: h.hpMax }));
    ctx.note(`GM 补满 ${userid}:${serverId} 部队兵力（${heroes.length} 名武将，在线推送 ${pushed} 帧）`);
    ctx.json({ ok: true, userid, serverId, before, after, pushed });
  });

  /* ---------------- GM：发邮件（带资源 / 虎符 / 玉符 / 道具） ----------------
   * POST /api/gm/mail
   *   { userid, serverId, title, body, wood, stone, iron, food,
   *     raiseCap, hufu, yufu, reserve, items:[[itemId,num]] }
   * 四项资源用资源域 id（1木 2石 3铁 4粮）：reward 附件，领取走 addRes 入 Tb_user_res。
   * raiseCap 默认 true：发信时把 *Max 提到 当前值+发放量，避免领取时被上限截断。
   * 虎符 / 玉符都用资源域 id（98 / 99）：204 的 [2] 附件串是 98,数量;99,数量;，
   * 正文的 <grant_mail_attachments> 由 mail.send() 自动映射成
   * item,2000000098 / item,2000000099（原服同款，客户端靠它判断可领取）。
   * 领取走 applyRewards 发到 Tb_user.hufu_cur / yuan_bao_cur。
   */
  r.get('/api/gm/heroes', (ctx) => {
    const catalog = require('./mail-heroes');
    ctx.json({ok:true, heroes:catalog.search(ctx.query.q, world.isRealHero), max:catalog.MAX_HEROES});
  });

  r.post('/api/gm/mail', (ctx) => {
    const b = ctx.body || {};
    const userid = Number(b.userid || b.uid || 0);
    const serverId = Number(b.serverId || b.sid || 1);
    if (!userid) return ctx.json({ ok: false, error: 'userid 必填' }, 400);
    if (!world.getCharacter(userid, serverId)) {
      return ctx.json({ ok: false, error: `找不到角色 ${userid}:${serverId}` }, 404);
    }

    const heroCatalog = require('./mail-heroes');
    const heroCheck = heroCatalog.validate(b.heroes, world.isRealHero);
    if (!heroCheck.ok) return ctx.json({ok:false, error:heroCheck.error}, 400);
    const heroRewards = heroCheck.heroes;
    const reserve = Number(b.reserve == null || b.reserve === '' ? 0 : b.reserve);
    if (!Number.isSafeInteger(reserve) || reserve < 0 || reserve > 100000000) {
      return ctx.json({ ok: false, error: '预备兵数量需为 0~100000000 的整数' }, 400);
    }
    // 四项资源走资源域附件（tb_cfg_res：1木 2石 3铁 4粮），领取时 applyRewards→addRes 入 Tb_user_res。
    const RES_ID = { wood: 1, stone: 2, iron: 3, food: 4 };
    const RES_NAME = { wood: '木材', stone: '石料', iron: '铁矿', food: '粮草' };
    const resAmount = {};
    for (const k of ['wood', 'stone', 'iron', 'food']) {
      const raw = b[k];
      const n = Number(raw == null || raw === '' ? 0 : raw);
      if (!Number.isSafeInteger(n) || n < 0 || n > 1e12) {
        return ctx.json({ ok: false, error: `${k} 数量需为 0~1000000000000 的整数` }, 400);
      }
      if (n > 0) resAmount[k] = n;
    }
    // ★ 资源到账走 addRes 会按 *Max 截断（默认 98.5 万），发百万资源不提上限会被砍掉。
    //   raiseCap（默认 true）：发信时即把对应上限提到 当前值+发放量，保证玩家领取时全额到账。
    const capRaised = {};
    if (b.raiseCap !== false && Object.keys(resAmount).length) {
      const rc = world.getCharacter(userid, serverId);
      if (rc) {
        const rr = world.ensureRes(rc);
        for (const [k, n] of Object.entries(resAmount)) {
          const maxKey = k + 'Max';
          const target = (Number(rr[k]) || 0) + n;
          if (target > (Number(rr[maxKey]) || 0)) rr[maxKey] = target;
          capRaised[maxKey] = rr[maxKey];
        }
        world.saveChars(rc);
      }
    }
    const hufu = Math.trunc(Number(b.hufu) || 0);
    const yufu = Math.trunc(Number(b.yufu) || 0);
    // 道具有白名单闸门：客户端 cfg 里没有的 item_id 写进背包，会让客户端
    // 卡在关闭 loading（treasury_data_manager.getGoodsDataMap 抛 NoneType）。
    // 默认拒绝，确需强发时带 {"force": true}。
    const rawItems = Array.isArray(b.items) ? b.items : [];
    const wl = require('./item-whitelist');
    // 资源 id（10木/11石/12铁/18粮/98铜钱）走 Tb_user_res，不进背包，不需要白名单
    const resIds = new Set([10, ...Object.keys(gameConfig.mailItemMap()).map(Number)]);
    const bad = wl.unknown(rawItems).filter((id) => !resIds.has(id));
    if (bad.length && !b.force) {
      return ctx.json({
        ok: false,
        error: `这些道具客户端 cfg 里没有，发放会让客户端卡在加载界面：${bad.join(', ')}。确需强发请带 force:true`,
        unknownItems: bad,
        knownItems: wl.ids(),
      }, 400);
    }

    const reward = [];
    // 虎符/玉符用**资源域 id**（tb_cfg_res：98=虎符、99=玉符），不是道具域 2000000098。
    // 原服铁证：204 [id, '…30000虎符奖励', '98,30000;'] —— 附件串是 98 不是 2000000098。
    // 道具域 id 放进 reward 会让客户端按 res 域解析失败，整封邮件显示成"已领取"。
    if (reserve > 0) reward.push([10, reserve]);
    for (const k of ['wood', 'stone', 'iron', 'food']) {
      if (resAmount[k] > 0) reward.push([RES_ID[k], resAmount[k]]);
    }
    if (hufu > 0) reward.push([98, hufu]);
    if (yufu > 0) reward.push([99, yufu]);
    for (const it of rawItems) {
      const iid = Number(it && it[0]);
      const n = Math.trunc(Number(it && it[1]) || 0);
      if (iid > 0 && n > 0) reward.push([iid, n]);
    }

    const title = String(b.title || 'GM 补偿');
    let body = String(b.body || '');
    if (heroRewards.length && body) {
      body = body.replace(/<grant_mail_attachments>[\s\S]*?<\/grant_mail_attachments>/g, '').trim();
      body += '\n武将：' + heroRewards.map(([id, count]) => heroCatalog.name(id) + ' × ' + count).join('，');
    }
    if (!body) {
      const parts = [];
      if (reserve > 0) parts.push(`${reserve} 预备兵`);
      for (const k of ['wood', 'stone', 'iron', 'food']) {
        if (resAmount[k] > 0) parts.push(`${resAmount[k]} ${RES_NAME[k]}`);
      }
      if (hufu > 0) parts.push(`${hufu} 虎符`);
      if (yufu > 0) parts.push(`${yufu} 玉符`);
      for (const [id, count] of heroRewards) parts.push(`${heroCatalog.name(id)} × ${count}`);
      body = parts.length ? `主公，为您补发 ${parts.join(' + ')}，点「领取」到账。` : '主公，请查收。';
    }

    const m = require('./mail').send(userid, serverId, {
      title,
      from: b.from ? String(b.from) : '系统',
      body,
      reward,
      heroRewards,
      // 注：不再单独传 attachText / grant —— 玉符现在也是资源域附件（99），
      // 与虎符（98）一起由 204 的 [2] 渲染；道具域（>=1000）由 mail.send 自动拼进
      // <grant_mail_attachments>item,id,count;</grant_mail_attachments>。
      // 以前玉符走 grant 静默到账，是因为没找到它的附件形态；现在找到了（tb_cfg_res 99）。
    });

    let pushed = 0;
    try {
      // 邮件的「可领取」状态在 Tb_mail_receive.award 上（99991 下发）。
      // 只发 202/204 不写表 → 本次会话里这封信仍是「已领取」，按钮点不动。
      // 所以在线的要把两张表的行当场 90005 插进去，离线等下次登录由 99991 带上。
      const mr = require('./mail-rows');
      pushed = require('./tcp').pushFramesTo(userid, serverId, [
        [90005, [
          [1, 'Tb_mail_send', mr.sendRow(m)],
          [1, 'Tb_mail_receive', mr.recvRow(m, userid)],
        ], 'GM 发信：写入邮件表'],
        [3758, [[m.id, m.from, m.title, m.time]], 'GM 发信'],
      ]);
    } catch (e) {
      logger.system(`GM 发信推送失败：${e.message}`, { level: 'error' });
    }
    ctx.note(`GM 发信 ${userid}:${serverId} 「${m.title}」 资源=${JSON.stringify(resAmount)} 虎符=${hufu} 玉符=${yufu} 预备兵=${reserve} 附件=${reward.length} 行`);
    ctx.json({ ok: true, mailId: m.id, title: m.title, resAmount, capRaised, hufu, yufu, reserve, reward, heroRewards, pushed });
  });

  /* ---------------- GM：删邮件（清理测试邮件） ----------------
   * POST /api/gm/mail/remove { userid, serverId, mailId }
   * ⚠️ 必须走 HTTP：mail.json 在服务进程内有内存缓存，直接改文件会被覆盖回去。
   */
  r.post('/api/gm/mail/remove', (ctx) => {
    const b = ctx.body || {};
    const userid = Number(b.userid || b.uid || 0);
    const serverId = Number(b.serverId || b.sid || 1);
    const mailId = Number(b.mailId || b.id || 0);
    if (!userid || !mailId) return ctx.json({ ok: false, error: 'userid 与 mailId 必填' }, 400);
    const ok = require('./mail').remove(userid, serverId, mailId);
    ctx.note(`GM 删信 ${userid}:${serverId} mailId=${mailId} ${ok ? '成功' : '未找到'}`);
    ctx.json({ ok, mailId });
  });

  /* ---------------- 代理：面板里一键跑业务流程（避免跨域） ---------------- */
  r.post('/api/proxy', async (ctx) => {
    const b = ctx.body || {};
    const target = b.target === 'mall' ? cfg.mallPort : cfg.httpPort;
    const method = (b.method || 'GET').toUpperCase();
    const p = b.path || '/';
    const bodyText = b.body ? (typeof b.body === 'string' ? b.body : JSON.stringify(b.body)) : '';
    const headers = {
      'User-Agent': 'mock-dashboard/1.0',
      Accept: 'application/json,text/html,*/*',
      Host: `127.0.0.1:${target}`,
    };
    if (bodyText) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(bodyText);
    }

    const result = await new Promise((resolve) => {
      const req = require('http').request(
        { host: cfg.host, port: target, path: p, method, headers, timeout: 8000 },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: Buffer.concat(chunks).toString('utf8'),
            })
          );
        }
      );
      req.on('timeout', () => {
        req.destroy();
        resolve({ status: 0, body: 'timeout' });
      });
      req.on('error', (e) => resolve({ status: 0, body: e.message }));
      if (bodyText) req.write(bodyText);
      req.end();
    });

    ctx.json({ ok: result.status >= 200 && result.status < 400, ...result });
  });

  /* ---------------- 角色存档（按账号+大区） ---------------- */
  // 管理台检索只返回列表所需字段，避免传输完整角色存档。
  r.get('/api/characters/summary', (ctx) => {
    ctx.json({ ok: true, characters: world.listCharacters().map(c => ({
      userid: c.userid, serverId: c.serverId, name: c.name || '',
      cityWid: c.cityWid, unionId: c.unionId || 0
    })) });
  });

  r.get('/api/world', (ctx) => {
    ctx.json({
      ok: true,
      template: world.template(),
      characters: world.listCharacters(),
    });
  });

  r.post('/api/world', (ctx) => {
    const b = ctx.body || {};
    if (b.template) {
      const t = world.template();
      Object.assign(t, b.template);
      world.saveTemplate();
    }
    if (Array.isArray(b.characters)) {
      const keep = new Set();
      for (const c of b.characters) {
        if (!c.userid || !c.serverId) continue;
        keep.add(`${c.userid}:${c.serverId}`);
        world.upsertCharacter(c);
      }
      // 删除页面上被移除的角色
      for (const c of world.listCharacters()) {
        if (!keep.has(`${c.userid}:${c.serverId}`)) world.deleteCharacter(c.userid, c.serverId);
      }
      schema99991.reset();
    }
    logger.system(
      `角色存档已更新：${world.listCharacters().length} 个角色`,
      { level: 'success' }
    );
    ctx.json({ ok: true, template: world.template(), characters: world.listCharacters() });
  });

  r.post('/api/character/delete', (ctx) => {
    const b = ctx.body || {};
    if (!b.userid || !b.serverId) return ctx.json({ ok: false, error: '需要 userid 和 serverId' }, 400);
    world.deleteCharacter(b.userid, b.serverId);
    schema99991.reset();
    ctx.json({ ok: true, characters: world.listCharacters() });
  });

  /* GM 迁城：直接把角色主城挪到目标 wid（游戏内 851 MOVE_MAIN_CITY 协议尚未实现） */
  r.post('/api/character/move-city', (ctx) => {
    const b = ctx.body || {};
    const userid = Number(b.userid), serverId = Number(b.serverId) || 1, wid = Number(b.wid);
    if (!userid || !wid) return ctx.json({ ok: false, error: '需要 userid 和 wid' }, 400);
    const k = `${userid}:${serverId}`;
    const all = world.allChars();
    const char = all[k];
    if (!char) return ctx.json({ ok: false, error: `角色 ${k} 不存在` }, 404);
    if (!world.isValidCityArea(wid)) return ctx.json({ ok: false, error: `目标 ${wid} 不是合法的主城九格（地形/水域/城池/官道等冲突）` }, 400);
    if ((char.marches || []).length) return ctx.json({ ok: false, error: '该角色还有进行中的行军，等结算完再迁城' }, 400);
    const tx = world.widX(wid), ty = world.widY(wid);
    // 与新建账号同一口径：两个玩家主城至少间隔 MIN_CITY_GAP（默认 10）格
    const gap = Number(world.MIN_CITY_GAP) || 10;
    for (const [ok, c] of Object.entries(all)) {
      if (ok === k || Number(c.serverId) !== serverId) continue;
      const cw = Number(c.cityWid) || 0;
      if (cw && Math.max(Math.abs(world.widX(cw) - tx), Math.abs(world.widY(cw) - ty)) < gap) {
        return ctx.json({ ok: false, error: `目标位置与角色 ${ok}「${c.name || ''}」的主城 ${cw} 间距不足 ${gap} 格` }, 400);
      }
    }
    const lmap = world.lands(serverId);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const w = (tx + dx) * 10000 + (ty + dy);
      const l = lmap[String(w)];
      if (l && Number(l.owner) > 0) {
        return ctx.json({ ok: false, error: `目标九格里的地块 ${w} 已被玩家 ${l.owner} 占领，请换个位置` }, 400);
      }
    }
    const oldWid = Number(char.cityWid) || 0;
    // 部队 id = 城 wid*10 + 序号：迁城必须跟着重编号，否则 armyCityWid 对不上。
    const armyIds = new Map();
    for (const a of char.armies || []) {
      const oldId = Number(a.armyId) || 0;
      const newId = oldId ? wid * 10 + (oldId - oldWid * 10) : 0;
      if (oldId) armyIds.set(oldId, newId);
      if (newId) a.armyId = newId;
      if (Number(a.resideWid) === oldWid || !a.resideWid) a.resideWid = wid;
      if (Number(a.lastResideWid) === oldWid) a.lastResideWid = wid;
      if (Number(a.stayWid) === oldWid) a.stayWid = 0;
      if (Number(a.targetWid) === oldWid) a.targetWid = 0;
      // 停在旧州野地（state=5 停留）的部队，新主城在别的州，补给范围外已无法行动，收回新城待命。
      if (Number(a.state) === 5 && Number(a.resideWid) !== wid) {
        a.state = 0; a.resideWid = wid; a.lastResideWid = wid;
        a.targetWid = 0; a.stayWid = 0; a.isStay = 0; a.resideWhenFinish = 0;
        a.beginTime = 0; a.endTime = 0; a.behavior = 0; a.armyEvent = '';
      }
    }
    for (const h of char.heroes || []) if (armyIds.has(Number(h.armyId))) h.armyId = armyIds.get(Number(h.armyId));
    if (char.marchCosmeticBindings) {
      const next = {};
      for (const [aid, v] of Object.entries(char.marchCosmeticBindings)) next[armyIds.get(Number(aid)) || aid] = v;
      char.marchCosmeticBindings = next;
    }
    for (const bd of char.builds || []) if (!bd.cityWid || Number(bd.cityWid) === oldWid) bd.cityWid = wid;
    char.cityWid = wid;
    char.bornWid = wid;
    char.districts = {}; // 旧城区的耐久/归属作废，新主城 8 个城区按默认满耐久
    const reg = world.regionAt(tx, ty);
    if (reg && reg.id) char.regionId = Number(reg.id);
    world.saveChars(char);
    schema99991.reset();
    logger.system(`迁城：${k}「${char.name || ''}」主城 ${oldWid} → ${wid}（坐标 ${tx},${ty}）`, { level: 'success' });
    ctx.json({ ok: true, key: k, name: char.name || '', oldWid, wid, coord: [tx, ty] });
  });

  /* GM：让太师军团进攻指定玩家的主城（选出能打到目标、最近的活跃营地，把空闲队伍派去攻打主城中心） */
  r.post('/api/taishi/attack-player', (ctx) => {
    const b = ctx.body || {};
    const userid = Number(b.userid), sid = Number(b.serverId) || 3;
    const want = Math.max(1, Math.min(5, Number(b.squads) || 5));
    if (!userid) return ctx.json({ ok: false, error: '需要 userid' }, 400);
    const camp = require('./taishi-camp'), cs = require('./city-siege'), offense = require('./taishi-offense');
    if (!camp.enabled(sid)) return ctx.json({ ok: false, error: `${sid} 区未启用太师` }, 400);
    const char = world.allChars()[`${userid}:${sid}`];
    if (!char) return ctx.json({ ok: false, error: `角色 ${userid}:${sid} 不存在` }, 404);
    const target = Number(char.cityWid) || 0;
    const site = target && cs.at(target, sid);
    if (!site || !site.main) return ctx.json({ ok: false, error: '目标玩家没有主城' }, 400);
    if (char.fallen) return ctx.json({ ok: false, error: '目标玩家已沦陷' }, 400);
    const hold = cs.holdoutStatus(char);
    if (hold && hold.state === 'holding') return ctx.json({ ok: false, error: '目标玩家主城处于坚守中' }, 400);
    const view = cs.view(site, target);
    const now = Math.floor(Date.now() / 1000);
    if (Number(view.protectEnd) > now) return ctx.json({ ok: false, error: '目标主城处于保护期' }, 400);
    const tx = world.widX(target), ty = world.widY(target);
    const users = require('../data/taishi_s1.json').users;
    const rangeOf = (c) => Number((users.find((u) => u.id === c.aiId) || {}).range) || 0;
    const pick = camp.all(sid).filter((c) => camp.active(sid, c))
      .map((c) => ({ c, d: Math.max(Math.abs(world.widX(c.wid) - tx), Math.abs(world.widY(c.wid) - ty)), r: rangeOf(c) }))
      .filter((x) => x.d <= x.r)
      .sort((a, b2) => a.d - b2.d || a.c.wid - b2.c.wid)[0];
    if (!pick) return ctx.json({ ok: false, error: '目标主城不在任何太师营地的行军范围内' }, 400);
    const home = pick.c, special = home.wid === camp.CAMP.wid;
    const single = require('./taishi-runtime'), multi = require('./taishi-multi-runtime');
    const travel = offense.travel(world.widDistance(home.wid, target));
    const arrive = now + travel, returnAt = arrive + 10, back = returnAt + travel;
    const mission = { wid: target, kind: 'player_city', depart: now, arrive, returnAt, home: back, settled: false };
    const sent = [];
    if (special) {
      const st = single.workerState(sid, now);
      for (let i = 0; i < 5 && sent.length < want; i++) {
        const slot = st.squads[i];
        if (!slot || (slot.mission && Number(slot.mission.home) > now)) continue;
        single.workerApply(sid, i, { ...slot, mission: { ...mission }, nextAt: back + offense.rest(i) });
        sent.push(i);
      }
    } else {
      const st = multi.workerState(sid, now);
      const teams = st.teams[home.wid] || [];
      for (let i = 0; i < 5 && sent.length < want; i++) {
        const slot = teams[i];
        if (!slot || (slot.m && Number(slot.m.home) > now)) continue;
        multi.workerApply(sid, home.wid, i, { ...slot, m: { ...mission }, next: back + offense.rest(i) }, st.cursor || 0, now);
        sent.push(i);
      }
    }
    if (!sent.length) return ctx.json({ ok: false, error: '该营地 5 队都在出征中，稍后再试' }, 400);
    require('./taishi-worker').reinit(sid);
    logger.system(`太师进攻：${home.name}(${home.wid}) 派 ${sent.length} 队攻打 ${char.name || ''} 主城 ${target}（坐标 ${tx},${ty}），行军约 ${travel} 秒`, { level: 'success' });
    ctx.json({ ok: true, serverId: sid, userid, name: char.name || '', targetWid: target, coord: [tx, ty], camp: home.name, campWid: home.wid, squads: sent, travelSeconds: travel, arriveAt: arrive });
  });

  /* ---------------- 同盟管理 ---------------- */
  r.get('/api/unions', (ctx) => {
    ctx.json({ ok: true, ...unionSys.stats() });
  });

  r.post('/api/unions', (ctx) => {
    const b = ctx.body || {};
    const r = unionSys.createUnion({
      name: b.name, leaderUid: b.leaderUid, serverId: b.serverId,
      notice: b.notice, autoJoin: b.autoJoin !== false, maxMember: b.maxMember,
    });
    if (!r.ok) return ctx.json(r, 400);
    logger.system(`同盟：创建「${r.union.name}」(${r.union.id})，盟主 ${r.union.leaderUid}`, { level: 'success' });
    ctx.json({ ok: true, union: r.union });
  });

  r.post('/api/unions/:id/notice', (ctx) => {
    const b = ctx.body || {};
    const u = unionSys.getUnion(ctx.params.id);
    if (!u) return ctx.json({ ok: false, error: '同盟不存在' }, 404);
    const r = unionSys.setNotice(b.actorUid || u.leaderUid, u.serverId, b.notice);
    if (!r.ok) return ctx.json(r, 400);
    logger.system(`同盟：${u.name}(${u.id}) 公告更新`, { level: 'success' });
    ctx.json({ ok: true, notice: r.notice });
  });

  r.post('/api/unions/:id/join', (ctx) => {
    const b = ctx.body || {};
    const r = unionSys.joinDirect(ctx.params.id, b.userid);
    if (!r.ok) return ctx.json(r, 400);
    logger.system(`同盟：玩家 ${b.userid} 加入同盟 ${ctx.params.id}`, { level: 'success' });
    ctx.json(r);
  });

  r.post('/api/unions/:id/kick', (ctx) => {
    const b = ctx.body || {};
    const u = unionSys.getUnion(ctx.params.id);
    if (!u) return ctx.json({ ok: false, error: '同盟不存在' }, 404);
    // 后台直接移出：用盟主身份执行
    const r = unionSys.kick(b.actorUid || u.leaderUid, u.serverId, b.userid);
    if (!r.ok) return ctx.json(r, 400);
    logger.system(`同盟：玩家 ${b.userid} 被移出同盟 ${ctx.params.id}`, { level: 'success' });
    ctx.json(r);
  });

  r.post('/api/unions/:id/leader', (ctx) => {
    const b = ctx.body || {};
    const r = unionSys.setLeader(ctx.params.id, b.userid);
    if (!r.ok) return ctx.json(r, 400);
    logger.system(`同盟：${ctx.params.id} 盟主改为 ${b.userid}`, { level: 'success' });
    ctx.json(r);
  });

  r.post('/api/unions/:id/auto-join', (ctx) => {
    const b = ctx.body || {};
    const r = unionSys.setAutoJoin(ctx.params.id, b.autoJoin !== false);
    if (!r.ok) return ctx.json(r, 400);
    ctx.json(r);
  });

  r.post('/api/unions/:id/approve', (ctx) => {
    const b = ctx.body || {};
    const r = unionSys.approveApplication(ctx.params.id, b.userid);
    if (!r.ok) return ctx.json(r, 400);
    logger.system(`同盟：通过 ${b.userid} 加入同盟 ${ctx.params.id} 的申请`, { level: 'success' });
    ctx.json(r);
  });

  r.post('/api/unions/:id/reject', (ctx) => {
    const b = ctx.body || {};
    const r = unionSys.rejectApplication(ctx.params.id, b.userid);
    if (!r.ok) return ctx.json(r, 400);
    ctx.json(r);
  });

  r.post('/api/unions/:id/dissolve', (ctx) => {
    const r = unionSys.dissolveUnion(ctx.params.id);
    if (!r.ok) return ctx.json(r, 400);
    logger.system(`同盟：解散「${r.name}」(${r.unionId})，${r.members.length} 人恢复在野`, { level: 'warn' });
    ctx.json(r);
  });

  /* ---------------- 区服管理 ---------------- */
  r.get('/api/servers', (ctx) => {
    ctx.json({
      ok: true,
      servers: servers.list(),
      stats: servers.stats(),
      statusMeta: servers.statusMeta(),
      tcpPreview: servers.toTcpList(),
    });
  });

  r.post('/api/servers', (ctx) => {
    const res = servers.create(ctx.body || {});
    if (!res.ok) return ctx.json({ ok: false, error: res.error }, 400);
    logger.system(`新建区服 ${res.server.id}「${res.server.name}」，已写入 data/servers.json`, { level: 'success' });
    ctx.json({ ok: true, server: res.server, stats: servers.stats() });
  });

  r.post('/api/servers/:id', (ctx) => {
    const res = servers.update(ctx.params.id, ctx.body || {});
    if (!res.ok) return ctx.json({ ok: false, error: res.error }, res.error === '区服不存在' ? 404 : 400);
    logger.system(`修改区服 ${res.server.id}「${res.server.name}」→ ${res.server.status}`);
    ctx.json({ ok: true, server: res.server, stats: servers.stats() });
  });

  r.add('DELETE', '/api/servers/:id', (ctx) => {
    const res = servers.remove(ctx.params.id);
    if (!res.ok) return ctx.json({ ok: false, error: res.error }, 404);
    logger.system(`删除区服 ${res.server.id}「${res.server.name}」`, { level: 'warn' });
    ctx.json({ ok: true, removed: res.server, stats: servers.stats() });
  });

  return r;
}

module.exports = { buildAdminRouter };
