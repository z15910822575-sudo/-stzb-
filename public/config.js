'use strict';
/* 地图与战斗配置页面 */

const $ = (id) => document.getElementById(id);
let cfg = null;

async function load() {
  const r = await fetch('/api/config');
  cfg = await r.json();
  render();
  $('msg').textContent = '';
}

function render() {
  // 土地权重：每行 9 个输入
  for (const row of document.querySelectorAll('.wrow[data-prio]')) {
    const p = row.dataset.prio;
    const w = (cfg.landWeights || {})[p] || [0, 0, 0, 0, 0, 0, 0, 0, 0];
    row.querySelectorAll('input').forEach((n) => n.remove());
    const sum = document.createElement('span');
    sum.className = 'sum';
    for (let i = 0; i < 9; i++) {
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.min = '0';
      inp.value = w[i] ?? 0;
      inp.dataset.prio = p;
      inp.dataset.idx = i;
      inp.oninput = () => updateSum(row, sum);
      row.appendChild(inp);
    }
    sum.textContent = '';
    row.appendChild(sum);
    updateSum(row, sum);
  }

  // 守军
  const tb = $('tb-defender');
  tb.innerHTML = '';
  for (let lv = 1; lv <= 9; lv++) {
    const d = (cfg.landDefender || {})[String(lv)] || [];
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>Lv.${lv}</td>`;
    const td1 = document.createElement('td');
    const inp = document.createElement('input');
    inp.value = d.join(',');
    inp.dataset.lv = lv;
    inp.style.textAlign = 'left';
    inp.oninput = () => { td2.textContent = totalOf(inp.value); };
    td1.appendChild(inp);
    tr.appendChild(td1);
    const td2 = document.createElement('td');
    td2.textContent = totalOf(d.join(','));
    tr.appendChild(td2);
    tb.appendChild(tr);
  }

  // 城池等级 → 土地等级
  const c = cfg.city || {};
  const map = c.levelToLandLevel || {};
  const tb2 = $('tb-city');
  tb2.innerHTML = '';
  for (let lv = 1; lv <= 10; lv++) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${lv} 级城</td>`;
    const td = document.createElement('td');
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.min = '1';
    inp.max = '9';
    inp.value = map[String(lv)] ?? Math.min(9, lv + 3);
    inp.dataset.city = lv;
    inp.style.textAlign = 'left';
    inp.oninput = () => { td2.textContent = describe(inp.value); };
    td.appendChild(inp);
    tr.appendChild(td);
    const td2 = document.createElement('td');
    td2.textContent = describe(inp.value);
    tr.appendChild(td2);
    tb2.appendChild(tr);
  }
  $('c-troop').value = c.troopMul ?? 1;

  // 战斗
  const b = cfg.battle || {};
  $('b-k').value = b.damageK ?? 0.18;
  $('b-rounds').value = b.maxRounds ?? 8;
  $('b-alive').value = b.woundedRateAlive ?? 0.94;
  $('b-wipe').value = b.woundedRateWipe ?? 0.28;
  $('b-decay').value = b.woundedDecay ?? 0.87;
}

function describe(landLv) {
  const d = (cfg.landDefender || {})[String(landLv)] || [];
  const t = d.reduce((a, b) => a + Number(b), 0);
  return `用 Lv.${landLv} 地守军 → ${t} 兵` + (d.length > 1 ? `（${d.length} 队）` : '');
}

function totalOf(str) {
  const n = String(str).split(',').map((x) => Number(x.trim())).filter((x) => x > 0);
  return n.length ? n.reduce((a, b) => a + b, 0) : 0;
}

function updateSum(row, sumEl) {
  const vals = [...row.querySelectorAll('input')].map((n) => Number(n.value) || 0);
  const t = vals.reduce((a, b) => a + b, 0);
  sumEl.textContent = `合计 ${t}`;
  sumEl.className = 'sum' + (t <= 0 ? ' bad' : '');
}

function collect() {
  const landWeights = {};
  for (const row of document.querySelectorAll('.wrow[data-prio]')) {
    const p = row.dataset.prio;
    landWeights[p] = [...row.querySelectorAll('input')].map((n) => Number(n.value) || 0);
  }

  const landDefender = {};
  for (const inp of document.querySelectorAll('#tb-defender input')) {
    const lv = inp.dataset.lv;
    landDefender[lv] = String(inp.value).split(',')
      .map((x) => Number(String(x).trim()))
      .filter((x) => x > 0);
  }

  return {
    landWeights,
    landDefender,
    city: {
      levelToLandLevel: (() => {
        const m = {};
        for (const inp of document.querySelectorAll('#tb-city input')) m[inp.dataset.city] = Number(inp.value) || 1;
        return m;
      })(),
      troopMul: Number($('c-troop').value) || 1,
    },
    battle: {
      damageK: Number($('b-k').value) || 0.18,
      maxRounds: Number($('b-rounds').value) || 8,
      woundedRateAlive: Number($('b-alive').value) || 0.94,
      woundedRateWipe: Number($('b-wipe').value) || 0.28,
      woundedDecay: Number($('b-decay').value) || 0.87,
    },
  };
}

async function save() {
  const body = collect();
  const r = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (j.ok) {
    cfg = j.config;
    render();
    $('msg').innerHTML = '<span class="ok">已保存，立即生效</span>';
  } else {
    $('msg').innerHTML = `<span class="err">保存失败：${(j.errors || [j.error || '未知错误']).join('；')}</span>`;
  }
}

$('btn-save').onclick = save;
load();
