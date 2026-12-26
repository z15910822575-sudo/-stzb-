'use strict';
/* 后台 CDK 卡密管理：生成兑换码、配置奖励与兑换设置、查看/停用。 */

const $ = (id) => document.getElementById(id);
let lastCodes = [];

const KIND_OPTS = [
  ['hufu', '虎符'],
  ['yufu', '玉符'],
  ['skill', '战法经验'],
  ['reserve', '预备兵'],
  ['resall', '四项资源（各等量）'],
  ['res', '单项资源'],
  ['item', '道具'],
];
const RES_OPTS = [['wood', '木材'], ['stone', '石头'], ['iron', '铁'], ['food', '粮食']];
const STATUS_NAME = { unused: '可用', used: '已有兑换', disabled: '已停用', expired: '已过期' };

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function setStatus(id, text, type) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.className = 'status' + (type ? ' ' + type : '');
}

function timeStr(ts) {
  if (!ts) return '-';
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return '-';
  const p = (n) => (n < 10 ? '0' + n : '' + n);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function kindOptions(selected) {
  return KIND_OPTS.map(([v, n]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${n}</option>`).join('');
}

function resOptions(selected) {
  return RES_OPTS.map(([v, n]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${n}</option>`).join('');
}

function addRewardRow(kind, amount, extra) {
  const box = $('rewardRows');
  const row = document.createElement('div');
  row.className = 'reward-row';
  const k = kind || 'hufu';
  row.innerHTML =
    '<div><label>奖励类型</label><select class="rw-kind">' + kindOptions(k) + '</select></div>' +
    '<div class="rw-param' + (k === 'res' || k === 'item' ? '' : ' hidden') + '"><label>' + (k === 'item' ? '道具 ID' : '资源类型') + '</label>' +
    (k === 'item'
      ? '<input class="rw-item" type="number" min="1" step="1" placeholder="道具 ID" value="' + esc(extra || '') + '">'
      : '<select class="rw-res">' + resOptions(extra || 'wood') + '</select>') + '</div>' +
    '<div><label>数量</label><input class="rw-amount" type="number" min="1" step="1" value="' + esc(amount || '') + '"></div>' +
    '<div><button type="button" class="mini rw-del">删除</button></div>';
  box.appendChild(row);
  const sel = row.querySelector('.rw-kind');
  sel.onchange = function () {
    const param = row.querySelector('.rw-param');
    const old = param.querySelector('select,input');
    const val = old ? old.value : '';
    if (sel.value === 'res' || sel.value === 'item') {
      param.classList.remove('hidden');
      param.innerHTML = '<label>' + (sel.value === 'item' ? '道具 ID' : '资源类型') + '</label>' +
        (sel.value === 'item'
          ? '<input class="rw-item" type="number" min="1" step="1" placeholder="道具 ID" value="' + esc(sel.value === 'item' ? val : '') + '">'
          : '<select class="rw-res">' + resOptions(sel.value === 'res' ? val : 'wood') + '</select>');
    } else {
      param.classList.add('hidden');
      param.innerHTML = '';
    }
  };
  row.querySelector('.rw-del').onclick = function () {
    if (box.querySelectorAll('.reward-row').length <= 1) { alert('至少保留一项奖励'); return; }
    row.remove();
  };
}

function collectRewards() {
  const rows = $('rewardRows').querySelectorAll('.reward-row');
  const rewards = [];
  for (const row of rows) {
    const kind = row.querySelector('.rw-kind').value;
    const amount = Number(row.querySelector('.rw-amount').value);
    const item = { kind, amount };
    if (kind === 'res') item.resKey = row.querySelector('.rw-res').value;
    if (kind === 'item') item.itemId = Number(row.querySelector('.rw-item').value);
    rewards.push(item);
  }
  return rewards;
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch (_) { data = null; }
  if (!res.ok || !data || data.ok === false) {
    throw new Error((data && (data.error || data.msg)) || ('HTTP ' + res.status));
  }
  return data;
}

async function generate() {
  const rewards = collectRewards();
  const payload = {
    count: Number($('count').value),
    expiresDays: Number($('expiresDays').value),
    note: $('note').value,
    rewards,
  };
  const btn = $('generateBtn');
  btn.disabled = true;
  setStatus('genStatus', '生成中…');
  try {
    const data = await api('POST', '/api/cdk/generate', payload);
    lastCodes = data.codes || [];
    $('genResult').textContent = lastCodes.join('\n') + '\n\n【奖励】' + (data.rewardText || '') + '　【数量】' + lastCodes.length;
    $('copyCodes').disabled = !lastCodes.length;
    setStatus('genStatus', `已生成 ${lastCodes.length} 张`, 'ok');
    await loadList();
  } catch (e) {
    setStatus('genStatus', '生成失败：' + e.message, 'err');
  } finally {
    btn.disabled = false;
  }
}

async function copyCodes() {
  if (!lastCodes.length) return;
  const text = lastCodes.join('\n');
  try {
    await navigator.clipboard.writeText(text);
    setStatus('genStatus', '已复制 ' + lastCodes.length + ' 张兑换码', 'ok');
  } catch (_) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); setStatus('genStatus', '已复制兑换码', 'ok'); }
    catch (e) { setStatus('genStatus', '复制失败，请手动选择复制', 'err'); }
    ta.remove();
  }
}

