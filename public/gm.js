'use strict';
/* GM 发放页面：调用现有 /api/gm/mail，不直接改存档。 */

const $ = (id) => document.getElementById(id);
const HISTORY_KEY = 'stzb_gm_mail_history';
const gmHeroPicker = window.createMailHeroPicker($('gm-hero-picker'));

function setStatus(text, type) {
  const el = $('status');
  el.textContent = text;
  el.className = 'status' + (type ? ' ' + type : '');
}

function intValue(id, fallback) {
  const raw = $(id).value.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n)) return NaN;
  return n;
}

function rewardName(id) {
  const names = { 98: '虎符', 99: '玉符' };
  return names[Number(id)] || ('资源/道具 ' + id);
}

function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
  } catch (e) {
    return [];
  }
}

function saveHistory(list) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 20)));
  } catch (e) {
    /* 隐私模式下 localStorage 可能不可写，忽略即可 */
  }
}

function renderHistory() {
  const list = loadHistory();
  const tb = $('history');
  if (!list.length) {
    tb.innerHTML = '<tr><td colspan="6" class="dim">暂无记录</td></tr>';
    return;
  }
  tb.innerHTML = '';
  for (const r of list) {
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + r.time + '</td>' +
      '<td>' + r.userid + ':' + r.serverId + '</td>' +
      '<td>' + r.hufu + '</td>' +
      '<td>' + r.yufu + '</td>' +
      '<td>' + r.mailId + '</td>' +
      '<td>' + r.pushed + '</td>';
    tb.appendChild(tr);
  }
}

function fillResult(payload) {
  $('result').textContent = JSON.stringify(payload, null, 2);
}

async function sendMail() {
  const userid = intValue('userid', 0);
  const serverId = intValue('serverId', 1);
  const hufu = intValue('hufu', 0);
  const yufu = intValue('yufu', 0);

  if (!Number.isInteger(userid) || userid <= 0) {
    setStatus('userid 必须是正整数', 'err');
    return;
  }
  if (!Number.isInteger(serverId) || serverId <= 0) {
    setStatus('serverId 必须是正整数', 'err');
    return;
  }
  if (!Number.isInteger(hufu) || hufu < 0 || !Number.isInteger(yufu) || yufu < 0) {
    setStatus('虎符/玉符数量必须是非负整数', 'err');
    return;
  }
  if (hufu === 0 && yufu === 0 && !gmHeroPicker.value().length) {
    setStatus('虎符 / 玉符至少填一个大于 0 的数量', 'err');
    return;
  }

  const payload = {
    userid,
    serverId,
    heroes: gmHeroPicker.value(),
    hufu,
    yufu,
    from: $('from').value.trim() || '系统',
    title: $('title').value.trim(),
    body: $('body').value.trim(),
  };

  const btn = $('send');
  btn.disabled = true;
  setStatus('发送中…');

  try {
    const res = await fetch('/api/gm/mail', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    fillResult(data);

    if (!res.ok || !data.ok) {
      setStatus('发放失败：' + (data.error || ('HTTP ' + res.status)), 'err');
      return;
    }

    const readable = {
      ok: data.ok,
      mailId: data.mailId,
      title: data.title,
      userid,
      serverId,
      hufu: data.hufu,
      yufu: data.yufu,
      reward: (data.reward || []).map(([id, count]) => rewardName(id) + ' × ' + count),
      pushed: data.pushed,
    };
    fillResult(readable);

    const list = loadHistory();
    list.unshift({
      time: new Date().toLocaleString('zh-CN', { hour12: false }),
      userid,
      serverId,
      hufu: data.hufu,
      yufu: data.yufu,
      mailId: data.mailId,
      pushed: data.pushed,
    });
    saveHistory(list);
    renderHistory();

    gmHeroPicker.clear();
    setStatus('已发送：邮件 ' + data.mailId + '，在线推送 ' + (data.pushed || 0) + ' 帧', 'ok');
  } catch (e) {
    fillResult({ error: String(e && e.message || e) });
    setStatus('请求失败：' + (e && e.message || e), 'err');
  } finally {
    btn.disabled = false;
  }
}

function resetForm() {
  $('userid').value = '';
  $('serverId').value = '1';
  $('hufu').value = '1000';
  $('yufu').value = '0';
  $('from').value = '系统';
  $('title').value = '';
  $('body').value = '';
  $('result').textContent = '// 发送结果会显示在这里';
  setStatus('就绪');
}

$('send').addEventListener('click', sendMail);
$('reset').addEventListener('click', resetForm);
$('body').addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') sendMail();
});

renderHistory();
