'use strict';
/* 服务端管理台 · 单页工作台 */

/* ============================ 通用 ============================ */
const $ = (id) => document.getElementById(id);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n, w = 2) => String(n).padStart(w, '0');
const fmtTime = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`; };
const fmtSize = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';
function fmtUptime(ms) { const s = Math.max(0, Math.floor(ms / 1000)); if (s < 60) return s + 's'; if (s < 3600) return Math.floor(s / 60) + 'm' + pad(s % 60); return Math.floor(s / 3600) + 'h' + pad(Math.floor((s % 3600) / 60)); }
function pretty(v) { if (v == null) return ''; if (typeof v === 'string') return v; try { return JSON.stringify(v, null, 2); } catch (_) { return String(v); } }

// 面板既支持根路径（http://IP:9000/），也支持反代子路径（https://域名/admin/）
const ADMIN_BASE = (typeof location !== 'undefined' && /^\/admin(\/|$)/.test(location.pathname)) ? '/admin' : '';

async function api(path, opts) {
  const url = path.startsWith('/') ? ADMIN_BASE + path : path;
  try {
    const r = await fetch(url, opts);
    const data = await r.json().catch(() => null);
    if (!r.ok || !data) return { ...data, ok: false, error: data?.error || 'HTTP ' + r.status };
    return data;
  } catch (_) { return { ok: false, error: '连接失败，请检查服务状态' }; }
}
async function postJson(path, body) {
  return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
function toast(msg, bad) {
  const t = $('toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(t._h); t._h = setTimeout(() => (t.className = 'toast'), 2400);
}
let modalResolve = null;
function confirmBox(title, body, okText) {
  $('modal-title').textContent = title;
  $('modal-body').innerHTML = body;
  $('modal-ok').textContent = okText || '确定';
  $('modal-mask').classList.add('show');
  return new Promise((res) => { modalResolve = res; });
}
$('modal-ok').onclick = () => { $('modal-mask').classList.remove('show'); modalResolve && modalResolve(true); };
$('modal-cancel').onclick = () => { $('modal-mask').classList.remove('show'); modalResolve && modalResolve(false); };
$('modal-mask').onclick = (e) => { if (e.target === $('modal-mask')) $('modal-cancel').click(); };

const VIEW_META = {
  overview: ['运行总览', '服务运行状态与快捷入口'],
  agents: ['推广分成', '管理代理、邀请码与充值分成'],
  logs: ['实时日志', 'HTTP / TCP 报文实时流'],
  config: ['配置中心', '所有运营可配置数据统一管理（自动备份 / 可回滚）'],
  battle: ['地图与战斗', '土地权重 / 守军 / 战斗系数'],
  gm: ['GM 发放', '邮件发放虎符玉符预备兵 / 直接改存档'],
  world: ['角色管理', '检索角色、发放奖励与迁移主城'],
  servers: ['区服管理', '区服列表与状态'],
  preparation: ['备战区管理', '管理赛季继承档案、报名批次与分服'],
  merge: ['定时合服', '设置结算、合服与 S2 开服时间'],
  unions: ['同盟管理', '真实同盟数据（创建 / 申请 / 成员 / 官职 / 公告 / 解散）'],
  tcp: ['TCP 测试台', '直接发帧验证协议'],
  clientlogs: ['客户端日志', '手机上传的日志'],
  download: ['客户端下载', 'APK 下载地址'],
};

/* ============================ 导航 ============================ */
let currentView = 'overview';
async function switchView(view, options = {}) {
  if (view === 'settlement') view = 'preparation';
  if (!VIEW_META[view]) return false;
  if (view !== currentView && currentView === 'config' && cfgDirty) {
    if (!await confirmBox('放弃未保存的修改？', '离开配置中心将丢失当前修改。', '放弃并离开')) return false;
    cfgDirty = false; cfgCurrent = null; cfgItems = [];
  }
  currentView = view;
  $$('.nav-item').forEach(n => {
    const active = n.dataset.view === view;
    n.classList.toggle('active', active);
    if (active) n.setAttribute('aria-current','page'); else n.removeAttribute('aria-current');
  });
  $$('.view').forEach(v => v.classList.toggle('active', v.dataset.view === view));
  $('vt').textContent = VIEW_META[view][0];
  $('page-heading').textContent = VIEW_META[view][0];
  $('vs').textContent = VIEW_META[view][1];
  $('page-context').hidden = view === 'overview';
  $('content').scrollTop = 0;
  document.querySelector('.app').classList.remove('nav-open');
  if (options.history !== false && location.hash !== '#' + view) history.pushState({view}, '', '#' + view);
  if (view === 'agents') loadAffiliates();
  if (view === 'config') loadConfigCenter();
  if (view === 'battle') loadBattleForm();
  if (view === 'world') loadWorld();
  if (view === 'servers') loadServers();
  if (view === 'preparation') loadPreparation();
  if (view === 'merge') loadMerge();
  if (view === 'unions') loadUnions();
  if (view === 'clientlogs') loadClientLogs();
  if (view === 'logs') logRenderAll();
  return true;
}
$$('.nav-item').forEach(n => n.addEventListener('click', () => switchView(n.dataset.view)));
$$('[data-go]').forEach(n => n.addEventListener('click', () => switchView(n.dataset.go)));
$('menu-toggle').onclick = () => document.querySelector('.app').classList.toggle('nav-open');
$('nav-scrim').onclick = () => document.querySelector('.app').classList.remove('nav-open');
window.addEventListener('popstate', async () => {
  const wanted = location.hash.slice(1) || 'overview';
  if (!await switchView(wanted, {history:false})) history.pushState({view:currentView}, '', '#' + currentView);
});

/* ============================ 全局状态轮询 ============================ */
let statsState = { http: 0, tcp: 0, errors: 0, startedAt: Date.now() };
function renderStats() {
  const s = statsState;
  $('ov-http').textContent = s.http || 0;
  $('ov-tcp').textContent = s.tcp || 0;
  $('ov-err').textContent = s.errors || 0;
  $('ov-err').className = 'v' + (s.errors ? ' err' : '');
  $('ov-up').textContent = fmtUptime(Date.now() - (s.startedAt || Date.now()));
}
async function refreshStats() {
  const r = await api('/api/stats');
  if (!r || !r.stats) { $('side-health').textContent = '连接异常'; return; }
  statsState = { ...r.stats };
  $('ov-users').textContent = (r.state && r.state.users) || 0;
  $('ov-sessions').textContent = (r.state && r.state.sessions) || 0;
  const ports = r.ports || {};
  for (const k of ['http', 'mall', 'loginTcp', 'gameTcp']) {
    const el = document.querySelector(`.pill[data-k="${k}"]`);
    if (!el) continue;
    const on = !!ports[k];
    el.classList.toggle('on', on);
    el.querySelector('b').textContent = ports[k] || '—';
  }
  $('side-health').textContent = '运行中';
  renderStats();
}

/* ============================ 总览事件流 ============================ */
const ovEvents = [];
function pushEvent(text) {
  ovEvents.push(`[${fmtTime(Date.now())}] ${text}`);
  if (ovEvents.length > 60) ovEvents.shift();
  $('ov-events').textContent = ovEvents.slice().reverse().join('\n');
}
$('ov-clear-log').onclick = async () => { await api('/api/logs/clear', { method: 'POST' }); logState.entries = []; logRenderAll(); pushEvent('日志已清空'); };

/* ============================ 配置中心 ============================ */
let cfgItems = [];
let cfgCurrent = null;
let cfgDirty = false;

async function loadConfigCenter() {
  if (cfgItems.length) return;
  const r = await api('/api/config-center');
  cfgItems = r.items || [];
  $('cfg-count').textContent = `(${cfgItems.length})`;
  const groups = {};
  cfgItems.forEach((it) => { (groups[it.group] = groups[it.group] || []).push(it); });
  let html = '';
  for (const g of Object.keys(groups)) {
    html += `<div class="cfg-group">${esc(g)}</div>`;
    for (const it of groups[g]) {
      html += `<div class="cfg-item" data-key="${it.key}"><span class="dot ${it.danger ? 'warn' : ''}"></span>${esc(it.title)}</div>`;
    }
  }
  $('cfg-menu').innerHTML = html;
  $$('.cfg-item').forEach((n) => n.addEventListener('click', () => openConfig(n.dataset.key)));
  // 默认打开卡包开放
  if (cfgItems.length && !cfgCurrent) openConfig(cfgItems.find(x => x.key === 'card_pack_active')?.key || cfgItems[0].key);
}

async function openConfig(key) {
  if (cfgDirty && cfgCurrent) {
    const ok = await confirmBox('放弃未保存的修改？', '当前配置有未保存的改动，切换后将丢失。', '放弃并切换');
    if (!ok) return;
  }
  $$('.cfg-item').forEach((n) => n.classList.toggle('active', n.dataset.key === key));
  cfgCurrent = key;
  cfgDirty = false;
  const r = await api('/api/config-center/' + encodeURIComponent(key));
  if (!r.ok) { $('cfg-editor').innerHTML = `<div class="card"><div class="card-body"><div class="cfg-msg err">加载失败：${esc(r.error)}</div></div></div>`; return; }
  const meta = r.meta;
  const value = r.value;
  const val = value == null ? null : value;
  if (meta.ui === 'season-settlement') renderSeasonConfig(meta, val);
  else if (meta.ui === 'market') renderMarketEditor(meta, val);
  else if (meta.ui === 'packs') renderPackEditor(meta, val);
  else renderFormEditor(meta, val);
}

async function renderMarketEditor(meta, value) {
  const root = $('cfg-editor');
  root.innerHTML = '<div class="card"><div class="card-body">正在加载市井商品…</div></div>';
  const data = await api('/api/market-catalog');
  if (cfgCurrent !== meta.key) return;
  if (!data.ok) { root.innerHTML = '<div class="card"><div class="card-body">商品加载失败，请重新选择配置项。</div></div>'; return; }
  const catalog = data.catalog;
  let state = JSON.parse(JSON.stringify(data.settings || value));
  const labels = {1:'木材', 2:'石料', 3:'铁矿', 4:'粮草'};
  const defaults = () => ({poolIds:data.defaultPool.slice(), initialIds:data.defaultInitial.slice(),
    coinSlots:3, skillSlots:3, refreshCost:50, overrides:{}});
  root.innerHTML = `<div class="card"><div class="card-body">
    ${cfgHead(meta, '')}
    <p class="cfg-msg">仅列出客户端已有的铜钱和战法经验商品。兑换数值与刷新消耗在服务端生效，客户端可能仍显示原数值。已有库存下次刷新或跨日时更新。</p>
    <div class="row-flex" style="flex-wrap:wrap;margin:14px 0">
      <label>铜钱格数 <input id="mk-coins" type="number" min="0" max="20" style="width:75px"></label>
      <label>战法经验格数 <input id="mk-skills" type="number" min="0" max="20" style="width:75px"></label>
      <label>刷新虎符 <input id="mk-cost" type="number" min="0" max="1000000" style="width:100px"></label>
    </div>
    <div class="row-flex" style="flex-wrap:wrap">
      <input type="search" id="mk-search" placeholder="搜索商品 ID 或名称">
      <select id="mk-type"><option value="">全部类型</option><option value="5">铜钱</option><option value="18">战法经验</option></select>
      <label><input type="checkbox" id="mk-enabled"> 仅看已选</label>
      <span id="mk-count" class="cfg-msg"></span>
    </div>
    <div style="overflow:auto;max-height:55vh;margin-top:12px"><table style="width:100%;text-align:left">
      <thead><tr><th>入池</th><th>初始</th><th>商品</th><th>消耗资源</th><th>消耗数量</th><th>兑换数量</th></tr></thead>
      <tbody id="mk-rows"></tbody></table></div>
    <div class="row-flex" style="margin-top:14px;flex-wrap:wrap">
      <button class="btn primary" id="mk-save">保存并生效</button>
      <button class="btn" id="mk-default">恢复默认</button>
      <button class="btn" id="mk-reload">重新加载</button>
      <button class="btn" id="mk-bk">备份 / 回滚</button>
      <span class="cfg-msg" id="mk-msg"></span>
    </div></div></div>`;
  const changeSet = (key, id, on) => {
    const set = new Set(state[key]);
    if (on) set.add(id); else set.delete(id);
    state[key] = [...set];
  };
  const count = () => { $('mk-count').textContent = `商品池 ${state.poolIds.length} 项，初始 ${state.initialIds.length} 项`; };
  const syncInputs = () => {
    $('mk-coins').value = state.coinSlots; $('mk-skills').value = state.skillSlots; $('mk-cost').value = state.refreshCost;
  };
  function draw() {
    const q = $('mk-search').value.trim().toLowerCase(), type = $('mk-type').value;
    const pool = new Set(state.poolIds), first = new Set(state.initialIds);
    $('mk-rows').innerHTML = catalog.filter(g => (!q || (g.id+' '+g.name).toLowerCase().includes(q)) &&
      (!type || String(g.type) === type) && (!$('mk-enabled').checked || pool.has(g.id))).map(g => {
      const v = state.overrides[g.id] || g;
      return `<tr data-id="${g.id}" style="border-bottom:1px solid var(--border,#ddd)">
        <td><input type="checkbox" data-field="pool" ${pool.has(g.id)?'checked':''}></td>
        <td><input type="checkbox" data-field="first" ${first.has(g.id)?'checked':''}></td>
        <td>${esc(g.name)} <small>${g.id}</small></td>
        <td><select data-field="costType">${Object.entries(labels).map(([id,l]) =>
          `<option value="${id}" ${Number(id)===v.costType?'selected':''}>${l}</option>`).join('')}</select></td>
        <td><input data-field="cost" type="number" min="1" max="1000000000" style="width:110px" value="${esc(v.cost)}"></td>
        <td><input data-field="amount" type="number" min="1" max="1000000000" style="width:110px" value="${esc(v.amount)}"></td>
      </tr>`;
    }).join('') || '<tr><td colspan="6">没有匹配的商品</td></tr>';
    count();
  }
  $('mk-rows').onchange = ev => {
    const el = ev.target, row = el.closest('[data-id]'); if (!row) return;
    const id = Number(row.dataset.id), field = el.dataset.field;
    if (field === 'pool') {
      changeSet('poolIds', id, el.checked);
      if (!el.checked) changeSet('initialIds', id, false);
      draw();
    } else if (field === 'first') {
      changeSet('initialIds', id, el.checked);
      if (el.checked) changeSet('poolIds', id, true);
      draw();
    } else {
      const g = catalog.find(x => x.id === id);
      const v = {...(state.overrides[id] || {costType:g.costType, cost:g.cost, amount:g.amount})};
      v[field] = Number(el.value);
      if (v.costType === g.costType && v.cost === g.cost && v.amount === g.amount) delete state.overrides[id];
      else state.overrides[id] = v;
    }
    cfgDirty = true;
  };
  for (const [id, field] of [['mk-coins','coinSlots'],['mk-skills','skillSlots'],['mk-cost','refreshCost']])
    $(id).oninput = e => { state[field] = Number(e.target.value); cfgDirty = true; };
  $('mk-search').oninput = draw; $('mk-type').onchange = draw; $('mk-enabled').onchange = draw;
  $('mk-default').onclick = async () => {
    if (!await confirmBox('恢复默认？', '将重置当前表单，保存后生效。', '恢复默认')) return;
    state = defaults(); cfgDirty = true; syncInputs(); draw();
  };
  $('mk-reload').onclick = async () => {
    if (cfgDirty && !await confirmBox('重新加载？', '未保存的修改将丢失。', '重新加载')) return;
    cfgDirty = false; openConfig(meta.key);
  };
  $('mk-save').onclick = async () => {
    const btn = $('mk-save'); btn.disabled = true;
    const r = await postJson('/api/config-center/' + encodeURIComponent(meta.key), {value:state});
    btn.disabled = false;
    $('mk-msg').className = 'cfg-msg ' + (r.ok ? 'ok' : 'err');
    $('mk-msg').textContent = r.ok ? '已保存，备份 ' + r.backup : '保存失败 ' + (r.errors || [r.error]).join('；');
    if (r.ok) { cfgDirty = false; pushEvent('配置更新：市井商品'); }
  };
  $('mk-bk').onclick = () => openBackups(meta.key);
  syncInputs(); draw();
}

function cfgHead(meta, extra) {
  return `<div class="ce-head">
    <h2>${esc(meta.title)}</h2>
    ${meta.danger ? '<span class="tag warn">改动影响大</span>' : '<span class="tag ok">可安全编辑</span>'}
    <span class="tag mute mono">${esc(meta.file)}</span>
    <div class="spacer" style="flex:1"></div>
    ${extra || ''}
  </div>
  <div class="ce-desc">${esc(meta.desc || '')}</div>`;
}

/* ---- 卡包适用赛季 ---- */
let packAll = {};
let packEditor = null;
const scopeLabels = {s1:'S1 专属', all:'全赛季通用', unclassified:'待分类'};
function initialPackScope(id, value) {
  if (['s1','all','unclassified'].includes(value?.scopes?.[id])) return value.scopes[id];
  const old = value?.categories?.[id];
  if (old === 's1') return 's1';
  if (old === 'common') return 'all';
  if (old === 'conquest' || old === 'unclassified') return 'unclassified';
  return packAll[id]?.category || 'unclassified';
}
function priorPackAvailability(id, value) {
  const old = value?.legacyAvailability?.[id];
  if (old && typeof old.s1 === 'boolean' && typeof old.other === 'boolean') return {...old};
  if (Array.isArray(value?.seasonIds?.s1) && Array.isArray(value?.seasonIds?.conquest)) {
    return {s1:value.seasonIds.s1.map(Number).includes(id), other:value.seasonIds.conquest.map(Number).includes(id)};
  }
  return {s1:true, other:true};
}
async function renderPackEditor(meta, value) {
  if (!Object.keys(packAll).length) {
    const r = await api('/api/packs');
    if (!r.ok) { $('cfg-editor').innerHTML = '<div class="card"><div class="card-body">卡包加载失败，请重新打开配置中心。</div></div>'; return; }
    packAll = r.packs || {};
  }
  packEditor = {meta, selected:new Set((value?.ids || []).map(Number)), scopes:{}, availability:{}, query:''};
  for (const p of Object.values(packAll)) {
    packEditor.scopes[p.id] = initialPackScope(p.id, value);
    packEditor.availability[p.id] = priorPackAvailability(p.id, value);
  }
  const e = packEditor;
  $('cfg-editor').innerHTML = `<div class="card"><div class="card-body">
    ${cfgHead(meta)}
    <div class="row-flex pack-tools">
      <input id="pack-search" type="search" placeholder="搜索卡包名称或 ID">
      <button class="btn sm" id="cfg-pk-all">选中显示项</button>
      <button class="btn sm" id="cfg-pk-none">取消显示项</button>
    </div>
    <p class="ce-desc">勾选开放卡包，并为每个卡包设置适用范围。待分类卡包沿用原有开放范围。</p>
    <div id="pack-groups"></div>
    <div class="row-flex" style="margin-top:16px">
      <button class="btn primary" id="cfg-save">保存卡包配置</button>
      <button class="btn" id="cfg-reload">重新加载</button>
      <button class="btn" id="cfg-bk">备份 / 回滚</button>
      <span class="cfg-msg" id="cfg-msg" aria-live="polite">保存后客户端重登生效</span>
    </div>
  </div></div>`;
  $('pack-search').oninput = ev => { e.query = ev.target.value; renderScopeGrid(); };
  $('cfg-pk-all').onclick = () => changeScopeSelection(true);
  $('cfg-pk-none').onclick = () => changeScopeSelection(false);
  $('cfg-save').onclick = saveScopeEditor;
  $('cfg-reload').onclick = async () => {
    if (cfgDirty && !await confirmBox('重新加载？','未保存的修改将丢失。','重新加载')) return;
    cfgDirty = false; openConfig(meta.key);
  };
  $('cfg-bk').onclick = () => openBackups(meta.key);
  renderScopeGrid();
}
function visibleScopePacks() {
  const q = packEditor.query.trim().toLowerCase();
  return Object.values(packAll).filter(p => !q || String(p.id).includes(q) || String(p.name || '').toLowerCase().includes(q)).sort((a,b)=>a.id-b.id);
}
function renderScopeGrid() {
  const e = packEditor, packs = visibleScopePacks();
  $('pack-groups').innerHTML = Object.entries(scopeLabels).map(([scope,label]) => {
    const items = packs.filter(p => e.scopes[p.id] === scope);
    if (!items.length) return '';
    return `<section class="pack-scope-group"><h3>${label} <small>${items.length} 个</small></h3>
      <div class="pack-grid">${items.map(p => {
        const on = e.selected.has(p.id), name = !p.name || p.name === '?' ? (p.id === 1910 ? '名将（全阵营）' : '卡包 '+p.id) : p.name;
        const a = e.availability[p.id];
        const prior = [a.s1 ? 'S1' : '',a.other ? '非 S1' : ''].filter(Boolean).join('、') || '未开放';
        return `<div class="pack pack-category ${on ? 'on' : ''}" data-id="${p.id}">
          <label class="pack-check"><input type="checkbox" ${on ? 'checked' : ''}>
          <span><span class="pn">${esc(name)}</span><span class="pm">ID ${p.id} · ${Number(p.heroes)||0} 武将</span>
          ${scope === 'unclassified' ? `<span class="pd">原范围：${prior}</span>` : ''}</span></label>
          <select data-scope-id="${p.id}" aria-label="卡包 ${p.id} 适用范围">
            ${Object.entries(scopeLabels).map(([k,v]) => `<option value="${k}" ${scope === k ? 'selected' : ''}>${v}</option>`).join('')}
          </select></div>`;
      }).join('')}</div></section>`;
  }).join('') || '<p class="cfg-msg">没有匹配的卡包</p>';
  $$('#pack-groups .pack-check input').forEach(inp => inp.onchange = () => {
    const card = inp.closest('.pack'), id = Number(card.dataset.id);
    if (inp.checked) {
      e.selected.add(id);
      if (!e.availability[id].s1 && !e.availability[id].other) e.availability[id] = {s1:true,other:false};
    } else e.selected.delete(id);
    card.classList.toggle('on', inp.checked); cfgDirty = true;
  });
  $$('[data-scope-id]').forEach(sel => sel.onchange = () => {
    e.scopes[Number(sel.dataset.scopeId)] = sel.value; cfgDirty = true; renderScopeGrid();
  });
}
function changeScopeSelection(on) {
  $$('#pack-groups .pack-check input').forEach(inp => { if (inp.checked !== on) { inp.checked = on; inp.dispatchEvent(new Event('change')); } });
}
async function saveScopeEditor() {
  const e = packEditor, ids = [...e.selected].sort((a,b)=>a-b);
  if (!ids.length) { $('cfg-msg').className = 'cfg-msg err'; $('cfg-msg').textContent = '至少开放 1 个卡包'; return; }
  const legacyAvailability = Object.fromEntries(Object.entries(e.availability).filter(([id]) => e.scopes[id] === 'unclassified'));
  const r = await postJson('/api/config-center/card_pack_active', {value:{
    _note:'S1 专属仅在 S1 开放，全赛季通用在所有赛季开放。', ids, scopes:e.scopes, legacyAvailability
  }});
  if (!r.ok) { $('cfg-msg').className = 'cfg-msg err'; $('cfg-msg').textContent = '保存失败：'+(r.errors || [r.error]).join('；'); return; }
  cfgDirty = false; $('cfg-msg').className = 'cfg-msg ok';
  $('cfg-msg').textContent = `已保存 ${ids.length} 个卡包，客户端重登生效`;
  pushEvent('卡包适用赛季配置已保存');
}

/* ---- 通用表单编辑器（自动把配置 JSON 渲染成输入框，无需手写 JSON）---- */
const FIELD_LABELS = {
  high: '高星池权重（3★/4★/5★）', low: '低星池权重（3★/4★）', lowPackIds: '低星池卡包 id',
  outputs: '地块产出', multiplier: '全局倍率', source: '数据来源',
  perLevel: '每级产量', producers: '产出建筑', names: '名称', comment: '备注',
  base: '基础值', barracks: '兵营加成', buildId: '建筑 id', maxLevel: '最高等级', tiers: '分档加成',
  from: '起始等级', to: '结束等级', per: '每级加成',
  default: '默认消耗', byHeroType: '按武将类型', unit: '每兵单价', heroOverride: '武将单独覆盖',
  wood: '木', iron: '铁', stone: '石', food: '粮',
  landWeights: '土地等级权重', landDefender: '地块守军', city: '城池', levelToLandLevel: '城池等级 → 土地等级',
  troopMul: '守军兵力倍率', battle: '战斗系数', mailItems: '邮件资源映射',
  damageK: '伤害系数 K', maxRounds: '最大回合数', woundedRateAlive: '存活伤兵率', woundedRateWipe: '全灭伤兵率',
  woundedDecay: '伤兵回合衰减', woundedDeadRate: '阵亡率', woundedRate: '伤兵率', deathWoundedRate: '阵亡转伤兵率',
  land: '土地势力值', guardCity: '城池势力值', personalBuild: '个人建筑势力值', guardBuild: '守军建筑势力值', scenic: '景观势力值',
  tasks: '任务列表', progress: '进度项', taskId: '客户端任务 id', next: '后续任务', event: '事件类型', need: '目标数量',
  items: '奖励物品', nativeFile: '原生任务文件',
  union: '同盟', nearbyUnions: '附近同盟', unionNpcCities: '同盟 NPC 城池', unionGroups: '同盟分组', season: '赛季',
  chat: '聊天', enabled: '启用', progress_id: '进度 id', state: '状态', channelCount: '频道数', history: '历史记录',
  members: '成员', notice: '公告', region: '州', junxian: '郡县', leaderName: '盟主名',
  cost: '消耗', time: '耗时（秒）', level: '等级', id: 'id', stars: '星级', faction: '阵营', title: '称号', edition: '版本',
  position: '站位', troopType: '兵种', range: '射程', growth: '成长', skill: '战法',
  atk: '攻击', def: '防御', int: '谋略', spd: '速度',
  baseTs: '基准时间戳', replacement: '替换规则', uid: '玩家 id', timestamp: '时间戳',
  uids: '玩家 id 列表', timestamps: '时间戳列表',
  learnCostByQuality: '学习消耗（按品质）', reinforceCostByQuality: '强化消耗（按品质）',
  forgetRefundRate: '遗忘返还比例', awakeCost: '觉醒消耗', awakeMinLevel: '觉醒最低等级',
  instantReturnHufu: '立即回城虎符', buildSeconds: '建造时间（秒）',
};

function isPrimitive(v) { return v == null || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean'; }
function isPlainObject(v) { return v && typeof v === 'object' && !Array.isArray(v); }

function humanLabel(key, parentKey) {
  const s = String(key);
  if (parentKey === 'high' || parentKey === 'low') return s + '★';
  if (parentKey === 'outputs' && /^\d+$/.test(s)) return '地块 ' + s;
  if (parentKey === 'land' && /^\d+$/.test(s)) return s + ' 级地';
  if (parentKey === 'guardCity' && /^\d+$/.test(s)) return s + ' 级城';
  if (parentKey === 'landDefender' && /^\d+$/.test(s)) return 'Lv.' + s + ' 守军';
  if (parentKey === 'landWeights' && /^\d+$/.test(s)) return '权重行 ' + s;
  if (parentKey === 'levelToLandLevel' && /^\d+$/.test(s)) return s + ' 级城 → 土地等级';
  if (parentKey === 'mailItems' && /^\d+$/.test(s)) return '资源域 ' + s;
  if (parentKey === 'names' && /^\d+$/.test(s)) return '建筑 ' + s;
  return FIELD_LABELS[s] != null ? FIELD_LABELS[s] : s;
}

function mkLabelRow(labelText, control, hint) {
  const row = document.createElement('label');
  row.className = 'ff';
  const sp = document.createElement('span');
  sp.className = 'ff-l';
  sp.textContent = labelText;
  row.appendChild(sp);
  row.appendChild(control);
  if (hint) {
    const h = document.createElement('span');
    h.className = 'ff-h';
    h.textContent = hint;
    row.appendChild(h);
  }
  return row;
}

function numInput(val, onChange) {
  const inp = document.createElement('input');
  inp.type = 'number';
  inp.step = 'any';
  inp.value = val == null ? '' : val;
  inp.addEventListener('input', () => {
    const n = inp.value === '' ? 0 : Number(inp.value);
    if (Number.isFinite(n)) onChange(n);
  });
  return inp;
}

function checkboxInput(val, onChange) {
  const inp = document.createElement('input');
  inp.type = 'checkbox';
  inp.className = 'ff-check';
  inp.checked = !!val;
  inp.addEventListener('change', () => onChange(inp.checked));
  return inp;
}

function strInput(val, onChange) {
  const s = val == null ? '' : String(val);
  const long = s.length > 60 || s.includes('\n');
  const el = long ? document.createElement('textarea') : document.createElement('input');
  if (long) { el.rows = 3; el.value = s; }
  else { el.type = 'text'; el.value = s; }
  el.addEventListener('input', () => onChange(el.value));
  return el;
}

function renderPrimitiveArray(key, arr, parent, label) {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = arr.join(', ');
  const numeric = arr.every((x) => typeof x === 'number');
  input.addEventListener('input', () => {
    const parts = input.value.split(/[,，\s]+/).map((x) => x.trim()).filter((x) => x !== '');
    if (numeric) parent[key] = parts.map(Number).filter((n) => Number.isFinite(n));
    else parent[key] = parts;
  });
  return mkLabelRow(label, input, '多个值用逗号分隔');
}

function renderFlatGrid(obj, container) {
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = '输入关键字搜索（例如武将 id / 建筑名）…';
  search.className = 'ff-search';
  const grid = document.createElement('div');
  grid.className = 'ff-grid';
  const keys = Object.keys(obj).filter((k) => !k.startsWith('_'));
  keys.forEach((k) => {
    const row = document.createElement('div');
    row.className = 'ff-mini';
    row.dataset.k = String(k).toLowerCase();
    const sp = document.createElement('span');
    sp.textContent = k;
    row.appendChild(sp);
    const v = obj[k];
    let el;
    if (typeof v === 'number') el = numInput(v, (n) => { obj[k] = n; });
    else if (typeof v === 'boolean') el = checkboxInput(v, (b) => { obj[k] = b; });
    else el = strInput(v, (s) => { obj[k] = s; });
    row.appendChild(el);
    grid.appendChild(row);
  });
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    $$('.ff-mini', grid).forEach((r) => { r.style.display = (!q || r.dataset.k.includes(q)) ? '' : 'none'; });
  });
  container.appendChild(mkLabelRow('搜索', search));
  container.appendChild(grid);
}

function renderFields(obj, container, parentKey) {
  for (const k of Object.keys(obj)) {
    if (k.startsWith('_')) continue;
    container.appendChild(renderField(k, obj[k], obj, parentKey));
  }
  const notes = Object.keys(obj).filter((k) => k.startsWith('_'));
  if (notes.length) {
    const d = document.createElement('details');
    d.className = 'ff-notes';
    const sm = document.createElement('summary');
    sm.textContent = '说明 / 备注（只读）';
    d.appendChild(sm);
    for (const k of notes) {
      const p = document.createElement('div');
      p.className = 'ff-note';
      const v = obj[k];
      p.textContent = k + '：' + (typeof v === 'string' ? v : JSON.stringify(v));
      d.appendChild(p);
    }
    container.appendChild(d);
  }
}

function renderObjectList(label, arr) {
  const box = document.createElement('div');
  box.className = 'fg-list';
  const head = document.createElement('div');
  head.className = 'fg-list-head';
  const title = document.createElement('b');
  title.textContent = label;
  const count = document.createElement('span');
  count.className = 'ff-h';
  count.textContent = '共 ' + arr.length + ' 项';
  const spacer = document.createElement('div');
  spacer.style.flex = '1';
  const addBtn = document.createElement('button');
  addBtn.className = 'btn sm';
  addBtn.type = 'button';
  addBtn.textContent = '＋ 添加一项';
  addBtn.onclick = () => {
    const last = arr.length ? JSON.parse(JSON.stringify(arr[arr.length - 1])) : {};
    arr.push(last);
    renderAll();
    cfgDirty = true;
  };
  head.appendChild(title); head.appendChild(count); head.appendChild(spacer); head.appendChild(addBtn);
  box.appendChild(head);
  const items = document.createElement('div');
  box.appendChild(items);

  function renderAll() {
    items.innerHTML = '';
    count.textContent = '共 ' + arr.length + ' 项';
    arr.forEach((item, i) => {
      const det = document.createElement('details');
      det.className = 'fg-item';
      det.open = arr.length <= 8;
      const sm = document.createElement('summary');
      const b = document.createElement('b');
      b.textContent = label + ' #' + (i + 1);
      sm.appendChild(b);
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn sm danger';
      del.textContent = '删除';
      del.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); arr.splice(i, 1); renderAll(); cfgDirty = true; };
      sm.appendChild(del);
      det.appendChild(sm);
      const body = document.createElement('div');
      body.className = 'fg-item-body';
      if (isPlainObject(item)) renderFields(item, body);
      else if (Array.isArray(item)) body.appendChild(renderPrimitiveArray('v', item, { get v() { return item; }, set v(x) { arr[i] = x; } }, '值'));
      else body.appendChild(strInput(item, (s) => { arr[i] = s; }));
      det.appendChild(body);
      items.appendChild(det);
    });
  }
  renderAll();
  return box;
}

function renderObject(key, obj, label) {
  const keys = Object.keys(obj).filter((k) => !k.startsWith('_'));
  const isFlat = keys.length > 0 && keys.every((k) => isPrimitive(obj[k]));
  if (keys.length > 6) {
    const det = document.createElement('details');
    det.className = 'fg-details';
    const sm = document.createElement('summary');
    sm.textContent = label + '（' + keys.length + ' 项）';
    det.appendChild(sm);
    const body = document.createElement('div');
    body.className = 'fg-body';
    det.appendChild(body);
    let rendered = false;
    det.addEventListener('toggle', () => {
      if (!det.open || rendered) return;
      rendered = true;
      if (isFlat && keys.length > 20) renderFlatGrid(obj, body);
      else renderFields(obj, body, key);
    });
    return det;
  }
  const fs = document.createElement('fieldset');
  fs.className = 'fg';
  const lg = document.createElement('legend');
  lg.textContent = label;
  fs.appendChild(lg);
  renderFields(obj, fs, key);
  return fs;
}

function renderField(key, val, parent, parentKey, labelOverride) {
  const label = labelOverride || humanLabel(key, parentKey);
  if (Array.isArray(val)) {
    if (!val.length || val.every(isPrimitive)) return renderPrimitiveArray(key, val, parent, label);
    if (val.every((x) => isPlainObject(x))) return renderObjectList(label, val);
    // 二维数组等少见结构：每行一个逗号分隔输入
    const holder = { value: val };
    const box = renderObjectList(label, val.map((x) => ({ 值: Array.isArray(x) ? x.join(', ') : x })));
    return box;
  }
  if (isPlainObject(val)) return renderObject(key, val, label);
  if (typeof val === 'boolean') return mkLabelRow(label, checkboxInput(val, (b) => { parent[key] = b; }));
  if (typeof val === 'number') return mkLabelRow(label, numInput(val, (n) => { parent[key] = n; }));
  return mkLabelRow(label, strInput(val, (s) => { parent[key] = s; }));
}

let cfgFormHolder = null;
function renderFormEditor(meta, value) {
  const holder = { value: value == null ? {} : JSON.parse(JSON.stringify(value)) };
  cfgFormHolder = holder;
  const form = document.createElement('div');
  form.className = 'cfg-form';
  form.addEventListener('input', () => { cfgDirty = true; });
  if (isPlainObject(holder.value)) {
    const keys = Object.keys(holder.value).filter((k) => !k.startsWith('_'));
    const flat = keys.length > 20 && keys.every((k) => isPrimitive(holder.value[k]));
    if (flat) renderFlatGrid(holder.value, form);
    else renderFields(holder.value, form);
  } else {
    form.appendChild(renderField('value', holder.value, holder, undefined, meta.title));
  }
  $('cfg-editor').innerHTML = `<div class="card"><div class="card-body">
    ${cfgHead(meta, '<button class="btn sm ghost" id="cfg-raw">查看原始 JSON</button>')}
    <div id="cfg-form-wrap"></div>
    <div class="row-flex" style="margin-top:14px">
      <button class="btn primary" id="cfg-save">保存并生效</button>
      <button class="btn" id="cfg-reload">重新加载</button>
      <button class="btn" id="cfg-bk">备份 / 回滚</button>
      <span class="cfg-msg" id="cfg-msg">改完输入框后点保存即可，旧版本会自动备份</span>
    </div>
  </div></div>`;
  $('cfg-form-wrap').appendChild(form);
  $('cfg-raw').onclick = () => {
    let pre = $('cfg-raw-view');
    if (pre) { pre.remove(); $('cfg-raw').textContent = '查看原始 JSON'; return; }
    pre = document.createElement('pre');
    pre.id = 'cfg-raw-view';
    pre.className = 'code';
    pre.style.marginTop = '12px';
    pre.textContent = JSON.stringify(holder.value, null, 2);
    $('cfg-form-wrap').appendChild(pre);
    $('cfg-raw').textContent = '收起原始 JSON';
  };
  $('cfg-reload').onclick = () => { cfgDirty = false; openConfig(meta.key); };
  $('cfg-save').onclick = async () => {
    const r = await postJson('/api/config-center/' + encodeURIComponent(meta.key), { value: holder.value });
    if (!r.ok) {
      $('cfg-msg').className = 'cfg-msg err';
      $('cfg-msg').textContent = '保存失败：' + ((r.errors || [r.error]).join('；'));
      return;
    }
    cfgDirty = false;
    $('cfg-msg').className = 'cfg-msg ok';
    $('cfg-msg').textContent = '已保存并生效（备份 ' + r.backup + '）';
    pushEvent('配置更新：' + meta.title);
    if (meta.key === 'game_config') loadBattleForm(true);
  };
  $('cfg-bk').onclick = () => openBackups(meta.key);
}

/* ---- 备份 / 回滚（内联在编辑器下方）---- */
async function openBackups(key) {
  const r = await api('/api/config-center/' + encodeURIComponent(key) + '/backups');
  const list = r.backups || [];
  let area = $('cfg-bk-area');
  if (!area) {
    area = document.createElement('div');
    area.id = 'cfg-bk-area';
    area.className = 'card';
    $('cfg-editor').appendChild(area);
  }
  area.innerHTML = `<div class="card-head"><h2>历史备份</h2><p>每次保存都会自动备份旧版本，最多保留 20 份</p><div class="spacer"></div><button class="btn sm ghost" id="bk-close">收起</button></div>
    <div class="card-body">${list.length
      ? `<div class="bk-list">${list.map((b) => `<div class="bk-row"><span class="bn">${esc(b.name)}</span><span class="bs">${fmtSize(b.size)} · ${fmtTime(b.mtime)}</span><button class="btn sm" data-bk="${esc(b.name)}">回滚到此处</button></div>`).join('')}</div>`
      : '<div class="hint">暂无备份</div>'}</div>`;
  $('bk-close').onclick = () => { area.remove(); };
  $$('[data-bk]', area).forEach((btn) => btn.addEventListener('click', async () => {
    const name = btn.dataset.bk;
    const ok = await confirmBox('确认回滚？', `将用备份 <b class="mono">${esc(name)}</b> 覆盖当前配置。回滚前会再把当前版本备份一份。`, '确认回滚');
    if (!ok) return;
    const rr = await postJson('/api/config-center/' + encodeURIComponent(key) + '/restore', { name });
    if (!rr.ok) { toast('回滚失败：' + ((rr.errors || [rr.error]).join('；')), true); return; }
    toast('已回滚到 ' + name);
    cfgDirty = false;
    openConfig(key);
  }));
}

/* ============================ 地图与战斗表单 ============================ */
let battleCfg = null;
async function loadBattleForm(force) {
  if (battleCfg && !force) return;
  const r = await api('/api/config');
  battleCfg = r;
  const c = r;
  const wrow = (prio, label) => {
    const w = (c.landWeights || {})[prio] || [];
    return `<div class="wrow" data-prio="${prio}"><label>${label}</label>${Array.from({ length: 9 }, (_, i) => `<input type="number" min="0" value="${w[i] ?? 0}" data-i="${i}">`).join('')}</div>`;
  };
  const defRows = Array.from({ length: 9 }, (_, i) => {
    const lv = i + 1; const d = (c.landDefender || {})[String(lv)] || [];
    return `<tr><td>Lv.${lv}</td><td><input data-lv="${lv}" value="${esc(d.join(','))}" style="text-align:left"></td><td class="num" id="def-total-${lv}">${d.reduce((a, b) => a + Number(b), 0)}</td></tr>`;
  }).join('');
  const cityRows = Array.from({ length: 10 }, (_, i) => {
    const lv = i + 1; const m = (c.city || {}).levelToLandLevel || {};
    return `<tr><td>${lv} 级城</td><td><input type="number" min="1" max="9" data-city="${lv}" value="${m[String(lv)] ?? Math.min(9, lv + 3)}"></td></tr>`;
  }).join('');
  const b = c.battle || {};
  const defaultBattle = { damageK: 0.18, maxRounds: 8, woundedRateAlive: 0.95, woundedRateWipe: 0.6, woundedDecay: 0.87 };
  const battleVal = (bb, k) => bb[k] ?? defaultBattle[k] ?? '';
  $('battle-form').innerHTML = `
    <div class="card"><div class="card-head"><h2>土地等级权重</h2><p>每行 9 个数对应 Lv.1~Lv.9，相对权重不必凑成 100</p></div>
      <div class="card-body"><div id="bw-rows">
        <div style="display:grid;grid-template-columns:120px repeat(9,1fr);gap:6px;font-size:11px;color:var(--muted);margin-bottom:6px"><span>州</span>${Array.from({ length: 9 }, (_, i) => `<span>Lv${i + 1}</span>`).join('')}</div>
        ${wrow('3', '司隶（洛阳）')}${wrow('2', '雍/兖/豫')}${wrow('1', '其余九州')}
      </div></div></div>
    <div class="card"><div class="card-head"><h2>地块守军</h2><p>逗号分隔，两个数字表示分两波打</p></div>
      <div class="card-body"><table><thead><tr><th>等级</th><th>守军兵力（每队）</th><th>总兵力</th></tr></thead><tbody id="def-body">${defRows}</tbody></table></div></div>
    <div class="card"><div class="card-head"><h2>城池守军</h2><p>城池等级 → 使用对应等级土地的守军</p></div>
      <div class="card-body"><table><thead><tr><th>城池等级</th><th>使用几级地守军</th></tr></thead><tbody id="city-body">${cityRows}</tbody></table>
      <div class="row-flex" style="margin-top:12px"><label class="fld" style="max-width:180px"><span>守军兵力倍率</span><input id="c-troop" type="number" step="0.1" value="${c.city.troopMul ?? 1}"></label></div></div></div>
    <div class="card"><div class="card-head"><h2>战斗系数</h2></div><div class="card-body"><div class="grid">
      ${[['damageK', '伤害系数 K'], ['maxRounds', '最大回合数'], ['woundedRateAlive', '存活伤兵率'], ['woundedRateWipe', '全灭伤兵率'], ['woundedDecay', '伤兵回合衰减']].map(([k, label]) => `<label class="fld"><span>${label}</span><input data-bk="${k}" type="number" step="0.01" value="${battleVal(b, k)}"></label>`).join('')}
    </div></div></div>
    <div class="row-flex"><button class="btn primary" id="battle-save">保存并生效</button><button class="btn" id="battle-reload">重新加载</button><span class="cfg-msg" id="battle-msg"></span></div>`;
  $$('#def-body input').forEach((inp) => inp.addEventListener('input', () => {
    const n = String(inp.value).split(',').map((x) => Number(x.trim())).filter((x) => x > 0);
    $('def-total-' + inp.dataset.lv).textContent = n.reduce((a, x) => a + x, 0);
  }));
  $('battle-reload').onclick = () => { battleCfg = null; loadBattleForm(true); };
  $('battle-save').onclick = async () => {
    const landWeights = {};
    $$('#bw-rows .wrow').forEach((row) => { landWeights[row.dataset.prio] = $$('input', row).map((n) => Number(n.value) || 0); });
    const landDefender = {};
    $$('#def-body input').forEach((inp) => { landDefender[inp.dataset.lv] = String(inp.value).split(',').map((x) => Number(x.trim())).filter((x) => x > 0); });
    const levelToLandLevel = {};
    $$('#city-body input').forEach((inp) => { levelToLandLevel[inp.dataset.city] = Number(inp.value) || 1; });
    const battle = {};
    $$('[data-bk]').forEach((inp) => { battle[inp.dataset.bk] = Number(inp.value); });
    const body = { landWeights, landDefender, city: { levelToLandLevel, troopMul: Number($('c-troop').value) || 1 }, battle, mailItems: battleCfg.mailItems };
    const r = await postJson('/api/config-center/game_config', { value: body });
    if (!r.ok) { $('battle-msg').className = 'cfg-msg err'; $('battle-msg').textContent = '保存失败：' + ((r.errors || [r.error]).join('；')); return; }
    $('battle-msg').className = 'cfg-msg ok'; $('battle-msg').textContent = '已保存，立即生效（备份 ' + r.backup + '）';
  };
}

/* ============================ 实时日志 ============================ */
const logState = { entries: [], filter: 'all', query: '', paused: false, autoScroll: true, selectedId: null };
const MAX_LOG = 400, MAX_BUF = 1500;

function logMatches(e) {
  if (logState.filter === 'http' && e.channel !== 'http') return false;
  if (logState.filter === 'system' && e.channel !== 'system') return false;
  if (logState.filter === 'in' && !(e.channel === 'tcp' && e.direction === 'in')) return false;
  if (logState.filter === 'out' && !(e.channel === 'tcp' && e.direction === 'out')) return false;
  if (logState.filter === 'error' && !(e.level === 'error' || (e.status && e.status >= 400))) return false;
  const q = logState.query.trim().toLowerCase();
  if (!q) return true;
  return [e.path, e.method, e.cmd, e.cmdName, e.payload, e.message, e.note, e.status, e.label, e.remote]
    .filter(Boolean).join(' ').toLowerCase().includes(q);
}
function logRowHtml(e) {
  const isHttp = e.channel === 'http', isTcp = e.channel === 'tcp';
  const bad = e.level === 'error' || (e.status && e.status >= 400);
  let tagCls = 'mute', tagTxt = 'SYS';
  if (isHttp) { tagCls = e.method === 'POST' ? 'info' : 'ok'; tagTxt = e.method || 'GET'; }
  else if (isTcp) { tagCls = e.direction === 'in' ? 'info' : 'ok'; tagTxt = e.direction === 'in' ? '↑ IN' : '↓ OUT'; }
  if (bad) tagCls = 'err';
  let title = '', sub = '', prev = '', meta = '';
  if (isHttp) {
    title = esc(e.path || '');
    if (e.requestBody && typeof e.requestBody === 'object') prev = Object.entries(e.requestBody).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join('  ');
    else if (typeof e.responseBody === 'string') prev = e.responseBody.replace(/\s+/g, ' ');
    meta = `<span class="st ${e.status >= 400 ? 'bad' : e.status >= 300 ? 'rd' : 'ok'}">${e.status || ''}</span> ${e.ms != null ? e.ms + 'ms' : ''}`;
  } else if (isTcp) {
    title = `${esc(e.cmdName || '')} <span class="dim">(${e.cmd})</span>`;
    sub = `#${e.connId || 0} · :${e.port || ''}`;
    prev = e.payload || '';
    meta = (e.bytes || 0) + 'B';
  } else { title = esc(e.message || ''); }
  return `<div class="t">${fmtTime(e.ts)}</div><div><span class="tag ${tagCls}">${esc(tagTxt)}</span></div>
    <div><div class="title">${title}</div><div class="sub">${esc(sub)}</div>${prev ? `<div class="prev">${esc(prev).slice(0, 200)}</div>` : ''}</div>
    <div class="meta">${meta}</div>`;
}
function logRenderAll() {
  const list = $('log-list');
  const shown = logState.entries.filter(logMatches).slice(-MAX_LOG);
  if (!shown.length) { list.innerHTML = `<div class="empty"><div class="ei">⌁</div><div>没有匹配的日志</div></div>`; }
  else {
    list.innerHTML = shown.map((e) => `<div class="log-row ${e.level === 'error' || (e.status && e.status >= 400) ? 'err' : ''} ${logState.selectedId === e.id ? 'sel' : ''}" data-id="${e.id}">${logRowHtml(e)}</div>`).join('');
    $$('.log-row', list).forEach((row) => row.onclick = () => logSelect(Number(row.dataset.id)));
  }
  $('log-count').textContent = `${shown.length} 条 / 共 ${logState.entries.length}`;
  if (logState.autoScroll) list.scrollTop = list.scrollHeight;
}
function logAddRow(e) {
  const list = $('log-list');
  const empty = list.querySelector('.empty'); if (empty) empty.remove();
  const div = document.createElement('div');
  div.className = 'log-row' + (e.level === 'error' || (e.status && e.status >= 400) ? ' err' : '') + (logState.selectedId === e.id ? ' sel' : '');
  div.dataset.id = e.id; div.innerHTML = logRowHtml(e);
  div.onclick = () => logSelect(e.id);
  list.appendChild(div);
  while (list.children.length > MAX_LOG) list.removeChild(list.firstChild);
  if (logState.autoScroll && !logState.paused) list.scrollTop = list.scrollHeight;
  $('log-count').textContent = `${list.children.length} 条 / 共 ${logState.entries.length}`;
}
function logKv(k, v) { return (v == null || v === '') ? '' : `<div class="kv"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`; }
function logSelect(id) {
  const e = logState.entries.find((x) => x.id === id); if (!e) return;
  logState.selectedId = id;
  $$('.log-row').forEach((r) => r.classList.toggle('sel', Number(r.dataset.id) === id));
  let head = '', secs = '';
  if (e.channel === 'http') {
    head = `<div class="dh"><span class="st ${e.status >= 400 ? 'bad' : 'ok'}">${e.status}</span> <h3>${esc(e.method)} ${esc(e.path)}</h3></div>`;
    secs += `<div class="sec"><h4>概要</h4>${logKv('路由', e.route)}${logKv('耗时', e.ms + ' ms')}${logKv('来源', e.ip)}</div>`;
    if (e.requestBody) secs += `<div class="sec"><h4>请求体</h4><pre class="code">${esc(pretty(e.requestBody))}</pre></div>`;
    secs += `<div class="sec"><h4>响应体</h4><pre class="code">${esc(pretty(e.responseBody))}</pre></div>`;
  } else if (e.channel === 'tcp') {
    head = `<div class="dh"><span class="tag ${e.direction === 'in' ? 'info' : 'ok'}">${e.direction === 'in' ? '↑ IN' : '↓ OUT'}</span> <h3>${esc(e.cmdName)} (${e.cmd})</h3></div>`;
    secs += `<div class="sec"><h4>帧信息</h4>${logKv('方向', e.direction === 'in' ? '客户端 → 服务器' : '服务器 → 客户端')}${logKv('消息号', e.cmd)}${logKv('seq', e.seq)}${logKv('server_id', e.serverId)}${logKv('帧长', e.bytes + ' B')}${logKv('来源', e.remote)}</div>`;
    secs += `<div class="sec"><h4>解码后明文</h4><pre class="code">${esc(e.payload || '(空)')}</pre></div>`;
    if (e.parsed !== undefined) secs += `<div class="sec"><h4>结构化解码</h4><pre class="code">${esc(pretty(e.parsed))}</pre></div>`;
    if (e.hex) secs += `<div class="sec"><h4>原始字节</h4><pre class="code">${esc(e.hex)}</pre></div>`;
  } else {
    head = `<div class="dh"><span class="tag mute">SYS</span> <h3>系统事件</h3></div>`;
    secs += `<div class="sec"><pre class="code">${esc(e.message || '')}</pre></div>`;
  }
  $('log-detail').innerHTML = head + secs;
}
function logCloseDetail() { logState.selectedId = null; $('log-detail').innerHTML = `<div class="empty"><div class="ei">◫</div><div>选中左侧日志查看报文</div></div>`; $$('.log-row.sel').forEach((r) => r.classList.remove('sel')); }

