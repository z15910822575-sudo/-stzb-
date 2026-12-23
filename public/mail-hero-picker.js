'use strict';
window.createMailHeroPicker = function(root) {
  const input = document.createElement('input');
  input.type = 'search';
  input.placeholder = '输入武将姓名，例如 马腾';
  input.setAttribute('aria-label', '检索武将姓名');
  const results = document.createElement('div');
  const selected = document.createElement('div');
  const status = document.createElement('small');
  status.setAttribute('aria-live', 'polite');
  root.append(input, status, results, selected);
  const chosen = new Map();
  let timer, controller, version = 0;
  function render() {
    selected.replaceChildren();
    for (const [id, entry] of chosen) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:8px;margin:6px 0';
      const label = document.createElement('span');
      label.textContent = entry.name + ' · ' + entry.star + '★';
      const qty = document.createElement('input');
      qty.type = 'number'; qty.min = '1'; qty.max = '20'; qty.step = '1';
      qty.value = entry.count; qty.style.width = '70px';
      qty.setAttribute('aria-label', entry.name + ' 数量');
      qty.onchange = () => {
        const n = Number(qty.value);
        const others = [...chosen.values()].reduce((sum, e) => sum + e.count, 0) - entry.count;
        if (!Number.isInteger(n) || n < 1 || n + others > 20) {
          status.textContent = '每封邮件最多 20 名武将';
          qty.value = entry.count;
          return;
        }
        entry.count = n;
        status.textContent = '';
      };
      const remove = document.createElement('button');
      remove.type = 'button'; remove.textContent = '移除'; remove.className = 'btn sm';
      remove.onclick = () => { chosen.delete(id); render(); };
      row.append(label, qty, remove); selected.append(row);
    }
  }
  function add(hero) {
    const total = [...chosen.values()].reduce((sum, e) => sum + e.count, 0);
    if (total >= 20) { status.textContent = '每封邮件最多 20 名武将'; return; }
    if (chosen.has(hero.id)) chosen.get(hero.id).count++;
    else chosen.set(hero.id, {...hero, count:1});
    status.textContent = '已添加 ' + hero.name;
    render();
  }
  input.addEventListener('input', () => {
    clearTimeout(timer); if (controller) controller.abort();
    const v = ++version, q = input.value.trim();
    results.replaceChildren(); status.textContent = '';
    if (!q) return;
    timer = setTimeout(async () => {
      controller = new AbortController();
      status.textContent = '检索中…';
      try {
        const res = await fetch((/^\/admin(\/|$)/.test(location.pathname) ? '/admin' : '') + '/api/gm/heroes?q=' + encodeURIComponent(q), {signal:controller.signal});
        const data = await res.json();
        if (v !== version) return;
        if (!res.ok || !data.ok) throw new Error(data.error || '检索失败');
        status.textContent = data.heroes.length ? '点击添加武将' : '未找到武将';
        for (const hero of data.heroes) {
          const button = document.createElement('button');
          button.type = 'button'; button.className = 'btn sm';
          button.style.margin = '3px';
          button.textContent = hero.name + ' · ' + hero.star + '★ · ' + hero.id;
          button.onclick = () => add(hero);
          results.append(button);
        }
      } catch (e) {
        if (e.name !== 'AbortError' && v === version) status.textContent = '检索失败，请重试';
      }
    }, 180);
  });
  return {value:() => [...chosen].map(([id, e]) => [id, e.count]),
    clear:() => { chosen.clear(); render(); input.value = ''; results.replaceChildren(); status.textContent = ''; }};
};
