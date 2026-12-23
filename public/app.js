'use strict';
/* 服务端控制台 · 实时日志面板 */

const MAX_ROWS = 400;
const MAX_BUF = 1500;

const state = {
  entries: [],
  filter: 'all',
  query: '',
  paused: false,
  autoScroll: true,
  selectedId: null,
  stats: { http: 0, tcp: 0, tcpIn: 0, tcpOut: 0, errors: 0, startedAt: Date.now() },
};

const $ = (id) => document.getElementById(id);
const listEl = $('list');
const detailEl = $('detail');
const emptyEl = $('empty');

/* ---------------- 工具 ---------------- */
const pad = (n, w = 2) => String(n).padStart(w, '0');

function fmtTime(ts) {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
}

function toast(msg, bad) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.className = 'toast'), 2200);
}

function fmtUptime(ms) {
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm' + pad(s % 60);
  return Math.floor(s / 3600) + 'h' + pad(Math.floor((s % 3600) / 60));
}

/* ---------------- 过滤 ---------------- */
function matches(e) {
  if (state.filter === 'http' && e.channel !== 'http') return false;
  if (state.filter === 'system' && e.channel !== 'system') return false;
  if (state.filter === 'in' && !(e.channel === 'tcp' && e.direction === 'in')) return false;
  if (state.filter === 'out' && !(e.channel === 'tcp' && e.direction === 'out')) return false;
  if (state.filter === 'error' && !(e.level === 'error' || (e.status && e.status >= 400))) return false;

  const q = state.query.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    e.path,
    e.method,
    e.cmd,
    e.cmdName,
    e.payload,
    e.message,
    e.note,
    e.status,
    e.label,
    e.remote,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

/* ---------------- 渲染一行 ---------------- */
function rowHtml(e) {
  const isHttp = e.channel === 'http';
  const isTcp = e.channel === 'tcp';
  const bad = e.level === 'error' || (e.status && e.status >= 400);

  let tagClass = 'sys';
  let tagText = 'SYS';
  if (isHttp) {
    tagClass = e.method === 'POST' ? 'http-post' : 'http-get';
    tagText = e.method || 'GET';
  } else if (isTcp) {
    tagClass = e.direction === 'in' ? 'in' : 'out';
    tagText = e.direction === 'in' ? '↑ IN' : '↓ OUT';
  }
  if (bad) tagClass = 'err';

  let title = '';
  let sub = '';
  let prev = '';
  let meta = '';

  if (isHttp) {
    title = e.path || '';
    sub = e.label || '';
    if (e.requestBody && typeof e.requestBody === 'object') {
      prev = Object.entries(e.requestBody)
        .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`)
        .join('  ');
    } else if (e.responseBody && typeof e.responseBody === 'object') {
      prev = JSON.stringify(e.responseBody);
    } else if (typeof e.responseBody === 'string') {
      prev = e.responseBody.replace(/\s+/g, ' ');
    }
    const st = e.status || 0;
    const stCls = st >= 400 ? 'bad' : st >= 300 ? 'rd' : 'ok';
    meta = `<span class="st ${stCls}">${st}</span> ${e.ms != null ? e.ms + 'ms' : ''}`;
  } else if (isTcp) {
    title = `${e.cmdName || ''} <span style="color:#93a0b0">(${e.cmd})</span>`;
    sub = `#${e.connId || 0} · :${e.port || ''}`;
    prev = e.payload || '';
    meta = `${e.bytes || 0}B`;
  } else {
    title = e.message || '';
    sub = '';
    meta = '';
  }

  return `
    <div class="t">${fmtTime(e.ts)}</div>
    <div class="tag ${tagClass}">${esc(tagText)}</div>
    <div class="body">
      <div class="line1"><span class="title">${isTcp ? title : esc(title)}</span><span class="sub">${esc(sub)}</span></div>
      ${prev ? `<div class="prev">${esc(prev).slice(0, 300)}</div>` : ''}
    </div>
    <div class="meta">${meta}</div>`;
}

function addRow(e) {
  const div = document.createElement('div');
  div.className = 'row' + (e.level === 'error' || (e.status && e.status >= 400) ? ' err' : '');
  div.dataset.id = e.id;
  div.innerHTML = rowHtml(e);
  div.addEventListener('click', () => selectEntry(e.id));
  if (state.selectedId === e.id) div.classList.add('sel');

  emptyEl && emptyEl.remove();
  listEl.appendChild(div);

  while (listEl.children.length > MAX_ROWS) listEl.removeChild(listEl.firstChild);

  if (state.autoScroll && !state.paused) listEl.scrollTop = listEl.scrollHeight;
}

function renderAll() {
  listEl.innerHTML = '';
  const shown = state.entries.filter(matches).slice(-MAX_ROWS);
  if (!shown.length) {
    listEl.innerHTML = `<div class="empty"><div class="empty-icon">⌁</div><h3>没有匹配的日志</h3><p>换个筛选条件或清空搜索词</p></div>`;
  } else {
    for (const e of shown) {
      const div = document.createElement('div');
      div.className = 'row' + (e.level === 'error' || (e.status && e.status >= 400) ? ' err' : '');
      div.dataset.id = e.id;
      div.innerHTML = rowHtml(e);
      div.addEventListener('click', () => selectEntry(e.id));
      if (state.selectedId === e.id) div.classList.add('sel');
      listEl.appendChild(div);
    }
  }
  $('count').textContent = `${shown.length} 条 / 共 ${state.entries.length}`;
  if (state.autoScroll) listEl.scrollTop = listEl.scrollHeight;
}

/* ---------------- 详情 ---------------- */
function kv(k, v) {
  if (v == null || v === '') return '';
  return `<div class="kv-row"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`;
}

function pretty(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v, null, 2);
  } catch (_) {
    return String(v);
  }
}