function logConnect() {
  const es = new EventSource(ADMIN_BASE + '/api/logs/stream');
  const live = $('live');
  es.onopen = () => { live.className = 'live-dot'; live.innerHTML = '<i></i><span>实时</span>'; };
  es.onmessage = (ev) => {
    let e; try { e = JSON.parse(ev.data); } catch (_) { return; }
    if (logState.entries.some((x) => x.id === e.id)) return;
    logState.entries.push(e);
    if (logState.entries.length > MAX_BUF) logState.entries.shift();
    if (e.channel === 'http') statsState.http++;
    else if (e.channel === 'tcp') statsState.tcp++;
    if (e.level === 'error') statsState.errors++;
    renderStats();
    pushEvent(e.channel === 'http' ? `${e.method} ${e.path} → ${e.status}` : e.channel === 'tcp' ? `${e.cmdName}(${e.cmd}) ${e.direction === 'in' ? '↑' : '↓'}` : (e.message || '').slice(0, 80));
    if (!logState.paused && logMatches(e)) logAddRow(e);
  };
  es.onerror = () => { live.className = 'live-dot off'; live.innerHTML = '<i></i><span>重连中</span>'; es.close(); setTimeout(logConnect, 2000); };
}

$('log-tabs').addEventListener('click', (ev) => {
  const b = ev.target.closest('.tab'); if (!b) return;
  $$('.tab', $('log-tabs')).forEach((t) => t.classList.remove('active'));
  b.classList.add('active'); logState.filter = b.dataset.f; logRenderAll();
});
let logQTimer;
$('log-q').addEventListener('input', (ev) => { clearTimeout(logQTimer); logQTimer = setTimeout(() => { logState.query = ev.target.value; logRenderAll(); }, 160); });
$('log-auto').addEventListener('change', (ev) => { logState.autoScroll = ev.target.checked; if (logState.autoScroll) $('log-list').scrollTop = $('log-list').scrollHeight; });
$('log-pause').addEventListener('click', (ev) => { logState.paused = !logState.paused; ev.target.textContent = logState.paused ? '继续' : '暂停'; if (!logState.paused) logRenderAll(); });
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') logCloseDetail();
  if (ev.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { ev.preventDefault(); switchView('logs'); $('log-q').focus(); }
});

