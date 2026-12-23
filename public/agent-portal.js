'use strict';
const el = id => document.getElementById(id);
const money = n => '￥' + (Number(n || 0) / 100).toFixed(2);
let offset = 0;
async function call(path, body) {
  try {
    const opts = body === undefined ? {} : { method:'POST', headers:{'Content-Type':'application/json','X-Agent-Request':'1'}, body:JSON.stringify(body) };
    const r = await fetch('/api/agent-portal/' + path, opts);
    const d = await r.json(); return { ...d, status:r.status };
  } catch (_) { return { ok:false, error:'连接失败，请稍后重试' }; }
}
function loginView() { el('login').hidden = false; el('dashboard').hidden = true; }
function cell(row, value) { const td = document.createElement('td'); td.textContent = value; row.appendChild(td); }
async function load() {
  const r = await call('me?offset=' + offset);
  if (!r.ok) {
    if (r.status === 401) loginView();
    else el('notice').textContent = r.error || '读取失败';
    return;
  }
  const a = r.data.agents[0]; if (!a) return loginView();
  el('notice').textContent = ''; el('login').hidden = true; el('dashboard').hidden = false;
  const fields = { 'agent-name':a.name, invite:a.inviteCode, rate:a.rate + '%', registrations:a.registrations,
    amount:money(a.verified.amount), commission:money(a.verified.commission),
    'sim-amount':money(a.simulation.amount), 'sim-commission':money(a.simulation.commission) };
  for (const [id,v] of Object.entries(fields)) el(id).textContent = v;
  const tbody = el('orders'); tbody.replaceChildren();
  for (const o of r.data.orders) {
    const tr = document.createElement('tr');
    for (const v of [new Date(o.createdAt).toLocaleString('zh-CN'), o.accountId, o.orderSn,
      o.source === 'verified' ? '签名确认' : '模拟', money(o.amount), o.bps / 100 + '%', money(o.commission)]) cell(tr, v);
    tbody.appendChild(tr);
  }
  if (!r.data.orders.length) { const tr = document.createElement('tr'); cell(tr, '暂无充值明细'); tbody.appendChild(tr); }
  el('page').textContent = '第 ' + (Math.floor(offset / 50) + 1) + ' 页 / ' + r.data.totalOrders + ' 单';
  el('prev').disabled = offset === 0; el('next').disabled = offset + 50 >= r.data.totalOrders;
}
el('login').onsubmit = async e => {
  e.preventDefault(); const f = e.currentTarget;
  const r = await call('login', Object.fromEntries(new FormData(f)));
  if (!r.ok) { el('notice').textContent = r.error || '登录失败'; return; }
  f.reset(); offset = 0; await load();
};
el('logout').onclick = async () => {
  const r = await call('logout', {});
  if (!r.ok) { el('notice').textContent = r.error || '退出失败'; return; }
  loginView(); el('notice').textContent = '已退出登录';
};
el('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(el('invite').textContent); el('notice').textContent = '邀请码已复制'; }
  catch (_) { el('notice').textContent = '邀请码：' + el('invite').textContent; }
};
el('prev').onclick = () => { offset = Math.max(0, offset - 50); load(); };
el('next').onclick = () => { offset += 50; load(); };
el('refresh').onclick = load;
load();