function selectEntry(id) {
  const e = state.entries.find((x) => x.id === id);
  if (!e) return;
  state.selectedId = id;
  for (const el of listEl.querySelectorAll('.row')) {
    el.classList.toggle('sel', Number(el.dataset.id) === id);
  }

  let head = '';
  let secs = '';

  if (e.channel === 'http') {
    const st = e.status || 0;
    const stCls = st >= 400 ? 'bad' : st >= 300 ? 'rd' : 'ok';
    head = `
      <div class="d-top"><span class="st ${stCls}">${st}</span>
        <h2>${esc(e.method)} ${esc(e.path)}</h2>
        <button class="d-close" onclick="closeDetail()">×</button></div>
      <div class="d-sub">${esc(e.label || '')} · ${e.ms}ms · ${esc(e.ip || '')}</div>`;

    secs += `<div class="d-sec"><h4>概要</h4>
      ${kv('路由', e.route)}
      ${kv('端口', e.port)}
      ${kv('耗时', e.ms + ' ms')}
      ${kv('来源', e.ip)}
      ${e.note ? `<div class="note-line">${esc(e.note)}</div>` : ''}
    </div>`;

    if (e.headers && Object.keys(e.headers).length) {
      secs += `<div class="d-sec"><h4>请求头 <span class="cnt">${Object.keys(e.headers).length}</span></h4>`;
      for (const [k, v] of Object.entries(e.headers)) secs += kv(k, v);
      secs += '</div>';
    }

    if (e.query) {
      secs += `<div class="d-sec"><h4>Query</h4><pre class="code">${esc(pretty(e.query))}</pre></div>`;
    }

    if (e.requestBody) {
      secs += `<div class="d-sec"><h4>请求体</h4><pre class="code">${esc(pretty(e.requestBody))}</pre></div>`;
    }

    secs += `<div class="d-sec"><h4>响应体 <span class="cnt">${esc(e.responseType || '')}</span></h4>
      <pre class="code">${esc(pretty(e.responseBody))}</pre></div>`;
  } else if (e.channel === 'tcp') {
    const isIn = e.direction === 'in';
    head = `
      <div class="d-top"><span class="tag ${isIn ? 'in' : 'out'}">${isIn ? '↑ IN' : '↓ OUT'}</span>
        <h2>${esc(e.cmdName)} <span style="color:#93a0b0">(${e.cmd})</span></h2>
        <button class="d-close" onclick="closeDetail()">×</button></div>
      <div class="d-sub">连接 #${e.connId || 0} · 端口 ${e.port} · ${e.bytes}B · seq ${e.seq}</div>`;

    secs += `<div class="d-sec"><h4>帧信息</h4>
      ${kv('方向', isIn ? '客户端 → 服务器（48 字节头）' : '服务器 → 客户端（8 字节头）')}
      ${kv('消息号', e.cmd)}
      ${kv('seq', e.seq)}
      ${kv('server_id', e.serverId)}
      ${kv('帧长', e.bytes + ' B')}
      ${kv('来源', e.remote)}
      ${e.note ? `<div class="note-line">${esc(e.note)}</div>` : ''}
    </div>`;

    if (e.auth) {
      secs += `<div class="d-sec"><h4>身份证明 auth (36B)</h4>
        ${kv('模式', e.auth.mode)}
        ${kv('magic', e.auth.magic)}
        ${kv('ticket', e.auth.ticket)}
        <div class="note-line ${/匹配/.test(e.auth.verdict) ? 'ok' : ''}">${esc(e.auth.verdict)}</div>
      </div>`;
    }

    secs += `<div class="d-sec"><h4>解码后明文</h4><pre class="code">${esc(e.payload || '(空)')}</pre></div>`;

    if (e.parsed !== undefined) {
      secs += `<div class="d-sec"><h4>结构化解码</h4><pre class="code">${esc(pretty(e.parsed))}</pre></div>`;
    }

    if (e.hex) {
      secs += `<div class="d-sec"><h4>原始字节</h4><pre class="code hex">${esc(e.hex)}</pre></div>`;
    }
  } else {
    head = `
      <div class="d-top"><span class="tag sys">SYS</span><h2>系统事件</h2>
        <button class="d-close" onclick="closeDetail()">×</button></div>
      <div class="d-sub">${fmtTime(e.ts)}</div>`;
    secs += `<div class="d-sec"><h4>内容</h4><pre class="code">${esc(e.message || '')}</pre></div>`;
  }

  detailEl.innerHTML = `<div class="d-head">${head}</div>${secs}`;
  detailEl.classList.add('open');
}