/* 一键登录流程（复用代理接口） */
async function proxy(path, method = 'GET', body = null, target = 'game') {
  const r = await postJson('/api/proxy', { path, method, body, target }); return r;
}
$('log-flow').onclick = async () => {
  const btn = $('log-flow'); btn.disabled = true; btn.textContent = '执行中…';
  toast('开始跑登录流程，日志会逐步记录');
  try {
    const deviceId = '374b1942412522c88a43349e2a578363';
    await proxy('/gas3/g10/sdk/server_time');
    await proxy('/gas3/g10/sdk/get_sdk_aas_config?gameid=g10&login_channel=netease&app_channel=netease&platform=ad&sdk_version=5.15.0');
    const lr = await proxy('/api/auth/login', 'POST', { device_id: deviceId, username: '19800002318', password: '123456' });
    const login = JSON.parse(lr.body || '{}');
    const sr = await proxy('/gas3/g10/sdk/uni_sauth', 'POST', { gameid: 'g10', login_channel: 'mpay_ticket', app_channel: '', platform: 'ad', sdkuid: String(login.sdkuid || ''), udid: '0000000000000000', sessionid: login.sessionid, sdk_version: '5.15.0', is_unisdk_guest: 0, get_access_token: '1', deviceid: deviceId });
    const sauth = JSON.parse(sr.body || '{}'); window.__lastToken = sauth.gas_token || '';
    await proxy('/gas3/g10/sdk/check_enter', 'POST', { platform: 'ad', udid: '0000000000000000', aid: sauth.aid, sdkuid: sauth.sdkuid, login_channel: 'mpay_ticket', hostid: 0, roleid: '0' });
    await postJson('/api/tcp/send', { port: 22001, cmd: 99992, serverId: 0, payload: '[]', wait: 700 });
    await postJson('/api/tcp/send', { port: 58209, cmd: 6, serverId: 3209, payload: "[3860475,38704724,0,0,0,'',0,0,[],0,0]", wait: 900, auth: window.__lastToken });
    toast('全流程完成，日志已刷新');
  } catch (e) { toast('流程出错：' + e.message, true); }
  finally { btn.disabled = false; btn.textContent = '跑一遍登录流程'; }
};

