'use strict';
/* 区服管理控制台 */

const $ = (id) => document.getElementById(id);

const state = {
  servers: [],
  stats: { total: 0, open: 0, maintenance: 0, nextId: 3209 },
  filter: 'all',
  query: '',
  editing: null, // 编辑中的区服 id，null = 新建
  deleting: null,
};

const STATUS_TEXT = { smooth: '流畅', busy: '繁忙', maintenance: '维护中' };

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
  t._h = setTimeout(() => (t.className = 'toast'), 2400);
}

function fmtTime(sec) {
  if (!sec) return '-';
  const d = new Date(sec * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/* ---------------- 数据 ---------------- */
async function load() {
  const r = await fetch('/api/servers').then((x) => x.json());
  state.servers = r.servers || [];
  state.stats = r.stats || state.stats;
  render();
}

function visible() {
  const q = state.query.trim().toLowerCase();
  return state.servers.filter((s) => {
    if (state.filter === 'open' && s.status === 'maintenance') return false;
    if (state.filter === 'maintenance' && s.status !== 'maintenance') return false;
    if (!q) return true;
    return String(s.id).includes(q) || s.name.toLowerCase().includes(q) || (s.note || '').toLowerCase().includes(q);
  });
}

function render() {
  const list = visible();
  const tbody = $('rows');

  tbody.innerHTML = list
    .map(
      (s) => `
    <tr data-id="${s.id}">
      <td class="mono">${s.id}</td>
      <td>
        <div class="srv-name">${esc(s.name)}</div>
        ${s.status === 'maintenance' ? '<div class="srv-sub">客户端选服会被拒绝</div>' : ''}
      </td>
      <td><span class="badge ${s.status}"><i></i>${STATUS_TEXT[s.status] || s.status}</span></td>
      <td class="mono dim">${fmtTime(s.openTime)}</td>
      <td class="dim">${esc(s.note || '-')}</td>
      <td class="ops">
        <button class="link-btn" data-act="edit">编辑</button>
        <button class="link-btn" data-act="toggle">${s.status === 'maintenance' ? '开服' : '停服'}</button>
        <button class="link-btn danger" data-act="del">删除</button>
      </td>
    </tr>`
    )
    .join('');

  $('empty').style.display = list.length ? 'none' : 'block';
  $('empty').querySelector('h3').textContent = state.servers.length ? '没有匹配的区服' : '还没有区服';

  $('s-total').textContent = state.stats.total;
  $('s-open').textContent = state.stats.open;
  $('s-maint').textContent = state.stats.maintenance;
}

/* ---------------- 弹窗 ---------------- */
function openModal(server) {
  state.editing = server ? server.id : null;
  $('m-title').textContent = server ? '编辑区服' : '新建区服';
  $('f-name').value = server ? server.name : '';
  $('f-id').value = server ? server.id : '';
  $('f-id').disabled = !!server; // ID 建好不给改，避免客户端引用错乱
  $('f-id').placeholder = '自动分配（下一个 ' + state.stats.nextId + '）';
  $('f-status').value = server ? server.status : 'smooth';
  $('f-note').value = server ? server.note || '' : '';
  $('m-err').style.display = 'none';
  $('modal').classList.add('show');
  setTimeout(() => $('f-name').focus(), 60);
}

function closeModal() {
  $('modal').classList.remove('show');
  state.editing = null;
}

async function save() {
  const name = $('f-name').value.trim();
  const idRaw = $('f-id').value.trim();
  const body = {
    name,
    status: $('f-status').value,
    note: $('f-note').value.trim(),
  };
  if (!state.editing && idRaw) body.id = Number(idRaw);

  if (!name) return showErr('请填写区服名称');

  const url = state.editing ? `/api/servers/${state.editing}` : '/api/servers';
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!j.ok) return showErr(j.error || '保存失败');

  closeModal();
  await load();
  toast(state.editing ? '已保存' : `区服「${j.server.name}」已创建，ID ${j.server.id}`);
}

function showErr(msg) {
  $('m-err').textContent = msg;
  $('m-err').style.display = 'block';
}

/* ---------------- 删除 ---------------- */
function askDelete(server) {
  state.deleting = server.id;
  $('c-name').textContent = server.name;
  $('c-id').textContent = server.id;
  $('confirm').classList.add('show');
}

async function doDelete() {
  const id = state.deleting;
  if (!id) return;
  const r = await fetch(`/api/servers/${id}`, { method: 'DELETE' });
  const j = await r.json();
  $('confirm').classList.remove('show');
  state.deleting = null;
  if (!j.ok) return toast(j.error || '删除失败', true);
  await load();
  toast('已删除');
}

/* ---------------- 验证下发 ---------------- */
async function verify() {
  const out = $('verify-out');
  out.textContent = '正在连接 22001 发送 99992 …';
  try {
    const r = await fetch('/api/tcp/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ port: 22001, cmd: 99992, serverId: 0, payload: '[]', wait: 700 }),
    }).then((x) => x.json());

    if (!r.ok) {
      out.textContent = '失败：' + (r.error || '未知错误');
      return;
    }
    const list = r.frames.find((f) => f.cmd === 99992);
    const lines = ['客户端连上 22001 会收到：', ''];
    for (const f of r.frames) lines.push(`  ← ${f.cmd} ${f.cmdName}  ${f.payload.slice(0, 160)}`);
    lines.push('');
    if (list && list.parsed) {
      lines.push(`共 ${list.parsed.length} 个区服，逐个展开：`);
      for (const row of list.parsed) {
        lines.push(`  [${row[0]}] ${row[1]}  ${row[3]}  ${fmtTime(row[4])}`);
      }
    }
    out.textContent = lines.join('\n');
  } catch (e) {
    out.textContent = '请求失败：' + e.message;
  }
}