function paintSettings(s) {
  if (!s) return;
  $('setEnabled').checked = s.enabled !== false;
  $('setMaxPerUser').value = Number(s.maxPerUser) || 0;
}

async function saveSettings() {
  setStatus('setStatus', '保存中…');
  try {
    const data = await api('POST', '/api/cdk/settings', {
      enabled: $('setEnabled').checked,
      maxPerUser: Number($('setMaxPerUser').value),
    });
    paintSettings(data.settings);
    setStatus('setStatus', '已保存', 'ok');
  } catch (e) {
    setStatus('setStatus', '保存失败：' + e.message, 'err');
  }
}

async function loadList() {
  const q = $('fQuery').value.trim();
  const status = $('fStatus').value;
  setStatus('listStatus', '加载中…');
  try {
    const data = await api('GET', '/api/cdk/list?limit=500&status=' + encodeURIComponent(status) + '&q=' + encodeURIComponent(q));
    paintSettings(data.settings);
    const c = data.counts || {};
    $('stats').innerHTML =
      '<span>总数 <b>' + (c.total || 0) + '</b></span>' +
      '<span>可用 <b>' + (c.unused || 0) + '</b></span>' +
      '<span>已停用 <b>' + (c.disabled || 0) + '</b></span>' +
      '<span>已过期 <b>' + (c.expired || 0) + '</b></span>' +
      '<span>累计兑换 <b>' + (c.redemptions || 0) + '</b> 人次</span>';
    const rows = data.codes || [];
    if (!rows.length) {
      $('codeRows').innerHTML = '<tr><td colspan="9" class="muted">暂无兑换码</td></tr>';
    } else {
      $('codeRows').innerHTML = rows.map((e) => {
        const st = e.status || 'unused';
        const last = e.lastUsedBy || null;
        const usedCount = Number(e.usedCount) || 0;
        const usedBy = last ? (esc(last.name || '角色') + ' <span class="muted">(' + esc(last.serverId) + '区)</span>') : '-';
        const disabledLabel = st === 'disabled' ? '启用' : '停用';
        const action = '<button type="button" class="mini toggle" data-code="' + esc(e.code) + '" data-to="' + (st === 'disabled' ? '0' : '1') + '">' + disabledLabel + '</button>';
        return '<tr>' +
          '<td class="code">' + esc(e.code) + '</td>' +
          '<td>' + esc(e.rewardText) + '</td>' +
          '<td>' + esc(e.note || '-') + '</td>' +
          '<td><span class="tag ' + esc(st) + '">' + esc(STATUS_NAME[st] || st) + '</span></td>' +
          '<td>' + usedCount + ' 人</td>' +
          '<td>' + usedBy + '</td>' +
          '<td>' + timeStr(e.usedAt) + '</td>' +
          '<td>' + (e.expiresAt ? timeStr(e.expiresAt) : '永久') + '</td>' +
          '<td>' + action + '</td>' +
          '</tr>';
      }).join('');
      $('codeRows').querySelectorAll('.toggle').forEach((btn) => {
        btn.onclick = async function () {
          const code = this.getAttribute('data-code');
          const disabled = this.getAttribute('data-to') === '1';
          this.disabled = true;
          try {
            await api('POST', '/api/cdk/toggle', { code, disabled });
            await loadList();
          } catch (e) {
            alert('操作失败：' + e.message);
            this.disabled = false;
          }
        };
      });
    }
    setStatus('listStatus', '共 ' + (data.total || 0) + ' 条', 'ok');
  } catch (e) {
    setStatus('listStatus', '加载失败：' + e.message, 'err');
    $('codeRows').innerHTML = '<tr><td colspan="9" class="muted">加载失败：' + esc(e.message) + '</td></tr>';
  }
}

$('addReward').onclick = () => addRewardRow('hufu', '', '');
$('generateBtn').onclick = generate;
$('copyCodes').onclick = copyCodes;
$('saveSettings').onclick = saveSettings;
$('refreshBtn').onclick = loadList;
$('fStatus').onchange = loadList;
$('fQuery').onkeydown = (e) => { if (e.key === 'Enter') loadList(); };

addRewardRow('hufu', 1000000, '');
loadList();