/* ============================ GM 发放 ============================ */
const gmHeroPicker = window.createMailHeroPicker($('gm-hero-picker'));
$('gm-send').onclick = async () => {
  const uid = Number($('gm-uid').value), sid = Number($('gm-sid').value) || 1;
  if (!uid) { $('gm-msg').className = 'cfg-msg err'; $('gm-msg').textContent = '请填写 userid'; return; }
  const body = { userid: uid, serverId: sid, hufu: Number($('gm-hufu').value) || 0, yufu: Number($('gm-yufu').value) || 0, reserve: Number($('gm-reserve').value), from: $('gm-from').value, title: $('gm-title').value, body: $('gm-body').value };
  for (const k of ['wood', 'stone', 'iron', 'food']) body[k] = Number($('gm-' + k).value) || 0;
  body.heroes = gmHeroPicker.value();
  body.raiseCap = !!($('gm-raise-cap') && $('gm-raise-cap').checked);
  if (!Number.isSafeInteger(body.reserve) || body.reserve < 0 || body.reserve > 100000000) { $('gm-msg').className = 'cfg-msg err'; $('gm-msg').textContent = '预备兵数量需为 0~100000000 的整数'; return; }
  for (const k of ['wood', 'stone', 'iron', 'food']) {
    if (!Number.isSafeInteger(body[k]) || body[k] < 0) { $('gm-msg').className = 'cfg-msg err'; $('gm-msg').textContent = k + ' 需为非负整数'; return; }
  }
  $('gm-msg').className = 'cfg-msg'; $('gm-msg').textContent = '发送中…';
  if (!await confirmBox('确认发送邮件？', `收件角色 <b>${esc(uid)}</b> · 区服 ${esc(sid)}。邮件将发送给该角色，奖励由玩家领取。`, '发送邮件')) {
    $('gm-msg').textContent = '已取消'; return;
  }
  $('gm-send').disabled = true;
  const r = await postJson('/api/gm/mail', body);
  $('gm-send').disabled = false;
  $('gm-result').textContent = pretty(r);
  if (r.ok) { gmHeroPicker.clear(); $('gm-msg').className = 'cfg-msg ok'; $('gm-msg').textContent = `已发送，邮件 ID ${r.mailId}，推送 ${r.pushed} 帧`; toast('邮件已发送'); pushEvent(`GM 发信 ${uid}:${sid} 资源=${JSON.stringify(r.resAmount || {})} 虎符=${body.hufu} 玉符=${body.yufu} 预备兵=${body.reserve}`); }
  else { $('gm-msg').className = 'cfg-msg err'; $('gm-msg').textContent = '失败：' + (r.error || '未知错误'); }
};
$('gm-skill-send').onclick = async () => {
  const uid = Number($('gm-skill-uid').value); if (!uid) { toast('请填写 userid', true); return; }
  const r = await postJson('/api/gm/skill_exp', { userid: uid, serverId: Number($('gm-skill-sid').value) || 1, amount: Number($('gm-skill-amount').value) || 0 });
  $('gm-result').textContent = pretty(r);
  toast(r.ok ? `战法经验已发放：${r.before} → ${r.skill}` : ('失败：' + r.error), !r.ok);
};
$('gm-refill-send').onclick = async () => {
  const uid = Number($('gm-refill-uid').value); if (!uid) { toast('请填写 userid', true); return; }
  const r = await postJson('/api/gm/army/refill', { userid: uid, serverId: Number($('gm-refill-sid').value) || 1 });
  $('gm-result').textContent = pretty(r);
  toast(r.ok ? `已补满 ${r.after.length} 名武将兵力` : ('失败：' + r.error), !r.ok);
};