window.closeDetail = function () {
  detailEl.classList.remove('open');
  state.selectedId = null;
  for (const el of listEl.querySelectorAll('.row.sel')) el.classList.remove('sel');
};

/* ---------------- SSE ---------------- */
function updateStats() {
  const s = state.stats;
  $('m-http').textContent = s.http;
  $('m-tcp').textContent = s.tcp;
  $('m-err').textContent = s.errors;
  $('m-err').className = s.errors ? 'bad' : '';
  $('m-up').textContent = fmtUptime(Date.now() - s.startedAt);
}

function connect() {
  const es = new EventSource('/api/logs/stream');
  const live = $('live');

  es.onopen = () => {
    live.className = 'live';
    live.innerHTML = '<i></i><span>实时</span>';
  };

  es.onmessage = (ev) => {
    let e;
    try {
      e = JSON.parse(ev.data);
    } catch (_) {
      return;
    }
    // 去重（SSE 重连会补发最近日志）
    if (state.entries.some((x) => x.id === e.id)) return;

    state.entries.push(e);
    if (state.entries.length > MAX_BUF) state.entries.shift();

    if (e.channel === 'http') state.stats.http++;
    else if (e.channel === 'tcp') {
      state.stats.tcp++;
      if (e.direction === 'in') state.stats.tcpIn++;
      else state.stats.tcpOut++;
    }
    if (e.level === 'error') state.stats.errors++;
    updateStats();

    if (!state.paused && matches(e)) addRow(e);
    $('count').textContent = `${listEl.querySelectorAll('.row').length} 条 / 共 ${state.entries.length}`;
  };

  es.onerror = () => {
    live.className = 'live off';
    live.innerHTML = '<i></i><span>断开重连</span>';
    es.close();
    setTimeout(connect, 2000);
  };
}

/* ---------------- 交互 ---------------- */
$('tabs').addEventListener('click', (ev) => {
  const btn = ev.target.closest('.tab');
  if (!btn) return;
  for (const t of $('tabs').children) t.classList.remove('active');
  btn.classList.add('active');
  state.filter = btn.dataset.f;
  renderAll();
});

let qTimer;
$('q').addEventListener('input', (ev) => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => {
    state.query = ev.target.value;
    renderAll();
  }, 180);
});

$('auto').addEventListener('change', (ev) => {
  state.autoScroll = ev.target.checked;
  if (state.autoScroll) listEl.scrollTop = listEl.scrollHeight;
});