/* ---------------- 事件 ---------------- */
$('btn-new').addEventListener('click', () => openModal(null));
$('m-close').addEventListener('click', closeModal);
$('m-cancel').addEventListener('click', closeModal);
$('m-save').addEventListener('click', save);
$('c-cancel').addEventListener('click', () => {
  $('confirm').classList.remove('show');
  state.deleting = null;
});
$('c-ok').addEventListener('click', doDelete);
$('btn-verify').addEventListener('click', verify);

$('tabs').addEventListener('click', (ev) => {
  const b = ev.target.closest('.tab');
  if (!b) return;
  for (const t of $('tabs').children) t.classList.remove('active');
  b.classList.add('active');
  state.filter = b.dataset.f;
  render();
});

let qt;
$('q').addEventListener('input', (ev) => {
  clearTimeout(qt);
  qt = setTimeout(() => {
    state.query = ev.target.value;
    render();
  }, 150);
});

$('rows').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  const tr = btn.closest('tr');
  const id = Number(tr.dataset.id);
  const server = state.servers.find((s) => s.id === id);
  if (!server) return;

  if (btn.dataset.act === 'edit') return openModal(server);

  if (btn.dataset.act === 'del') return askDelete(server);

  if (btn.dataset.act === 'toggle') {
    const next = server.status === 'maintenance' ? 'smooth' : 'maintenance';
    const r = await fetch(`/api/servers/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: next }),
    }).then((x) => x.json());
    if (!r.ok) return toast(r.error || '操作失败', true);
    await load();
    toast(next === 'maintenance' ? `${server.name} 已停服` : `${server.name} 已开服`);
  }
});

// 回车保存、Esc 关闭
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    closeModal();
    $('confirm').classList.remove('show');
  }
  if (ev.key === 'Enter' && $('modal').classList.contains('show') && document.activeElement.tagName === 'INPUT') {
    save();
  }
});

// 点遮罩关闭
for (const id of ['modal', 'confirm']) {
  $(id).addEventListener('click', (ev) => {
    if (ev.target.id === id) {
      if (id === 'modal') closeModal();
      else {
        $(id).classList.remove('show');
        state.deleting = null;
      }
    }
  });
}

load();