/* ============================ 角色存档 ============================ */
let worldCharacters = [];
let worldSelection = '';
async function fetchCharacterSummary() {
  const r = await api('/api/characters/summary');
  if (!r.ok) throw new Error(r.error || '加载角色失败');
  return r.characters || [];
}
async function loadWorld() {
  $('world-count').textContent = '加载中…';
  try {
    worldCharacters = await fetchCharacterSummary();
    const selected = $('world-server').value;
    const servers = [...new Set(worldCharacters.map(c => String(c.serverId)))].sort((a,b) => Number(a)-Number(b));
    $('world-server').innerHTML = '<option value="">全部区服</option>' + servers.map(s => '<option value="' + esc(s) + '">区服 ' + esc(s) + '</option>').join('');
    $('world-server').value = servers.includes(selected) ? selected : '';
    if (worldSelection) { $('world-search').value = worldSelection; worldSelection = ''; }
    renderWorld();
  } catch (e) { $('world-count').textContent = '加载失败'; toast(e.message, true); }
}
function renderWorld() {
  const q = $('world-search').value.trim().toLowerCase(), sid = $('world-server').value;
  const chars = worldCharacters.filter(c => (!sid || String(c.serverId) === sid) &&
    (!q || [c.name,c.userid,c.serverId,Math.floor(Number(c.cityWid)/10000),Number(c.cityWid)%10000].join(' ').toLowerCase().includes(q)));
  $('world-count').textContent = `显示 ${chars.length} / ${worldCharacters.length} 个角色`;
  $('world-list').innerHTML = chars.length ? chars.map(c => {
    const x = Math.floor(Number(c.cityWid)/10000), y = Number(c.cityWid)%10000;
    return `<tr><td class="mono">${esc(c.userid)}</td><td>${esc(c.serverId)}</td><td><b>${esc(c.name || '未命名')}</b></td>
      <td class="mono dim">${c.cityWid ? `(${x},${y})` : '—'}</td>
      <td><div class="row-flex"><button class="btn sm" data-gm="${esc(c.userid)}:${esc(c.serverId)}">发放</button>
      <button class="btn sm" data-move="${esc(c.userid)}:${esc(c.serverId)}:${x},${y}">迁城</button>
      <button class="btn sm danger" data-del="${esc(c.userid)}:${esc(c.serverId)}">删除</button></div></td></tr>`;
  }).join('') : '<tr><td colspan="5" class="dim">没有匹配的角色</td></tr>';
}
$('world-search').addEventListener('input', renderWorld);
$('world-server').addEventListener('change', renderWorld);
let movingCharacter = null;
$('world-list').addEventListener('click', async ev => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.gm) {
    const [uid,sid] = b.dataset.gm.split(':');
    $('gm-uid').value = uid; $('gm-sid').value = sid;
    $('gm-skill-uid').value = uid; $('gm-skill-sid').value = sid;
    $('gm-refill-uid').value = uid; $('gm-refill-sid').value = sid;
    await switchView('gm'); return;
  }
  if (b.dataset.move) {
    const [uid,sid,cur] = b.dataset.move.split(':');
    movingCharacter = {userid:Number(uid), serverId:Number(sid)};
    $('move-description').textContent = `角色 ${uid} · 区服 ${sid}，当前坐标 (${cur})`;
    $('move-coord').value = cur;
    $('move-dialog').showModal(); $('move-coord').select(); return;
  }
  if (b.dataset.del) {
    const [uid,sid] = b.dataset.del.split(':');
    if (!await confirmBox('删除角色？', `将删除角色 <b>${esc(uid)} · 区服 ${esc(sid)}</b> 及其领地，此操作不可撤销。`, '确认删除')) return;
    const r = await postJson('/api/character/delete', {userid:Number(uid),serverId:Number(sid)});
    if (r.ok) { toast('已删除'); loadWorld(); } else toast('删除失败：' + r.error, true);
  }
});
$('move-cancel').onclick = () => $('move-dialog').close();
$('move-form').onsubmit = async ev => {
  ev.preventDefault();
  const m = $('move-coord').value.trim().match(/^(\d{1,4})\s*[,，]\s*(\d{1,4})$/);
  if (!m || !movingCharacter) { toast('请输入有效坐标，例如 501,528', true); return; }
  const r = await postJson('/api/character/move-city', {...movingCharacter, wid:Number(m[1])*10000+Number(m[2])});
  if (r.ok) { $('move-dialog').close(); toast(`已迁城到 (${r.coord.join(',')})`); loadWorld(); }
  else toast('迁城失败：' + r.error, true);
};
$('world-reload').onclick = () => loadWorld();