$('pause').addEventListener('click', (ev) => {
  state.paused = !state.paused;
  ev.target.textContent = state.paused ? '继续' : '暂停';
  ev.target.classList.toggle('on', state.paused);
  if (!state.paused) renderAll();
});

$('clear').addEventListener('click', async () => {
  await fetch('/api/logs/clear', { method: 'POST' });
  state.entries = [];
  state.selectedId = null;
  state.stats = { http: 0, tcp: 0, tcpIn: 0, tcpOut: 0, errors: 0, startedAt: state.stats.startedAt };
  updateStats();
  renderAll();
  closeDetail();
});

/* ---------------- TCP 测试台 ---------------- */
$('console-head').addEventListener('click', (ev) => {
  if (ev.target.id === 'console-toggle' || ev.target.closest('#console-toggle')) return;
  toggleConsole();
});
$('console-toggle').addEventListener('click', toggleConsole);
function toggleConsole() {
  const c = $('console');
  c.classList.toggle('collapsed');
  $('console-toggle').textContent = c.classList.contains('collapsed') ? '展开' : '收起';
}

$('quick').addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  $('t-cmd').value = b.dataset.cmd;
  $('t-payload').value = b.dataset.p;
  if (b.dataset.port) $('t-port').value = b.dataset.port;
  sendFrame();
});

$('t-send').addEventListener('click', sendFrame);

async function sendFrame() {
  const out = $('t-out');
  const body = {
    port: Number($('t-port').value),
    cmd: Number($('t-cmd').value),
    serverId: Number($('t-sid').value || 0),
    payload: $('t-payload').value,
    wait: Number($('t-wait').value || 800),
    auth: window.__lastToken || '',
  };
  out.textContent = '发送中…';
  try {
    const r = await fetch('/api/tcp/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await r.json();
    if (!j.ok) {
      out.textContent = '失败：' + (j.error || '未知错误');
      return;
    }
    const lines = [
      `→ ${j.sent.port}  cmd=${j.sent.cmd} (${j.sent.cmdName})  server_id=${j.sent.serverId}`,
      `  载荷 ${j.sent.payload}`,
      `← 收到 ${j.frames.length} 帧`,
    ];
    for (const f of j.frames) {
      lines.push(`  [${f.cmd}] ${f.cmdName} seq=${f.seq} ${f.bytes}B`);
      lines.push('    ' + f.payload.replace(/\n/g, ' ').slice(0, 500));
    }
    out.textContent = lines.join('\n');
  } catch (e) {
    out.textContent = '请求失败：' + e.message;
  }
}

/* ---------------- 一键跑完整流程 ---------------- */
const flowBtn = $('flow');
flowBtn.addEventListener('click', runFlow);

async function proxy(path, method = 'GET', body = null, target = 'game') {
  const r = await fetch('/api/proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, method, body, target }),
  });
  return r.json();
}

function brief(text, n = 130) {
  const t = String(text || '').replace(/\s+/g, ' ');
  return t.length > n ? t.slice(0, n) + '…' : t;
}