/* ============================ 赛季结算 ============================ */
let settlementPreview = null;
let settlementRequest = 0;
async function loadSettlement() {
  const list = await api('/api/servers');
  clearRollover();
  const targets = $('rollover-target'), oldTarget = targets.value;
  targets.innerHTML = (list.servers || []).filter(s => s.season === 's2')
    .map(s => `<option value="${esc(s.id)}">${esc(s.name)} · S2</option>`).join('');
  if ([...targets.options].some(o => o.value === oldTarget)) targets.value = oldTarget;
  const select = $('settlement-server');
  const previous = select.value;
  select.innerHTML = (list.servers || []).filter(s => ['s1','s2',undefined].includes(s.season))
    .map(s => `<option value="${esc(s.id)}">${esc(s.name)} · ${esc((s.season || 's1').toUpperCase())}</option>`).join('');
  if ([...select.options].some(o => o.value === previous)) select.value = previous;
  await previewSettlement();
}
async function previewSettlement() {
  const request = ++settlementRequest, sid = $('settlement-server').value;
  settlementPreview = null;
  $('settlement-confirm').disabled = true;
  $('settlement-unions').innerHTML = '';
  $('settlement-players').innerHTML = '';
  $('settlement-summary').textContent = sid ? '正在计算结算预览…' : '暂无支持结算的区服。';
  if (!sid) return;
  const r = await api('/api/season-settlement/' + encodeURIComponent(sid) + '/preview');
  if (request !== settlementRequest) return;
  if (!r.ok) { $('settlement-summary').textContent = r.error; return; }
  settlementPreview = { ...r, sid };
  const s = r.snapshot, eligible = s.recipients.filter(p => p.eligible).length;
  const status = ({preview:'待确认', delivering:'发奖未完成，可继续', completed:'已结算'})[r.status] || r.status;
  const scenario = s.scenario === 'qunxiong_zhulu';
  const unionHead = $('settlement-unions').closest('table').querySelectorAll('th');
  const playerHead = $('settlement-players').closest('table').querySelectorAll('th');
  ['阵营','占领值','本方首府','结算结果','排名'].forEach((v,i) => { if(scenario) unionHead[i].textContent=v; });
  if (!scenario) ['同盟','首府数','洛阳','结算结果','计奖首府数'].forEach((v,i) => unionHead[i].textContent=v);
  playerHead[1].textContent = scenario ? '阵营' : '同盟';
  playerHead[3].textContent = scenario ? '阵营功勋' : '名望等级';
  $('settlement-summary').textContent = `${status} · ${s.season.toUpperCase()} · ${s.standings.length} 个${scenario?'阵营':'同盟'} · ${eligible}/${s.recipients.length} 名角色符合资格`;
  $('settlement-unions').innerHTML = s.standings.map(u => scenario
    ? `<tr><td>${esc(u.name)}</td><td>${u.score}</td><td>${u.ownsCapital?'占领':'未占领'}</td><td>${esc(u.rank)}</td><td>${u.position}</td></tr>`
    : `<tr><td>${esc(u.name)}</td><td>${u.capitals}</td><td>${u.luoyang?'占领':'未占领'}</td><td>${esc(u.rank)}</td><td>${u.effective}</td></tr>`).join('');
  const labels = {5:'铜钱',48:'赤珠山铁',49:'小叶紫檀',98:'虎符',99:'玉符'};
  const factions = new Map(s.standings.map(f => [f.id,f.name]));
  $('settlement-players').innerHTML = s.recipients.map(p => `<tr><td>${esc(p.name)} · ${p.uid}</td><td>${esc(scenario?(factions.get(p.faction)||'无'):(p.unionName||'无'))}</td><td>${p.hall}</td><td>${scenario?p.merit:p.renownLevel}</td><td>${p.eligible ? esc(p.reward.map(([id,n]) => (labels[id] || id)+' × '+n).concat((p.packs||[]).map(x => '卡包 '+x.id+' × '+x.total+'（免费 '+x.free+'）')).join('，') || '无') : '未达资格'}</td></tr>`).join('');
  $('settlement-confirm').disabled = r.status === 'completed' || !eligible;
}
let rolloverRequest = 0, rolloverPreview = null;
function clearRollover() {
  ++rolloverRequest;
  rolloverPreview = null;
  $('rollover-stage').disabled = true;
  $('rollover-summary').textContent = '请选择 S1 来源与 S2 目标，点击核对。';
  $('rollover-players').innerHTML = '';
}
async function previewRollover() {
  clearRollover();
  const request = rolloverRequest, source = $('settlement-server').value, target = $('rollover-target').value;
  if (!source || !target) return;
  rolloverPreview = {...r, source, target};
  $('rollover-stage').disabled = !r.ready;
  $('rollover-summary').textContent = `共 ${r.players.length} 名，${r.ready} 名可暂存，${r.conflicts} 名目标冲突。暂存会锁定来源角色，目标首次建角领取。`;
  const labels = {ready:'可暂存',staged:'已锁定',conflict:'目标已有或备战占用',online:'来源在线',invalid:'数据需核对'};
  $('rollover-players').innerHTML = r.players.map(p => `<tr><td>${esc(p.name)} · ${p.uid}</td><td>${p.status==='ready'?p.heroes:'—'}</td><td>${p.status==='ready'?p.advanced:'—'}</td><td>${p.status==='ready'?p.awakened:'—'}</td><td>${p.status==='ready'?p.troopUnlocked:'—'}</td><td>${p.status==='ready'?p.researched:'—'}</td><td>${p.status==='ready'?p.currency.hufu:'—'}</td><td>${p.status==='ready'?p.currency.yufu:'—'}</td><td>${labels[p.status]||'未知'}</td></tr>`).join('');
}
async function rolloverAction(action) {
  const source=$('settlement-server').value, target=$('rollover-target').value;
  if (!source || !target || (action==='stage' && !rolloverPreview)) return;
  const p=rolloverPreview;
  const messages={stage:'将锁定可迁移的来源角色，已有目标角色和在线角色会跳过。',cancel:'取消尚未领取的暂存并解除来源锁定。已领取记录保留。',recover:'核对中断领取记录。目标已有不匹配角色时保留待人工处理。'};
  if (!await confirmBox('确认转季操作？', messages[action], '确认')) return;
  const r=await api('/api/season-rollover/'+encodeURIComponent(source)+'/'+encodeURIComponent(target)+'/'+action,
    {method:'POST',headers:{'Content-Type':'application/json','X-Agent-Request':'1'},
     body:JSON.stringify({token:p?.token,confirmId:Number(target)})});
  toast(r.ok ? (action==='stage'?'已暂存 '+r.staged+' 名角色':'已处理 '+r.updated+' 条记录') : r.error,!r.ok);
  await previewRollover();
}
$('rollover-stage').onclick=()=>rolloverAction('stage');
$('rollover-cancel').onclick=()=>rolloverAction('cancel');
$('rollover-recover').onclick=()=>rolloverAction('recover');
$('rollover-preview').onclick = previewRollover;
$('rollover-target').onchange = clearRollover;
$('settlement-server').onchange = () => { clearRollover(); return previewSettlement(); };
$('settlement-refresh').onclick = loadSettlement;
$('settlement-config').onclick = async () => { await switchView('config'); await openConfig('season_settlement'); };
$('settlement-confirm').onclick = async () => {
  const p = settlementPreview;
  if (!p || !await confirmBox('确认赛季结算？', `将冻结区服 <b>${esc(p.sid)}</b> 的结果并发送奖励邮件。此操作无法撤回。`, '确认发奖')) return;
  $('settlement-confirm').disabled = true;
  const r = await api('/api/season-settlement/' + encodeURIComponent(p.sid) + '/finalize', {method:'POST', headers:{'Content-Type':'application/json','X-Agent-Request':'1'}, body:JSON.stringify({token:p.token, confirmId:Number(p.sid)})});
  toast(r.ok ? '赛季结算已完成' : '结算失败：' + r.error, !r.ok);
  await previewSettlement();
};

function renderSeasonConfig(meta, value) {
  const root = $('cfg-editor');
  root.innerHTML = `<div class="card"><div class="card-body">${cfgHead(meta, '')}
    <p class="hint">同盟档位以计奖首府数为准，个人档位以名望等级为准。奖励资源 5 为铜钱，98 为虎符，99 为玉符。</p>
    <textarea id="season-config-json" rows="24" style="width:100%;font-family:monospace"></textarea>
    <div class="row-flex"><button class="btn primary" id="season-config-save">保存配置</button><button class="btn" id="season-config-reload">重新加载</button><span id="season-config-msg" class="hint"></span></div></div></div>`;
  const input = $('season-config-json');
  input.value = JSON.stringify(value, null, 2);
  input.oninput = () => { cfgDirty = true; };
  $('season-config-reload').onclick = () => { cfgDirty = false; openConfig(meta.key); };
  $('season-config-save').onclick = async () => {
    let parsed;
    try { parsed = JSON.parse(input.value); } catch (e) { $('season-config-msg').textContent = 'JSON 格式错误：' + e.message; return; }
    const r = await postJson('/api/config-center/' + encodeURIComponent(meta.key), {value:parsed});
    $('season-config-msg').textContent = r.ok ? '已保存，旧配置已备份' : (r.errors || [r.error]).join('；');
    if (r.ok) cfgDirty = false;
  };
}

/* ============================ 区服管理 ============================ */
async function loadServers() {
  const r = await api('/api/servers');
  const list = r.servers || [];
  const meta = r.statusMeta || {};
  if (!list.length) { $('srv-list').innerHTML = `<tr><td colspan="4" class="dim">暂无区服</td></tr>`; return; }
  $('srv-list').innerHTML = list.map((s) => {
    const st = s.status || 'open';
    const label = (meta[st] && (meta[st].text || meta[st].label)) || st;
    return `<tr><td class="mono">${esc(s.id)}</td><td>${esc(s.name)} <span class="tag mute">${({s1:'S1',s2:'S2',prep:'备战区',s3:'旧 S3',conquest:'旧征服'})[s.season] || 'S1'}</span></td>
      <td><span class="tag ${st === 'maintenance' ? 'warn' : 'ok'}">${esc(label)}</span></td>
      <td><div class="row-flex"><button class="btn sm" data-editsrv="${esc(s.id)}">设置</button><button class="btn sm danger" data-delsrv="${esc(s.id)}">删除</button></div></td></tr>`;
  }).join('');
  $$('[data-editsrv]', $('srv-list')).forEach(b => b.onclick = () => {
    const server = list.find(s => String(s.id) === b.dataset.editsrv);
    if (server) openServerDialog(server);
  });
  $$('[data-delsrv]', $('srv-list')).forEach((b) => b.onclick = async () => {
    const ok = await confirmBox('删除区服？', `将删除区服 <b>${esc(b.dataset.delsrv)}</b>。`, '确认删除');
    if (!ok) return;
    const rr = await api('/api/servers/' + encodeURIComponent(b.dataset.delsrv), { method: 'DELETE' });
    if (rr.ok) { toast('已删除'); loadServers(); } else toast('失败：' + rr.error, true);
  });
}
let editingServer = null;
function openServerDialog(server = null) {
  editingServer = server;
  $('server-dialog-title').textContent = server ? '设置区服 ' + server.id : '新建区服';
  $('server-name').value = server?.name || '';
  $('server-status').value = server?.status || 'smooth';
  $('server-season').value = server?.season || 's1';
  const end=Number(server?.seasonEndTime)||0;
  const date=end?new Date(end*1000):null;
  $('server-season-end').value=date?new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16):'';
  $('server-season-end').disabled=$('server-season').value!=='s2';
  $('server-form-msg').textContent = '';
  $('server-dialog').showModal(); $('server-name').focus();
}
$('srv-add').onclick = () => openServerDialog();
$('server-cancel').onclick = () => $('server-dialog').close();
$('server-season').onchange=()=>{ $('server-season-end').disabled=$('server-season').value!=='s2'; };
$('server-form').onsubmit = async ev => {
  ev.preventDefault();
  const body = {name:$('server-name').value.trim(), status:$('server-status').value, season:$('server-season').value};
  if(body.season==='s2') body.seasonEndTime=$('server-season-end').value?Math.floor(new Date($('server-season-end').value).getTime()/1000):0;
  const r = await postJson(editingServer ? '/api/servers/' + editingServer.id : '/api/servers', body);
  if (!r.ok) { $('server-form-msg').textContent = r.error || '保存失败'; $('server-form-msg').className = 'cfg-msg err'; return; }
  $('server-dialog').close(); toast('区服已保存'); loadServers();
};

async function showWarPreparation(retry=false) {
  const r=retry?await api('/api/war-preparation/retry',{method:'POST',
    headers:{'Content-Type':'application/json','X-Agent-Request':'1'},body:'{}'}):await api('/api/war-preparation/status');
  $('war-prep-status').textContent=r.ok?(r.cycles.length?r.cycles.map(c=>JSON.stringify(c,null,2)).join('\n'):'暂无已结算的 S2 转入记录。'):(r.error||'读取失败');
}
$('war-prep-refresh').onclick=()=>showWarPreparation();
$('war-prep-retry').onclick=async()=>{
  if(await confirmBox('重试备战区转入','将重试冲突记录，已有目标角色不会被覆盖。','重试')) await showWarPreparation(true);
};

/* ============================ 同盟管理 ============================ */
let unionsState = { unions: [], players: [] };
const UNION_ROLE = { leader: '盟主', vice: '副盟主', member: '成员' };
const fmtSec = (s) => {
  const n = Number(s || 0); if (!n) return '—';
  const d = new Date(n * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

async function loadUnions() {
  const r = await api('/api/unions');
  if (!r || !r.ok) { toast('加载同盟失败：' + ((r && r.error) || '未知错误'), true); return; }
  unionsState = { unions: r.unions || [], players: r.players || [] };
  const players = unionsState.players;
  const sel = $('un-leader');
  const cur = sel.value;
  sel.innerHTML = players.length
    ? players.map((p) => `<option value="${esc(p.userid)}">${esc(p.name || '无名')}（${esc(p.userid)} · 服${esc(p.serverId)}${p.unionId ? ' · 已在盟' : ''}）</option>`).join('')
    : '<option value="">暂无角色</option>';
  if (cur && players.some((p) => String(p.userid) === cur)) sel.value = cur;
  renderUnions();
  renderFreePlayers();
}

function renderUnions() {
  const box = $('union-list');
  const list = unionsState.unions;
  if (!list.length) {
    box.innerHTML = `<div class="card"><div class="card-head"><h2>同盟列表</h2></div><div class="card-body"><div class="empty"><div class="ei">⚑</div><div>暂无同盟，先在上方创建</div></div></div></div>`;
    return;
  }
  box.innerHTML = list.map((u) => {
    const members = u.members || [];
    const apps = u.applications || [];
    const logs = u.logs || [];
    return `<div class="card" data-union="${esc(u.id)}">
      <div class="card-head">
        <h2>⚑ ${esc(u.name)} <span class="mono dim">#${esc(u.id)}</span></h2>
        <p>服 ${esc(u.serverId)} · Lv.${esc(u.level)}（经验 ${esc(u.exp)}）· 成员 ${esc(u.memberCount)}/${esc(u.maxMember)} · 盟主 ${esc(u.leaderName || '—')}（${esc(u.leaderUid)}）· 州 ${esc(u.region)} / 郡 ${esc(u.junxian)}</p>
        <div class="spacer"></div>
        <span class="tag ${u.autoJoin ? 'ok' : 'warn'}">${u.autoJoin ? '自动通过' : '需审批'}</span>
        <button class="btn sm" data-act="auto">${u.autoJoin ? '改为需审批' : '改为自动通过'}</button>
        <button class="btn sm danger" data-act="dissolve">解散</button>
      </div>
      <div class="card-body">
        <div class="hint" style="margin-bottom:6px">同盟公告</div>
        <div class="row-flex" style="align-items:flex-start;margin-bottom:14px">
          <textarea class="un-notice" maxlength="300" style="flex:1;min-width:240px" placeholder="暂无公告">${esc(u.notice || '')}</textarea>
          <button class="btn sm primary" data-act="notice">保存公告</button>
        </div>
        ${apps.length ? `<div class="hint" style="margin-bottom:6px">待审批申请（${apps.length}）</div>
        <table style="margin-bottom:14px"><thead><tr><th>userid</th><th>名字</th><th>申请时间</th><th>操作</th></tr></thead><tbody>
          ${apps.map((a) => `<tr><td class="mono">${esc(a.uid)}</td><td>${esc(a.name || '—')}</td><td class="dim">${fmtSec(a.time)}</td>
            <td><button class="btn sm primary" data-act="approve" data-uid="${esc(a.uid)}">通过</button>
                <button class="btn sm" data-act="reject" data-uid="${esc(a.uid)}">拒绝</button></td></tr>`).join('')}
        </tbody></table>` : ''}
        <div class="hint" style="margin-bottom:6px">成员列表（${members.length}）</div>
        <table style="margin-bottom:14px"><thead><tr><th>userid</th><th>名字</th><th>官职</th><th>势力值</th><th>贡献</th><th>加入时间</th><th>操作</th></tr></thead><tbody>
          ${members.length ? members.map((m) => `<tr><td class="mono">${esc(m.userid)}</td><td>${esc(m.name || '—')}</td>
            <td><span class="tag ${m.role === 'leader' ? 'info' : m.role === 'vice' ? 'ok' : 'mute'}">${UNION_ROLE[m.role] || esc(m.role)}</span></td>
            <td>${esc(m.power)}</td><td>${esc(m.score)}</td><td class="dim">${fmtSec(m.joinTime)}</td>
            <td>${m.role === 'leader' ? '<span class="dim">—</span>' : `<button class="btn sm" data-act="leader" data-uid="${esc(m.userid)}">设为盟主</button> <button class="btn sm danger" data-act="kick" data-uid="${esc(m.userid)}">移出</button>`}</td></tr>`).join('')
            : '<tr><td colspan="7" class="dim">暂无成员</td></tr>'}
        </tbody></table>
        <div class="row-flex">
          <input type="number" class="un-join-uid" placeholder="userid" style="width:130px">
          <button class="btn sm primary" data-act="join">直接拉入同盟</button>
        </div>
        ${logs.length ? `<pre class="code" style="max-height:140px;margin-top:12px;white-space:pre-wrap">${esc(logs.slice(0, 8).map((l) => `[${fmtSec(l.time)}] ${l.text}`).join('\n'))}</pre>` : ''}
      </div>
    </div>`;
  }).join('');
}

function renderFreePlayers() {
  const free = unionsState.players.filter((p) => !p.unionId);
  const list = unionsState.unions;
  const tbody = $('un-free');
  if (!free.length) { tbody.innerHTML = `<tr><td colspan="5" class="dim">所有角色都已加入同盟</td></tr>`; return; }
  tbody.innerHTML = free.map((p) => {
    const x = Math.floor(Number(p.cityWid) / 10000), y = Number(p.cityWid) % 10000;
    return `<tr><td class="mono">${esc(p.userid)}</td><td>${esc(p.serverId)}</td><td>${esc(p.name || '—')}</td>
      <td class="mono dim">${p.cityWid ? `(${x},${y})` : '—'}</td>
      <td>${list.length ? `<div class="row-flex"><select class="un-target" style="width:auto;min-width:150px">${list.map((u) => `<option value="${esc(u.id)}">${esc(u.name)} #${esc(u.id)}</option>`).join('')}</select>
        <button class="btn sm" data-free="${esc(p.userid)}">加入</button></div>` : '<span class="dim">请先创建同盟</span>'}</td></tr>`;
  }).join('');
}

$('un-create').onclick = async () => {
  const name = $('un-name').value.trim();
  const leaderUid = Number($('un-leader').value);
  if (!name) { toast('请填写同盟名称', true); return; }
  if (!leaderUid) { toast('请选择盟主角色', true); return; }
  const body = { name, leaderUid, serverId: Number($('un-sid').value) || 1, maxMember: Number($('un-max').value) || 360, autoJoin: $('un-auto').value === '1', notice: $('un-notice').value };
  const r = await postJson('/api/unions', body);
  $('un-msg').textContent = r.ok ? `已创建「${r.union.name}」#${r.union.id}` : ('失败：' + r.error);
  $('un-msg').className = 'cfg-msg ' + (r.ok ? 'ok' : 'err');
  if (r.ok) { toast(`已创建同盟「${r.union.name}」`); $('un-name').value = ''; $('un-notice').value = ''; loadUnions(); } else toast('创建失败：' + r.error, true);
};
$('un-reload').onclick = () => loadUnions();

$('union-list').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-act]'); if (!b) return;
  const card = b.closest('[data-union]'); if (!card) return;
  const id = card.dataset.union;
  const act = b.dataset.act;
  const uid = b.dataset.uid;
  const u = unionsState.unions.find((x) => String(x.id) === String(id));
  const base = `/api/unions/${encodeURIComponent(id)}`;
  let r;
  if (act === 'auto') {
    r = await postJson(base + '/auto-join', { autoJoin: !(u && u.autoJoin) });
  } else if (act === 'notice') {
    const ta = card.querySelector('.un-notice');
    r = await postJson(base + '/notice', { notice: ta ? ta.value : '' });
  } else if (act === 'dissolve') {
    const ok = await confirmBox('解散同盟？', `将解散 <b>${esc(u ? u.name : id)}</b>（#${esc(id)}），所有成员恢复在野，不可撤销。`, '确认解散');
    if (!ok) return;
    r = await postJson(base + '/dissolve', {});
  } else if (act === 'approve' || act === 'reject') {
    r = await postJson(`${base}/${act}`, { userid: Number(uid) });
  } else if (act === 'kick') {
    const ok = await confirmBox('移出成员？', `将把 <b class="mono">${esc(uid)}</b> 移出同盟 <b>${esc(u ? u.name : id)}</b>。`, '确认移出');
    if (!ok) return;
    r = await postJson(base + '/kick', { userid: Number(uid) });
  } else if (act === 'leader') {
    const ok = await confirmBox('转让盟主？', `将把同盟 <b>${esc(u ? u.name : id)}</b> 的盟主改为 <b class="mono">${esc(uid)}</b>。`, '确认转让');
    if (!ok) return;
    r = await postJson(base + '/leader', { userid: Number(uid) });
  } else if (act === 'join') {
    const inp = card.querySelector('.un-join-uid');
    const v = Number(inp && inp.value);
    if (!v) { toast('请填写要拉入的 userid', true); return; }
    r = await postJson(base + '/join', { userid: v });
  }
  if (!r) return;
  if (r.ok) { toast('操作成功'); loadUnions(); } else toast('失败：' + (r.error || '未知错误'), true);
});

$('un-free').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-free]'); if (!b) return;
  const uid = Number(b.dataset.free);
  const sel = b.parentElement.querySelector('.un-target');
  const id = sel && sel.value;
  if (!id) { toast('请选择目标同盟', true); return; }
  const r = await postJson(`/api/unions/${encodeURIComponent(id)}/join`, { userid: uid });
  if (r.ok) { toast('已加入同盟'); loadUnions(); } else toast('失败：' + (r.error || '未知错误'), true);
});

/* ============================ TCP 测试台 ============================ */
$('tcp-quick').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-cmd]'); if (!b) return;
  $('tcp-cmd').value = b.dataset.cmd; $('tcp-payload').value = b.dataset.p;
  if (b.dataset.port) $('tcp-port').value = b.dataset.port;
  tcpSend();
});
$('tcp-send').onclick = tcpSend;
async function tcpSend() {
  const out = $('tcp-out'); out.textContent = '发送中…';
  const body = { port: Number($('tcp-port').value), cmd: Number($('tcp-cmd').value), serverId: Number($('tcp-sid').value || 0), seq: Number($('tcp-seq').value || 1), payload: $('tcp-payload').value, wait: Number($('tcp-wait').value || 1200), auth: window.__lastToken || '' };
  const r = await postJson('/api/tcp/send', body);
  if (!r.ok) { out.textContent = '失败：' + (r.error || '未知错误'); return; }
  const lines = [`→ ${r.sent.port} cmd=${r.sent.cmd} (${r.sent.cmdName}) server_id=${r.sent.serverId}`, `  载荷 ${r.sent.payload}`, `← 收到 ${r.frames.length} 帧`];
  for (const f of r.frames) { lines.push(`  [${f.cmd}] ${f.cmdName} seq=${f.seq} ${f.bytes}B`); lines.push('    ' + String(f.payload || '').replace(/\n/g, ' ').slice(0, 400)); }
  out.textContent = lines.join('\n');
}

/* ============================ 客户端日志 ============================ */
async function loadClientLogs() {
  const r = await api('/api/client-logs');
  const logs = r.logs || [];
  if (!logs.length) { $('cl-list').innerHTML = `<tr><td colspan="3" class="dim">暂无上传的日志</td></tr>`; return; }
  $('cl-list').innerHTML = logs.slice(0, 50).map((l) => `<tr><td class="mono">${esc(l.file)}</td><td>${fmtSize(l.bytes)}</td><td>${fmtTime(l.mtime)}</td></tr>`).join('');
  if (r.dir) $('cl-upload-url').textContent = r.dir;
}
$('cl-reload').onclick = () => loadClientLogs();

/* ============================ 客户端下载 ============================ */
$('dl-open').onclick = () => window.open('https://xiaoxiangjia.icu/download/', '_blank');

/* 全局搜索与配置检索 */
$('cfg-search').addEventListener('input', () => {
  const q = $('cfg-search').value.trim().toLowerCase();
  $$('.cfg-item', $('cfg-menu')).forEach(n => { n.hidden = !n.textContent.toLowerCase().includes(q); });
  $$('.cfg-group', $('cfg-menu')).forEach(g => {
    let n = g.nextElementSibling, visible = false;
    while (n && !n.classList.contains('cfg-group')) {
      if (n.classList.contains('cfg-item') && !n.hidden) visible = true;
      n = n.nextElementSibling;
    }
    g.hidden = !visible;
  });
});
let commandChars = [], commandOptions = [], commandIndex = 0, commandRequest = 0;
function renderCommand() {
  const q = $('command-input').value.trim().toLowerCase();
  const views = Object.entries(VIEW_META).filter(([key,meta]) => !q || [key,...meta].join(' ').toLowerCase().includes(q))
    .map(([key,meta]) => ({label:meta[0], detail:'功能 · ' + meta[1], view:key}));
  const chars = q ? commandChars.filter(c => [c.name,c.userid,c.serverId].join(' ').toLowerCase().includes(q))
    .slice(0,15).map(c => ({label:c.name || '未命名', detail:`角色 · ${c.userid} · 区服 ${c.serverId}`, uid:c.userid, sid:c.serverId})) : [];
  commandOptions = [...views,...chars];
  commandIndex = Math.max(0,Math.min(commandIndex,commandOptions.length-1));
  $('command-results').innerHTML = commandOptions.length ? commandOptions.map((o,i) =>
    `<button class="command-option ${i === commandIndex ? 'selected' : ''}" data-index="${i}"><b>${esc(o.label)}</b><small>${esc(o.detail)}</small></button>`).join('')
    : '<div class="dim" style="padding:14px">没有匹配的功能或角色</div>';
}
async function openCommand() {
  const d = $('command-dialog');
  if (d.open) return;
  $('command-input').value = ''; commandIndex = 0; commandChars = [];
  renderCommand(); d.showModal(); $('command-input').focus();
  const request = ++commandRequest;
  try {
    const chars = await fetchCharacterSummary();
    if (request === commandRequest && d.open) { commandChars = chars; renderCommand(); }
  } catch (_) { /* 功能搜索仍可使用 */ }
}
async function chooseCommand(i) {
  const o = commandOptions[i]; if (!o) return;
  $('command-dialog').close();
  if (o.uid != null) {
    worldSelection = String(o.uid);
    $('world-server').value = '';
    if (!await switchView('world')) worldSelection = '';
  } else await switchView(o.view);
}
$('global-search').onclick = openCommand;
$('command-close').onclick = () => $('command-dialog').close();
$('command-input').addEventListener('input', () => { commandIndex = 0; renderCommand(); });
$('command-input').addEventListener('keydown', ev => {
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    commandIndex = Math.max(0,Math.min(commandOptions.length-1,commandIndex+(ev.key === 'ArrowDown' ? 1 : -1)));
    renderCommand(); $('command-results').querySelector('.selected')?.scrollIntoView({block:'nearest'});
  } else if (ev.key === 'Enter') { ev.preventDefault(); chooseCommand(commandIndex); }
});
$('command-results').onclick = ev => {
  const b = ev.target.closest('[data-index]'); if (b) chooseCommand(Number(b.dataset.index));
};
document.addEventListener('keydown', ev => {
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') { ev.preventDefault(); openCommand(); }
  if (ev.key === 'Escape') {
    document.querySelector('.app').classList.remove('nav-open');
    if ($('modal-mask').classList.contains('show')) $('modal-cancel').click();
  }
});
window.addEventListener('beforeunload', ev => {
  if (cfgDirty) { ev.preventDefault(); ev.returnValue = ''; }
});