async function runFlow() {
  const out = $('t-out');
  $('console').classList.remove('collapsed');
  $('console-toggle').textContent = '收起';
  flowBtn.disabled = true;
  flowBtn.textContent = '执行中…';
  const lines = [];
  const log = (s) => {
    lines.push(s);
    out.textContent = lines.join('\n');
    out.scrollTop = out.scrollHeight;
  };

  try {
    const deviceId = '374b1942412522c88a43349e2a578363';
    let r;

    r = await proxy('/gas3/g10/sdk/server_time');
    log(`① 对时            ${r.status}  ${brief(r.body, 90)}`);

    r = await proxy('/gas3/g10/sdk/get_sdk_aas_config?gameid=g10&login_channel=netease&app_channel=netease&platform=ad&sdk_version=5.15.0');
    log(`② 防沉迷规则      ${r.status}  ${brief(r.body, 90)}`);

    r = await proxy('/ntunisdk/mpay/games/aecfitydamaaaadw-g-g10/config?device_id=' + deviceId + '&sc=1');
    log(`③ SDK 配置        ${r.status}  ${brief(r.body, 80)}`);

    r = await proxy('/ntunisdk/mpay/games/aecfitydamaaaadw-g-g10/login_methods?oversea_user=0');
    log(`④ 登录方式        ${r.status}  ${brief(r.body, 80)}`);

    r = await proxy('/api/auth/login', 'POST', {
      device_id: deviceId,
      username: '19800002318',
      password: '123456',
    });
    const login = JSON.parse(r.body);
    log(`⑥ 提交账号密码    ${r.status}  sessionid=${login.sessionid || '(失败)'}`);

    r = await proxy('/gas3/g10/sdk/uni_sauth', 'POST', {
      gameid: 'g10',
      login_channel: 'mpay_ticket',
      app_channel: '',
      platform: 'ad',
      sdkuid: String(login.sdkuid || ''),
      udid: '0000000000000000',
      sessionid: login.sessionid,
      sdk_version: '5.15.0',
      is_unisdk_guest: 0,
      get_access_token: '1',
      deviceid: deviceId,
    });
    const sauth = JSON.parse(r.body);
    window.__lastToken = sauth.gas_token || '';
    log(`⑦ uni_sauth      ${r.status}  gas_token=${brief(sauth.gas_token, 40)}`);

    r = await proxy('/gas3/g10/sdk/check_enter', 'POST', {
      platform: 'ad',
      udid: '0000000000000000',
      aid: sauth.aid,
      sdkuid: sauth.sdkuid,
      login_channel: 'mpay_ticket',
      hostid: 0,
      roleid: '0',
    });
    log(`⑧ 准入检查        ${r.status}  ${brief(r.body, 90)}`);

    r = await proxy('/pl/patch_list8');
    log(`⑩ 补丁清单        ${r.status}  ${brief(r.body, 90)}`);

    r = await proxy('/pay/recharge?server_id=3209&role_id=12771&good_id=4');
    log(`⑪ 充值入口        ${r.status}  → ${brief(r.headers && r.headers.location, 90)}`);

    // TCP：登录服拿区服列表
    const t1 = await fetch('/api/tcp/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ port: 22001, cmd: 99992, serverId: 0, payload: '[]', wait: 700 }),
    }).then((x) => x.json());
    log(`TCP 99992 区服列表  ${t1.ok ? '收到 ' + t1.frames.length + ' 帧' : '失败'}`);

    // TCP：游戏服打地
    const t2 = await fetch('/api/tcp/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        port: 58209,
        cmd: 6,
        serverId: 3209,
        payload: "[3860475,38704724,0,0,0,'',0,0,[],0,0]",
        wait: 900,
        auth: window.__lastToken,
      }),
    }).then((x) => x.json());
    log(`TCP 6 打地         ${t2.ok ? '收到 ' + t2.frames.length + ' 帧（回执 + 推送）' : '失败'}`);
    for (const f of t2.frames || []) log(`   ← ${f.cmd} ${f.cmdName}  ${brief(f.payload, 100)}`);

    log('\n✔ 全流程完成，右侧日志已按顺序记录每一步');
    toast('全流程跑完，日志已刷新');
  } catch (e) {
    log('✘ 出错：' + e.message);
    toast('流程出错：' + e.message, true);
  } finally {
    flowBtn.disabled = false;
    flowBtn.textContent = '跑一遍登录流程';
  }
}

/* ---------------- 启动 ---------------- */
async function boot() {
  const r = await fetch('/api/stats').then((x) => x.json()).catch(() => null);
  if (r) {
    state.stats = { ...r.stats };
    updateStats();
    const p = r.ports || {};
    const setP = (k, v) => {
      const el = document.querySelector(`.pill[data-k="${k}"] b`);
      if (el && v) el.textContent = v;
    };
    setP('http', p.http);
    setP('mall', p.mall);
    setP('loginTcp', p.loginTcp);
    setP('gameTcp', p.gameTcp);
  }
  connect();
  setInterval(updateStats, 1000);
  setInterval(async () => {
    const s = await fetch('/api/stats').then((x) => x.json()).catch(() => null);
    if (s) {
      state.stats.http = s.stats.http;
      state.stats.tcp = s.stats.tcp;
      state.stats.errors = s.stats.errors;
      state.stats.startedAt = s.stats.startedAt;
    }
  }, 5000);
}

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') closeDetail();
  if (ev.key === '/' && document.activeElement.tagName !== 'INPUT') {
    ev.preventDefault();
    $('q').focus();
  }
});

boot();