/* ============================ 备战区与定时合服 ============================ */
let prepData = {players:[], batches:[]}, prepServers = [];
const checkedIds = id => $$('#' + id + ' input:checked').map(e => Number(e.value));
function checkServers(id, list) {
  const old = new Set(checkedIds(id));
  $(id).innerHTML = list.map(s => `<label><input type="checkbox" value="${s.id}" ${old.has(s.id)?'checked':''}> ${esc(s.name)} · ${esc(s.status)}</label>`).join('') || '<span class="hint">暂无匹配区服</span>';
}
function localDateInput(date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
}
const inputSeconds = id => $(id).value ? Math.floor(new Date($(id).value).getTime()/1000) : 0;
const displaySeconds = t => new Date(t*1000).toLocaleString();
async function seasonAdminPost(path, body) {
  return api('/api/' + path, {method:'POST', headers:{'Content-Type':'application/json','X-Agent-Request':'1'}, body:JSON.stringify(body)});
}
function prepTargets() {
  checkServers('prep-targets', prepServers.filter(s => s.season === $('prep-season').value && s.status === 'maintenance'));
}
async function loadPreparation() {
  const [d,s] = await Promise.all([api('/api/season-preparation'), api('/api/servers')]);
  if (!d.ok || !s.ok) { $('prep-message').textContent = d.error || s.error; return; }
  prepData = d; prepServers = s.servers || [];
  const previous = $('prep-source').value;
  $('prep-source').innerHTML = prepServers.filter(s => s.status === 'maintenance').map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('') || '<option value="">暂无维护区服</option>';
  if ([...$('prep-source').options].some(o => o.value === previous)) $('prep-source').value = previous;
  prepTargets();
  $('prep-batches').innerHTML = d.batches.map(b => `<p><b>${esc(b.name)}</b> · ${esc(b.season)} · ${esc(({open:'报名中',locked:'已分服',released:'已转入'})[b.state] || b.state)} · 截止 ${displaySeconds(b.deadline)}
    ${b.state==='open'? `<button class="btn sm" data-prep-lock="${esc(b.id)}">锁定并分服</button>`:b.state==='locked'? `<button class="btn sm" data-prep-release="${esc(b.id)}">执行转入 / 重试</button>`:''}</p>`).join('') || '<p class="hint">暂无批次</p>';
  const options = d.batches.filter(b => b.state === 'open').map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  const labels = {ready:'待报名',enrolled:'已报名',locked:'已锁定',transferred:'已转入'};
  $('prep-players').innerHTML = d.players.map((p,i) => `<tr><td>${esc(p.name)} · ${p.uid}</td><td>${p.sourceId}</td><td>${esc(p.teamName || '无')}</td>
    <td>${esc(labels[p.state] || p.state)}</td><td>${p.targetId || '—'}</td><td>${p.state==='ready' && options?
      `<select id="prep-batch-${i}">${options}</select> <button class="btn sm" data-prep-enroll="${i}" data-mode="solo">个人</button>
       ${p.team && [p.leaderUid,p.viceUid].includes(p.uid)?`<button class="btn sm" data-prep-enroll="${i}" data-mode="team">同盟</button>`:''}`:
      p.state==='enrolled'? `<button class="btn sm" data-prep-cancel="${i}">取消报名</button>`:''}</td></tr>`).join('') || '<tr><td colspan="6">暂无备战角色</td></tr>';
}
async function prepAction(action, body) {
  const r = await seasonAdminPost('season-preparation/' + action, body);
  $('prep-message').textContent = r.ok ? '操作完成' : r.error;
  if (r.ok) await loadPreparation();
}
$('prep-season').onchange = prepTargets;
$('prep-refresh').onclick = loadPreparation;
$('prep-stage').onclick = async () => {
  const sid = Number($('prep-source').value);
  if (sid && await confirmBox('导入来源角色？','将保存该区服角色的继承档案。','导入')) await prepAction('stage',{sid});
};
$('prep-create').onclick = async () => {
  const body={name:$('prep-name').value,season:$('prep-season').value,deadline:inputSeconds('prep-deadline'),targets:checkedIds('prep-targets')};
  if (!body.deadline || !body.targets.length) { $('prep-message').textContent='请选择目标区服和截止时间'; return; }
  await prepAction('createBatch',body);
};
$('prep-manual').ontoggle = () => { if ($('prep-manual').open) loadSettlement(); };
$('content').addEventListener('click',async e => {
  const b=e.target.closest('button'); if (!b) return;
  if (b.dataset.prepLock && await confirmBox('锁定报名？','将分配目标区服。','锁定')) return prepAction('lock',{batchId:b.dataset.prepLock});
  if (b.dataset.prepRelease && await confirmBox('确认转入？','将角色和同盟写入目标区服，保留来源档案。','转入')) return prepAction('release',{batchId:b.dataset.prepRelease});
  if (b.dataset.prepEnroll !== undefined) {
    const i=Number(b.dataset.prepEnroll),p=prepData.players[i];
    return prepAction('enroll',{key:p.key,batchId:$('prep-batch-'+i).value,mode:b.dataset.mode,actorUid:p.uid});
  }
  if (b.dataset.prepCancel !== undefined) {
    const p=prepData.players[Number(b.dataset.prepCancel)];
    return prepAction('cancel',{key:p.key,batchId:p.batchId,mode:p.registrationGroup?'team':'solo',actorUid:p.registrationGroup?p.leaderUid:p.uid});
  }
});
$('prep-deadline').value = localDateInput(new Date(Date.now()+86400000));

async function loadMerge() {
  const [s,d] = await Promise.all([api('/api/servers'), api('/api/season-merge')]);
  if (!s.ok || !d.ok) { $('merge-message').textContent=s.error || d.error; return; }
  checkServers('merge-sources',(s.servers || []).filter(x => (x.season || 's1')==='s1'));
  checkServers('merge-targets',(s.servers || []).filter(x => x.season==='s2' && x.status==='maintenance'));
  const labels={scheduled:'等待结算',settling:'结算中',waitingMerge:'等待合服',merging:'合服中',waitingLaunch:'等待开服',launching:'开服中',completed:'已完成',blocked:'已暂停',cancelled:'已取消'};
  $('merge-plans').innerHTML=d.plans.map(p=>`<p><b>${esc(p.name)}</b> · ${esc(labels[p.state] || p.state)}<br>
    来源 ${p.sources.join(', ')} → 目标 ${p.targetName?esc(p.targetName):p.targets.length?p.targets.join(', '):'合服时自动创建 S2'}<br>
    结算 ${displaySeconds(p.settleAt)} · 合服 ${displaySeconds(p.mergeAt)} · 开服 ${displaySeconds(p.launchAt)}
    ${p.error? `<br>暂停原因 ${esc(p.error)}`:''}
    ${p.state==='scheduled'? `<button class="btn sm" data-merge-action="cancel" data-id="${esc(p.id)}">取消计划</button>`:p.state==='blocked'? `<button class="btn sm" data-merge-action="retry" data-id="${esc(p.id)}">修复后重试</button>`:''}</p>`).join('') || '<p class="hint">暂无计划</p>';
}
function mergeForm() {
  return {name:$('merge-name').value,targetName:$('merge-target-name').value,sources:checkedIds('merge-sources'),targets:checkedIds('merge-targets'),
    settleAt:inputSeconds('merge-settle'),mergeAt:inputSeconds('merge-time'),launchAt:inputSeconds('merge-launch')};
}
async function mergeSubmit(action,body) {
  const r=await seasonAdminPost('season-merge/'+action,body);
  $('merge-message').textContent=r.ok ? (action==='validate'?'预检通过':'操作完成') : r.error;
  if (r.ok && action!=='validate') await loadMerge();
}
$('merge-check').onclick=()=>mergeSubmit('validate',mergeForm());
$('merge-create').onclick=async()=>{
  const body=mergeForm();
  if(await confirmBox('启用定时合服？','结算时来源服继续开放，合服时关闭来源服并转入 S2，开服时自动开放。','启用')) await mergeSubmit('create',body);
};
$('merge-refresh').onclick=loadMerge;
$('merge-plans').onclick=async e=>{
  const b=e.target.closest('[data-merge-action]');if(!b)return;
  if(await confirmBox('确认操作？','请确认计划状态和操作内容。','确认')) await mergeSubmit(b.dataset.mergeAction,{id:b.dataset.id});
};
const mergeDefaultTime = Date.now()+3600000;
$('merge-settle').value=localDateInput(new Date(mergeDefaultTime));
$('merge-time').value=localDateInput(new Date(mergeDefaultTime+3600000));
$('merge-launch').value=localDateInput(new Date(mergeDefaultTime+7200000));

/* ============================ 启动 ============================ */
async function boot() {
  const initial = location.hash.slice(1);
  await switchView(VIEW_META[initial] || initial === 'settlement' ? initial : 'overview', {history:false});
  await refreshStats();
  setInterval(refreshStats, 5000);
  logConnect();
  pushEvent('管理台已连接');
}

/* 推广归属与分成 */
let affOffset = 0, affReport = null;
const affMoney = cents => '￥' + (Number(cents || 0) / 100).toLocaleString('zh-CN', {minimumFractionDigits:2, maximumFractionDigits:2});
const affDate = ms => new Date(ms).toLocaleString('zh-CN', { hour12:false });
async function affPost(url, body) {
  return api(url, { method:'POST', headers:{'Content-Type':'application/json','X-Agent-Request':'1'}, body:JSON.stringify(body) });
}
function affMessage(s, bad = false) {
  $('aff-message').textContent = s;
  $('aff-message').style.color = bad ? '#ff9696' : '#72dfbc';
}
async function loadAffiliates() {
  const result = await api('/api/agents?offset=' + affOffset);
  if (!result.ok) { affMessage(result.error || '读取失败', true); return; }
  affReport = result.data;
  const link = $('aff-portal');
  link.href = result.portalUrl || (location.protocol + '//' + location.hostname + ':11752/agent-portal');
  const agents = affReport.agents;
  $('aff-agents').innerHTML = agents.map(a => '<tr><td>' + esc(a.name) + '</td><td>' + esc(a.username) +
    '</td><td><code>' + esc(a.inviteCode) + '</code> <button type="button" data-aff-copy="' + esc(a.inviteCode) + '">复制</button></td><td>' + a.rate + '%</td><td>' + a.registrations +
    '</td><td>' + affMoney(a.verified.amount) + '</td><td>' + affMoney(a.verified.commission) + '</td><td>' +
    affMoney(a.simulation.amount) + ' / ' + affMoney(a.simulation.commission) + '</td><td>' +
    (a.enabled ? '启用' : '停用') + '</td><td><button type="button" data-aff-edit="' + esc(a.id) + '">编辑</button></td></tr>').join('') || '<tr><td colspan="10">暂无代理</td></tr>';
  const names = new Map(agents.map(a => [a.id, a.name]));
  $('aff-orders').innerHTML = affReport.orders.map(o => '<tr><td>' + esc(affDate(o.createdAt)) + '</td><td>' +
    esc(names.get(o.agentId) || '未归属') + '</td><td>' + esc(o.accountId) + '</td><td>' + esc(o.orderSn) +
    '</td><td>' + (o.source === 'verified' ? '签名确认' : '模拟') + '</td><td>' + affMoney(o.amount) +
    '</td><td>' + o.bps / 100 + '%</td><td>' + affMoney(o.commission) + '</td></tr>').join('') || '<tr><td colspan="8">暂无订单</td></tr>';
  $('aff-page').textContent = '第 ' + (Math.floor(affOffset / 50) + 1) + ' 页，共 ' + affReport.totalOrders + ' 单';
  $('aff-prev').disabled = affOffset === 0;
  $('aff-next').disabled = affOffset + 50 >= affReport.totalOrders;
}
$('aff-create').onsubmit = async ev => {
  ev.preventDefault();
  const f = ev.currentTarget, b = Object.fromEntries(new FormData(f));
  const result = await affPost('/api/agents', b);
  if (!result.ok) return affMessage(result.error, true);
  const inviteCode = result.data && result.data.inviteCode;
  f.reset(); affMessage(inviteCode ? '代理已创建，邀请码 ' + inviteCode + ' 已生效，可在列表中复制并下发。' : '代理已创建。'); affOffset = 0; await loadAffiliates();
};
$('aff-agents').onclick = async ev => {
  const copy = ev.target.closest('[data-aff-copy]');
  if (copy) {
    const code = copy.dataset.affCopy || '';
    try {
      await navigator.clipboard.writeText(code);
      affMessage('邀请码 ' + code + ' 已复制，可下发给代理。');
    } catch (_) {
      affMessage('请手动复制并下发邀请码：' + code);
    }
    return;
  }
  const b = ev.target.closest('[data-aff-edit]'); if (!b || !affReport) return;
  const a = affReport.agents.find(x => x.id === b.dataset.affEdit); if (!a) return;
  const f = $('aff-edit'); f.elements.id.value = a.id; f.elements.name.value = a.name;
  f.elements.rate.value = a.rate; f.elements.enabled.value = String(a.enabled); f.elements.password.value = '';
  f.elements.inviteCode.value = a.inviteCode;
  f.hidden = false; f.scrollIntoView({block:'nearest'});
};
$('aff-cancel').onclick = () => { $('aff-edit').hidden = true; $('aff-edit').reset(); };
$('aff-edit').onsubmit = async ev => {
  ev.preventDefault(); const f = ev.currentTarget, b = Object.fromEntries(new FormData(f));
  const id = b.id; delete b.id; b.enabled = b.enabled === 'true';
  const result = await affPost('/api/agents/' + encodeURIComponent(id), b);
  if (!result.ok) return affMessage(result.error, true);
  f.hidden = true; f.reset(); affMessage('代理设置已保存。'); await loadAffiliates();
};
$('aff-prev').onclick = () => { affOffset = Math.max(0, affOffset - 50); loadAffiliates(); };
$('aff-next').onclick = () => { affOffset += 50; loadAffiliates(); };
$('aff-refresh').onclick = () => loadAffiliates();

/* 累计经营数据 */
let financeLoading = false;
async function refreshFinance() {
  if (financeLoading) return;
  financeLoading = true;
  try {
    const r = await api('/api/finance/overview');
    if (!r.ok || !r.data) {
      for (const id of ['finance-revenue','finance-commission','finance-turnover']) $(id).textContent = '—';
      $('finance-updated').textContent = '数据获取失败';
      $('finance-note').textContent = '经营数据暂时无法获取，请稍后刷新。';
      return;
    }
    const d = r.data;
    $('finance-revenue').textContent = affMoney(d.revenue);
    $('finance-commission').textContent = affMoney(d.commission);
    $('finance-turnover').textContent = affMoney(d.turnover);
    $('finance-updated').textContent = '更新于 ' + new Date().toLocaleTimeString('zh-CN', {hour12:false});
    $('finance-note').textContent = '推广账本累计 · 确认订单 ' + d.confirmedOrders + ' 单 · 模拟充值 ' +
      affMoney(d.simulatedAmount) + '（' + d.simulatedOrders + ' 单）单独统计。收益未扣渠道费用及退款。';
  } finally { financeLoading = false; }
}
$('finance-refresh').onclick = refreshFinance;
refreshFinance();
setInterval(() => { if (!document.hidden && currentView === 'overview') refreshFinance(); }, 30000);

boot();
