'use strict';
const mallNav = require('./mall-nav');
/**
 * 率土之滨 · 充值中心（5092 /mall）
 * 生产版整页渲染：深色鎏金 / 商品分类 / 无入口参数 / 对接订单与自动发货
 * 依赖接口：GET /api/goods、POST /api/order/create、POST /api/pay/mock、
 *          GET /api/order/:sn、GET /api/orders
 * 纯自包含 HTML + CSS + JS，不引用任何外部资源。
 */

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function jsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/* ---------------- 线性图标 ---------------- */
function icon(kind, resKey) {
  const head = '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">';
  const tail = '</svg>';
  let p = '';
  if (kind === 'border') {
    p = '<rect x="12" y="8" width="24" height="32" rx="3"/><rect x="16" y="12" width="16" height="24" rx="2"/><path d="M24 17l5 7-5 7-5-7z"/>';
  } else if (kind === 'hufu') {
    p = '<path d="M13.5 19.5L11 12.6l7.4 2.3a14.6 14.6 0 0 1 11.2 0L37 12.6l-2.5 6.9A13.4 13.4 0 0 1 36.5 27C36.5 33.5 31 38 24 38S11.5 33.5 11.5 27a13.4 13.4 0 0 1 2-7.5z"/>'
      + '<circle cx="18.6" cy="26" r="1.25" fill="currentColor" stroke="none"/><circle cx="29.4" cy="26" r="1.25" fill="currentColor" stroke="none"/>'
      + '<path d="M24 28.4v3.2M20.8 34.4c1.9 1.3 4.5 1.3 6.4 0"/><path d="M16.4 22.2l3 1.7M31.6 22.2l-3 1.7"/>'
      + '<path d="M20.5 17.6h7M22 20.2h4"/>';
  } else if (kind === 'yufu') {
    p = '<circle cx="24" cy="19.5" r="10.5"/><circle cx="24" cy="19.5" r="4.4"/>'
      + '<path d="M17.6 12.4a9 9 0 0 1 5-2.6M30.4 12.4a9 9 0 0 0-5-2.6"/>'
      + '<path d="M24 30v3.4M20.6 33.4h6.8l-1.8 4.4h-3.2z"/><path d="M38 3.5v6M38 9.5l-2.6 2.6"/>';
  } else if (kind === 'reserve') {
    p = '<path d="M24 9l11 4v9.2c0 7.8-4.8 13.2-11 15.8-6.2-2.6-11-8-11-15.8V13z"/><path d="M24 18.5v8.5M19.8 22.8h8.4"/>';
  } else if (kind === 'skin') {
    p = '<path d="M10 39V22l7-4v4l7-4v4l7-4v4l7-4v21z"/><path d="M18 39V28h12v11"/><path d="M21 31h2M25 31h2M21 35h2M25 35h2"/>'
      + '<path d="M7 39h34M10 22l-2-5 5 2M38 22l2-5-5 2"/>';
  } else if (kind === 'hero') {
    p = '<circle cx="24" cy="17" r="6.5"/><path d="M11 39c0-7.5 5.4-12 13-12s13 4.5 13 12"/><path d="M18 8l3 3M30 8l-3 3"/>';
  } else if (kind === 'skill') {
    p = '<path d="M24 14.4c-3.2-2.3-7.2-2.8-11-1.5v19.7c3.8-1.3 7.8-.8 11 1.5 3.2-2.3 7.2-2.8 11-1.5V12.9c-3.8-1.3-7.8-.8-11 1.5z"/>'
      + '<path d="M24 14.4v19.7"/><path d="M17 19.2c1.8-.4 3.4-.2 5 .5M17 24c1.6-.3 3.1-.1 4.6.5"/>';
  } else if (kind === 'resall') {
    p = '<rect x="9" y="26" width="13" height="11" rx="2"/><rect x="26" y="26" width="13" height="11" rx="2"/><rect x="17.5" y="13" width="13" height="11" rx="2"/>'
      + '<path d="M13 30h5M30 30h5M21.5 17h5"/>';
  } else if (kind === 'test') {
    p = '<path d="M20 10h8M22 10v10L14.5 34a3.2 3.2 0 0 0 2.7 4.8h13.6A3.2 3.2 0 0 0 33.5 34L26 20V10"/><path d="M18.5 30h11"/>';
  } else if (kind === 'res') {
    if (resKey === 'wood') {
      p = '<rect x="9" y="14.5" width="24" height="9" rx="4.5"/><circle cx="33" cy="19" r="4.5"/><circle cx="33" cy="19" r="1.4"/>'
        + '<rect x="15" y="25.5" width="24" height="9" rx="4.5"/><circle cx="15" cy="30" r="4.5"/><circle cx="15" cy="30" r="1.4"/>';
    } else if (resKey === 'stone') {
      p = '<path d="M11 31l5.5-13 12-4.5 8.5 8.5-3.5 12.5H16z"/><path d="M16.5 18l4.5 9 7.5-13.5"/><path d="M21 27l11 3.5"/>';
    } else if (resKey === 'iron') {
      p = '<path d="M9 33h30l-5-11H14z"/><path d="M16 22l2.5-6h11L32 22"/><path d="M15 27h18"/>';
    } else {
      p = '<path d="M24 40V16"/><path d="M24 24c-6.5 0-8.5-4.5-8.5-9 5.5 0 8.5 3.5 8.5 9z"/>'
        + '<path d="M24 24c6.5 0 8.5-4.5 8.5-9-5.5 0-8.5 3.5-8.5 9z"/>'
        + '<path d="M24 33c-6.5 0-8.5-4.5-8.5-9 5.5 0 8.5 3.5 8.5 9z"/>'
        + '<path d="M24 33c6.5 0 8.5-4.5 8.5-9-5.5 0-8.5 3.5-8.5 9z"/>';
    }
  }
  return head + p + tail;
}

/* 彩绘商品陈列图 */
function productArt(kind, resKey, uid) {
  const id = 'art' + String(uid).replace(/[^a-zA-Z0-9]/g, '');
  const gold = 'url(#' + id + 'g)', jade = 'url(#' + id + 'j)', glow = 'url(#' + id + 'r)';
  const coin = (x,y,s) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-19 0v5c0 10 38 10 38 0V0" fill="#8a511c" stroke="#e7b85d" stroke-width="1.2"/><ellipse rx="19" ry="9" fill="${gold}" stroke="#ffe6a0"/><ellipse rx="14" ry="6" fill="none" stroke="#a66b26"/><path d="M-4-3h8v6h-8z" fill="#674018" stroke="#ffe29a"/></g>`;
  let shape = '';
  if (kind === 'border') {
    shape = `<rect x="24" y="12" width="52" height="62" rx="5" fill="#43304f" stroke="${gold}" stroke-width="5"/><rect x="30" y="18" width="40" height="50" rx="3" fill="none" stroke="#f5d58b"/><path d="M50 25l10 15-10 15-10-15z" fill="${gold}" stroke="#ffe5a0"/>`;
  } else if (kind === 'hufu') {
    shape = coin(30,58,.8)+coin(60,64,.9)+`<g transform="translate(48 35) rotate(-13)">
      <path d="M-20-12l-4-13 15 5q9-4 18 0l15-5-4 13q7 8 5 19Q21 23 0 24q-21-1-25-17-2-11 5-19z" fill="${gold}" stroke="#fff0b2" stroke-width="1.6"/>
      <path d="M-17-10l9 5m25-5-9 5M-5-15h10M0 3v6m-10 3q10 7 20 0" fill="none" stroke="#7a4517" stroke-width="2.5" stroke-linecap="round"/>
      <path d="M-13 0l5 2m21-2-5 2" stroke="#633611" stroke-width="3" stroke-linecap="round"/></g>`;
  } else if (kind === 'yufu') {
    const jadeFace = 'url(#' + id + 'yj)', jadeDeep = 'url(#' + id + 'jd)', jadeGlow = 'url(#' + id + 'jr)';
    let knurl = '';
    for (let i = 0; i < 14; i++) {
      const a = (i * 360 / 14) * Math.PI / 180;
      const x = (Math.cos(a) * 16).toFixed(2), y = (Math.sin(a) * 16).toFixed(2), rot = (i * 360 / 14).toFixed(0);
      knurl += '<g transform="translate(' + x + ' ' + y + ') rotate(' + rot + ')"><path d="M0-2.3C2-1.1 2 1.1 0 2.3C-2 1.1-2-1.1 0-2.3Z" fill="#0a3d37" opacity=".5"/><path d="M0-1.5C1.1-.7 1.1.7 0 1.5" fill="none" stroke="#d9fff4" stroke-width=".45" opacity=".55"/></g>';
    }
    shape = '<g transform="translate(50 42)">'
      + '<ellipse cx="0" cy="4" rx="42" ry="34" fill="' + jadeGlow + '"/>'
      + '<ellipse cx="0" cy="29" rx="25" ry="6" fill="#04100f" opacity=".5"/>'
      + '<path d="M-3.4 24.6q3.4 5.4 6.8 0" fill="none" stroke="' + gold + '" stroke-width="1.5"/>'
      + '<circle cx="0" cy="27.4" r="1.8" fill="' + gold + '" stroke="#fff2c6" stroke-width=".6"/>'
      + '<g transform="rotate(-7)">'
      + '<circle r="26.4" fill="none" stroke="' + gold + '" stroke-width=".7" opacity=".5"/>'
      + '<circle r="24.8" fill="' + jadeDeep + '"/>'
      + '<circle r="23" fill="' + jadeFace + '" stroke="#ffe6ab" stroke-width="2.2"/>'
      + '<circle r="20.4" fill="none" stroke="#e6fff4" stroke-width=".9" opacity=".5"/>'
      + knurl
      + '<circle r="9.6" fill="#051816" stroke="#f3d79b" stroke-width="2.4"/>'
      + '<circle r="11.8" fill="none" stroke="#ffeab8" stroke-width=".8" opacity=".45"/>'
      + '<path d="M-14.6-9.4a17.4 17.4 0 0 1 12.8-6.6" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" opacity=".3"/>'
      + '<path d="M6.4 13.2a17.6 17.6 0 0 1 6.6 12.2" fill="none" stroke="#06322d" stroke-width="5" stroke-linecap="round" opacity=".32"/>'
      + '<circle r="19" fill="none" stroke="#0e4f47" stroke-width="1.2" opacity=".55"/>'
      + (function () {
        let beads = '';
        for (let i = 0; i < 20; i++) {
          const a = (i * 18) * Math.PI / 180;
          beads += '<circle cx="' + (Math.cos(a) * 23).toFixed(2) + '" cy="' + (Math.sin(a) * 23).toFixed(2) + '" r=".85" fill="#fff0bc" opacity=".45"/>';
        }
        return beads;
      })()
      + '</g>'
      + '<path d="M0-25.6v-6.4" stroke="#f6e0a5" stroke-width="2"/>'
      + '<path d="M-6.6-33h13.2l-2.6 6.4h-8z" fill="' + gold + '" stroke="#fff0bd" stroke-width="1"/>'
      + '<circle cx="0" cy="-40" r="2.4" fill="' + gold + '" stroke="#fff3c9" stroke-width=".9"/>'
      + '<path d="M30-14l1.6 4.2 4.2 1.6-4.2 1.6L30-2.4l-1.6-4.2L24.2-8.2l4.2-1.6z" fill="#ffeab5" opacity=".8"/>'
      + '<path d="M-32 16l1.2 3 3 1.2-3 1.2-1.2 3-1.2-3-3-1.2 3-1.2z" fill="#ffeab5" opacity=".55"/>'
      + '</g>';
  } else if (kind === 'reserve') {
    shape = `<path d="M18 40l30-14 34 13-31 16z" fill="${gold}" stroke="#f8db8e"/>
      <path d="M18 40v22l33 13V55z" fill="#89511e" stroke="#d2a052"/><path d="M51 55l31-16v22L51 75z" fill="#563519" stroke="#c08b41"/>
      <path d="M18 40q0-17 29-24 33 4 35 23L51 55z" fill="${gold}" stroke="#ffe09a" stroke-width="1.5"/>
      <path d="M29 36q0-12 21-19m-8 26q1-16 23-20M18 47l33 14 31-16M24 46v16m48-11v15" fill="none" stroke="#6c3f19" stroke-width="3"/>
      <path d="M43 51l10 3v12l-10-4z" fill="#f5cd72" stroke="#fff0b5"/><circle cx="48" cy="58" r="2" fill="#77481b"/>`;
  } else if (kind === 'hero' || kind === 'hero_bundle' || kind === 'skill') {
    shape = `<g transform="rotate(-10 48 42)"><path d="M23 18h48v48H23z" fill="#473119" stroke="#ce9d4b" stroke-width="2"/>
      <path d="M27 14h43v48H27z" fill="${jade}" stroke="#e4bb69" stroke-width="2"/>
      <path d="M32 19h33v38H32z" fill="none" stroke="#e4bb69"/><path d="M36 23h25v30H36z" fill="none" stroke="#c49448" opacity=".65"/>
      <path d="M48 25l10 13-10 13-10-13z" fill="${gold}" stroke="#ffe7a0"/>
      <path d="M44 37h8m-4-5v12" stroke="#76501f" stroke-width="1.5"/></g>`;
  } else if (kind === 'skin') {
    shape = `<g stroke="#e5ba68" stroke-linejoin="round">
      <path d="M17 65h66l-5 7H22z" fill="#8c602c"/><path d="M29 39h42v26H29z" fill="#694329"/>
      <path d="M15 40q12 0 19-9l16-11 17 11q8 9 18 9l-5 5H20z" fill="${gold}"/>
      <path d="M27 24q12-1 23-14 11 13 23 14l-4 5H31z" fill="${gold}"/>
      <path d="M36 46v19m13-19v19m14-19v19" stroke-width="3"/><path d="M42 65V51h14v14" fill="#2c2920"/></g>`;
  } else {
    const color = ({wood:'#568b67',stone:'#a6a9a2',iron:'#8a9fac',food:'#c99740'})[resKey] || '#b48b48';
    shape = `<g stroke="#e3c083" stroke-width="1.3" stroke-linejoin="round">
      <path d="M16 54l20-12 26 10-20 15z" fill="${color}"/><path d="M16 54v9l26 13v-9z" fill="#61482c"/><path d="M42 67l20-15v10L42 76z" fill="#84643c"/>
      <path d="M43 48l18-12 24 10-19 14z" fill="${gold}"/><path d="M43 48v10l23 13V60z" fill="#8b5b27"/><path d="M66 60l19-14v10L66 71z" fill="#67401e"/>
      <path d="M29 35l19-12 25 10-21 15z" fill="${color}"/><path d="M29 35v10l23 13V48z" fill="#74542d"/><path d="M52 48l21-15v10L52 58z" fill="#503d2a"/>
      </g>`;
  }
  return `<svg class="product-art" viewBox="0 0 100 88" aria-hidden="true">
    <defs><linearGradient id="${id}g" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="#fff0b1"/><stop offset=".38" stop-color="#e7b95c"/><stop offset=".7" stop-color="#b87827"/><stop offset="1" stop-color="#f1ca73"/></linearGradient>
    <linearGradient id="${id}j" x2="1" y2="1"><stop stop-color="#447e79"/><stop offset="1" stop-color="#133638"/></linearGradient>
    <radialGradient id="${id}r"><stop stop-color="#e9b55d" stop-opacity=".35"/><stop offset="1" stop-color="#e9b55d" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}yj" x1=".15" y1="0" x2=".85" y2="1"><stop stop-color="#d9fff1"/><stop offset=".34" stop-color="#6fdcbe"/><stop offset=".68" stop-color="#1d8f7d"/><stop offset="1" stop-color="#57c7ab"/></linearGradient>
    <linearGradient id="${id}jd" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#0f4a43"/><stop offset="1" stop-color="#062421"/></linearGradient>
    <radialGradient id="${id}jr"><stop stop-color="#57dcbb" stop-opacity=".3"/><stop offset="1" stop-color="#57dcbb" stop-opacity="0"/></radialGradient></defs>
    <ellipse cx="50" cy="45" rx="43" ry="40" fill="${glow}"/><ellipse cx="51" cy="75" rx="32" ry="5" fill="#000" opacity=".35"/>${shape}</svg>`;
}

/* ---------------- 分类 ---------------- */
const CATS = [
  { key: 'all', name: '全部' },
  { key: 'yufu', name: '玉符' },
  { key: 'hufu', name: '虎符' },
  { key: 'res', name: '资源' },
  { key: 'reserve', name: '兵员' },
  { key: 'hero', name: '武将' },
  { key: 'skin', name: '外观' },
  { key: 'test', name: '测试' },
];

function catOf(g) {
  const k = String(g.kind || '');
  if (k === 'skin' || k === 'border') return 'skin';
  if (g.test) return 'test';
  if (k === 'yufu') return 'yufu';
  if (k === 'hufu') return 'hufu';
  if (k === 'reserve') return 'reserve';
  if (k === 'hero') return 'hero';
  return 'res';
}

function catRank(g) {
  const m = { yufu: 0, hufu: 1, reserve: 2, res: 3, hero: 4, skin: 5, test: 6 };
  const v = m[catOf(g)];
  return v == null ? 5 : v;
}

function money(n) {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

function compact(n) {
  n = Math.round(Number(n) || 0);
  if (n >= 100000000) return (n / 100000000).toFixed(n % 100000000 ? 1 : 0) + '亿';
  if (n >= 10000) return (n / 10000).toFixed(n % 10000 ? 1 : 0) + '万';
  return String(n);
}

function thousands(n) {
  return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function guessRes(name) {
  const s = String(name || '');
  if (s.indexOf('木') >= 0) return 'wood';
  if (s.indexOf('石') >= 0) return 'stone';
  if (s.indexOf('铁') >= 0) return 'iron';
  if (s.indexOf('粮') >= 0) return 'food';
  return 'wood';
}

function metaOf(g) {
  if (g.kind === 'skin' && g.owned) return g.applied ? '已拥有 · 使用中' : '已拥有 · 点击应用';
  if (g.firstBonus) return g.firstBonusAvailable ? '首次购买双倍' : '首次双倍已使用';
  if (g.kind === 'skin' && g.limitType === 'once') return '永久限购 1 次';
  if (g.limitType === 'once') return g.boughtTotal ? '已购买 · 永久限购 1 次' : '永久限购 1 次';
  if (g.test) return '不限购';
  if (g.limitType === 'daily') return '今日 ' + (Number(g.boughtToday) || 0) + '/' + (Number(g.limit) || 0) + ' 次';
  return '不限购';
}

/* ---------------- 商品卡 ---------------- */
function card(g) {
  const cat = catOf(g);
  const price = Number(g.price) || 0;
  const free = price <= 0;
  const wide = true;
  const out = !!g.soldOut;
  const locked = !!g.locked;
  const imgKind = g.kind === 'all_skills' ? 'skill' : g.kind;
  const resKey = g.kind === 'res' ? (g.resKey || guessRes(g.name)) : '';
  const art = productArt(imgKind, resKey, g.goodId);

  let tag = '';
  if (g.kind === 'skin' && g.owned) tag = '<em class="tag">' + (g.applied ? '使用中' : '已拥有') + '</em>';
  else if (g.test) tag = '<em class="tag tag-test">测试</em>';
  else if (g.firstBonusAvailable) tag = '<em class="tag tag-hot">首购双倍</em>';
  else if (Number(g.goodId) === 6) tag = '<em class="tag tag-hot">热销</em>';
  else if (Number(g.goodId) === 7) tag = '<em class="tag tag-best">超值</em>';
  else if (g.limitType === 'once') tag = '<em class="tag">限购 1 次</em>';

  const cls = ['sku', wide ? 'wide' : 'tile', 'cat-' + cat];
  if (out) cls.push('is-out');
  if (locked) cls.push('is-locked');

  const priceHtml = free
    ? '<b class="free">免费</b>'
    : '<b><i class="cny">￥</i>' + esc(money(price)) + '</b>';

  let reason = out
    ? (g.pendingDelivery ? '请到邮件领取' : g.limitType === 'once' && g.boughtTotal ? '已购买' : '已售罄')
    : (locked ? (g.lockReason || '未解锁') : '');
  if (g.kind === 'skin' && g.owned) reason = g.applied ? '使用中' : '点击应用';

  const data = `data-id="${g.goodId}" data-price="${price}" data-name="${esc(g.name)}" data-reward="${esc(g.rewardText || g.desc || '')}" data-kind="${esc(g.kind)}" data-cat="${cat}" data-locked="${locked ? 1 : 0}" data-out="${out ? 1 : 0}" data-reason="${esc(reason)}"`;

  if (wide) {
    const buyBlock = (g.kind === 'skin' && g.owned)
      ? `<span class="sku-buy"><i class="buy-txt">${g.applied ? '使用中' : '应用外观'}</i></span>`
      : (reason
        ? `<span class="sku-buy"><span class="lock-txt">${esc(reason)}</span></span>`
        : `<span class="sku-buy">${priceHtml}<i class="buy-txt">${free ? '领取' : '购买'}</i></span>`);
    return `<button type="button" class="${cls.join(' ')}" ${data}>
  <span class="sku-art kind-${esc(g.kind)}">${art}</span>
  <span class="sku-main">
    <span class="sku-name">${esc(g.name)}${tag}</span>
    <span class="sku-reward">${esc(g.rewardText || g.desc || '')}</span>
    <span class="sku-meta"><i class="dot"></i><span data-lim>${esc(metaOf(g))}</span></span>
  </span>
  ${buyBlock}
</button>`;
  }

  return `<button type="button" class="${cls.join(' ')}" ${data}>
  ${tag}
  <span class="sku-art kind-${esc(g.kind)}">${art}</span>
  <span class="sku-name">${esc(g.name)}</span>
  <span class="sku-reward">${esc(g.rewardText || g.desc || '')}</span>
  <span class="sku-foot">${priceHtml}<span class="sku-meta" data-lim>${esc(metaOf(g))}</span></span>
  ${reason ? '<span class="sku-veil"><b>' + esc(reason) + '</b></span>' : ''}
</button>`;
}

/* ---------------- 整页 ---------------- */
function page(opts) {
  opts = opts || {};
  const goods = (Array.isArray(opts.goods) ? opts.goods : []).slice().sort((a, b) => {
    const d = catRank(a) - catRank(b);
    return d || (Number(a.goodId) - Number(b.goodId));
  });
  const heroes = Array.isArray(opts.heroes) ? opts.heroes : [];
  const role = opts.role || {};
  const bal = opts.balance || {};
  const accountId = String(opts.accountId || '');
  const serverId = Number(opts.serverId) || 0;
  const roleName = String(role.roleName || '未找到角色');
  const serverName = String(role.serverName || '');
  const level = Number(role.level) || 0;
  const rankHref = '/mall/rankings?' + new URLSearchParams({ serverId: String(serverId), accountId }).toString();
  const noRole = !roleName || roleName === '未找到角色';
  const pay = opts.pay || null;

  const counts = { all: goods.length };
  CATS.forEach((c) => { if (c.key !== 'all') counts[c.key] = goods.filter((g) => catOf(g) === c.key).length; });

  const tabs = CATS.filter((c) => c.key === 'all' || counts[c.key] > 0)
    .map((c, i) => `<button type="button" class="tab${i === 0 ? ' on' : ''}" data-cat="${c.key}">${c.name}<em>${counts[c.key] || 0}</em></button>`)
    .join('');

  const cards = goods.map(card).join('');

  const resCells = [
    ['wood', '木材'], ['stone', '石头'], ['iron', '铁'], ['food', '粮食'], ['reserve', '预备兵'], ['skill', '战法经验'],
  ].map(([k, label]) => `<div class="rcell"><i>${label}</i><b data-bal="${k}" title="${esc(thousands(bal[k] || 0))}">${esc(compact(bal[k] || 0))}</b></div>`).join('');

  const boot = {
    goods,
    heroes: heroes.map((h) => ({ id: h.id, name: h.name, camp: Number(h.camp) || 0, campName: h.campName || '' })),
    roleName,
    serverName,
    level,
    accountId,
    serverId,
    balance: bal,
    noRole,
    paymentEnabled: !!opts.paymentEnabled,
    demoRole: !!opts.demoRole,
  };

  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#07080b">
<meta name="format-detection" content="telephone=no">
<title>充值中心</title>
<style>
:root{
  --bg:#07080b;--panel:#101319;
  --line:rgba(214,178,110,.15);--line2:rgba(214,178,110,.34);
  --gold:#e7ca8d;--gold2:#c9a25e;--gold3:#f7e7c2;--gold-dim:rgba(231,202,141,.58);
  --txt:#eceae4;--dim:#9b968c;--dim2:#6d6963;--red:#e0685c;--green:#74c193;
}
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
html,body{background:var(--bg)}
body{
  min-height:100vh;color:var(--txt);overflow-x:hidden;
  font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
  letter-spacing:.02em;
  background:
    radial-gradient(120% 58% at 50% -8%,rgba(201,162,94,.17),transparent 62%),
    radial-gradient(80% 40% at 100% 34%,rgba(120,90,50,.09),transparent 72%),
    linear-gradient(180deg,#0a0b0f 0%,#07080b 40%,#06070a 100%);
  background-attachment:fixed;
}
body::before{
  content:"";position:fixed;inset:0;pointer-events:none;z-index:0;opacity:.45;
  background-image:repeating-linear-gradient(115deg,rgba(255,255,255,.02) 0 1px,transparent 1px 4px);
  mix-blend-mode:overlay;
}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}

.topbar{
  position:sticky;top:0;z-index:30;display:flex;align-items:center;gap:12px;
  padding:calc(10px + env(safe-area-inset-top)) 16px 10px;
  background:linear-gradient(180deg,rgba(7,8,11,.99),rgba(7,8,11,.965));
  -webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);
}
.brand{
  width:30px;height:30px;flex:0 0 30px;border-radius:8px;display:flex;align-items:center;justify-content:center;
  font:600 16px/1 "Songti SC","Noto Serif SC",serif;color:#1a1408;
  background:linear-gradient(150deg,#f7e7c2,#d9b571 45%,#a8813f);
  box-shadow:0 4px 14px -4px rgba(201,162,94,.7),inset 0 1px 0 rgba(255,255,255,.5);
}
.tb-title{font:600 16px/1.1 "Songti SC","Noto Serif SC",STSong,serif;letter-spacing:.22em;flex:1}
.tb-title small{display:block;margin-top:3px;font:400 8px/1.6 -apple-system,sans-serif;letter-spacing:.32em;color:var(--dim2)}
.orders-btn{
  display:flex;align-items:center;gap:5px;padding:7px 12px;border-radius:999px;
  border:1px solid var(--line);color:var(--gold);font-size:12px;letter-spacing:.06em;
  background:rgba(231,202,141,.05);
}
.orders-btn svg{width:13px;height:13px}

.wrap{position:relative;z-index:1;margin:0 auto;max-width:520px;padding:4px 14px 34px}

/* 角色卡 */
.hero{
  position:relative;overflow:hidden;border-radius:18px;padding:16px 16px 12px;
  border:1px solid var(--line);
  background:linear-gradient(158deg,#171c25 0%,#0f1319 46%,#0b0e13 100%);
  box-shadow:0 24px 50px -28px #000,inset 0 1px 0 rgba(255,255,255,.05);
}
.hero::after{
  content:"";position:absolute;inset:0;pointer-events:none;
  background:radial-gradient(90% 60% at 82% -16%,rgba(231,202,141,.19),transparent 62%);
}
.hero-top{position:relative;z-index:1;display:flex;align-items:center;gap:12px}
.avatar{
  width:48px;height:48px;flex:0 0 48px;border-radius:50%;display:flex;align-items:center;justify-content:center;
  font:600 20px/1 "Songti SC",serif;color:var(--gold3);
  background:radial-gradient(circle at 30% 25%,#2b333f,#141922 70%);
  border:1px solid rgba(231,202,141,.45);
  box-shadow:0 0 0 3px rgba(231,202,141,.07),inset 0 0 14px rgba(231,202,141,.16);
}
.who{flex:1;min-width:0}
.who-name{display:flex;align-items:center;gap:7px;font:600 17px/1.25 "Songti SC",serif;letter-spacing:.06em}
.who-name .nm{max-width:64%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chip{
  flex:0 0 auto;padding:3px 6px;border-radius:3px;
  font:400 9px/1 -apple-system,sans-serif;letter-spacing:.1em;color:#221a08;
  background:linear-gradient(135deg,#f3dfb4,#c9a25e);
}
.who-sub{margin-top:5px;font-size:11.5px;color:var(--dim);letter-spacing:.05em}
.who-sub i{margin:0 5px;font-style:normal;color:var(--dim2)}

.wallet{position:relative;z-index:1;display:flex;align-items:flex-end;gap:14px;margin-top:16px;padding-top:14px;border-top:1px solid rgba(231,202,141,.1)}
.w-main{flex:1;min-width:0}
.w-label{display:flex;align-items:center;gap:4px;font-size:10.5px;letter-spacing:.2em;color:var(--gold-dim)}
.w-main b{
  display:block;margin-top:2px;font:600 30px/1.1 "Songti SC",serif;
  background:linear-gradient(180deg,#fff6df,#e7ca8d 52%,#b58c4b);
  -webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;
  text-shadow:0 0 26px rgba(231,202,141,.2);
}
.w-side{padding-bottom:3px;text-align:right}
.w-side b{display:block;margin-top:3px;font:600 17px/1.2 "Songti SC",serif;color:#d8d3c7}

.resline{position:relative;z-index:1;display:grid;grid-template-columns:repeat(6,1fr);margin-top:13px;padding-top:11px;border-top:1px solid rgba(255,255,255,.055)}
.rcell{position:relative;text-align:center}
.rcell+.rcell::before{content:"";position:absolute;left:0;top:2px;bottom:2px;width:1px;background:rgba(255,255,255,.05)}
.rcell i{display:block;font-style:normal;font-size:9.5px;color:var(--dim2);letter-spacing:.04em}
.rcell b{display:block;margin-top:3px;font:500 12px/1.2 -apple-system,sans-serif;color:#cfc9bb}

/* 权益条 */
.strip{
  display:flex;align-items:center;justify-content:center;gap:10px;
  margin-top:14px;padding:8px 10px;border-radius:9px;border:1px solid rgba(231,202,141,.12);
  background:linear-gradient(90deg,rgba(231,202,141,.02),rgba(231,202,141,.075),rgba(231,202,141,.02));
  font-size:10.5px;letter-spacing:.13em;color:var(--gold-dim);
}
.strip s{width:3px;height:3px;flex:0 0 3px;border-radius:50%;background:var(--gold2);opacity:.7;transform:rotate(45deg);text-decoration:none}

/* 分类 */
.tabs{
  position:sticky;top:calc(50px + env(safe-area-inset-top));z-index:20;display:flex;gap:20px;overflow-x:auto;scrollbar-width:none;
  margin:6px -14px 0;padding:13px 14px 9px;
  background:#07080b;box-shadow:0 1px 0 rgba(231,202,141,.07),0 10px 18px -14px #000;
  -webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);
}
.tabs::-webkit-scrollbar{display:none}
.tab{position:relative;flex:0 0 auto;padding:2px 0 7px;color:var(--dim);font-size:13.5px;letter-spacing:.1em;font-family:"Songti SC",serif;transition:color .2s}
.tab em{margin-left:3px;font:400 9px/1 -apple-system,sans-serif;font-style:normal;color:var(--dim2);vertical-align:2px}
.tab.on{color:var(--gold3)}
.tab.on em{color:var(--gold-dim)}
.tab.on::after{content:"";position:absolute;left:50%;bottom:0;transform:translateX(-50%);width:20px;height:2px;border-radius:2px;background:linear-gradient(90deg,transparent,#e7ca8d,transparent);box-shadow:0 0 8px rgba(231,202,141,.8)}
.tab.on::before{content:"";position:absolute;left:50%;bottom:-1px;transform:translateX(-50%);width:26px;height:3px;border-radius:3px;background:rgba(231,202,141,.22);filter:blur(3px)}

.shelf{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:6px}
.shelf-empty{grid-column:1/-1;padding:34px 0;text-align:center;color:var(--dim2);font-size:12px}

/* 商品卡 */
.sku{
  position:relative;overflow:hidden;text-align:left;border-radius:14px;
  border:1px solid var(--line);background:linear-gradient(160deg,#141922,#0d1015 78%);
  box-shadow:0 14px 28px -22px #000,inset 0 1px 0 rgba(255,255,255,.04);
  transition:transform .18s ease,border-color .18s ease;
}
.sku:active{transform:scale(.988)}
.sku.wide{grid-column:1/-1;display:flex;align-items:center;gap:13px;padding:14px 14px 14px 13px}
.sku.tile{display:flex;flex-direction:column;min-height:150px;padding:13px 13px 11px}
.sku.wide.cat-hufu{
  border-color:rgba(231,202,141,.3);
  background:linear-gradient(112deg,#1c1a15 0%,#14161c 44%,#0d1015 100%);
}
.sku.wide.cat-hufu::after{
  content:"";position:absolute;top:0;bottom:0;left:-70%;width:56%;pointer-events:none;
  background:linear-gradient(100deg,transparent,rgba(247,231,194,.13),transparent);
  transform:skewX(-14deg);animation:sheen 6.5s ease-in-out infinite;
}
.sku.wide.cat-hufu+.sku.wide.cat-hufu::after{animation-delay:2.6s}
@keyframes sheen{0%,72%{left:-70%}92%,100%{left:132%}}

.sku-art{
  flex:0 0 auto;width:54px;height:54px;border-radius:13px;display:flex;align-items:center;justify-content:center;
  color:var(--gold);border:1px solid rgba(231,202,141,.2);
  background:radial-gradient(circle at 32% 26%,rgba(231,202,141,.16),rgba(231,202,141,.02) 68%);
}
.sku-art svg{width:27px;height:27px}
.sku.tile .sku-art{width:44px;height:44px;margin-bottom:9px;border-radius:11px}
.sku.tile .sku-art svg{width:23px;height:23px}
.sku-art.kind-res{color:#cbb98c}
.sku-art.kind-test{color:#8f9aa8;border-color:rgba(160,175,195,.18);background:radial-gradient(circle at 32% 26%,rgba(150,170,190,.14),transparent 68%)}
.sku-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.sku-name{display:flex;align-items:center;gap:6px;font:600 15.5px/1.25 "Songti SC",serif;letter-spacing:.05em;color:#f2efe7}
.sku-reward{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;color:var(--gold-dim);letter-spacing:.03em}
.sku-meta{display:flex;align-items:center;gap:5px;margin-top:1px;font-size:10px;color:var(--dim2);letter-spacing:.04em}
.sku-meta .dot{width:3px;height:3px;flex:0 0 3px;border-radius:50%;background:var(--gold2);opacity:.55}
.sku-buy{flex:0 0 auto;display:flex;flex-direction:column;align-items:flex-end;gap:5px;padding-left:4px}
.sku-buy b{font:600 19px/1 "Songti SC",serif;color:var(--gold3);white-space:nowrap}
.sku-buy b .cny{font:400 11px/1 -apple-system,sans-serif;font-style:normal;color:var(--gold-dim);margin-right:1px}
.sku-buy b.free{font-size:15px;color:#8fd0a8}
.lock-txt{
  max-width:96px;padding:5px 8px;border-radius:7px;text-align:right;
  border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.03);
  font:400 10px/1.45 -apple-system,sans-serif;letter-spacing:.02em;color:#b9b2a4;
}
.buy-txt{
  padding:4px 9px;border-radius:4px;font:400 10.5px/1.3 -apple-system,sans-serif;font-style:normal;letter-spacing:.12em;color:#1c1608;
  background:linear-gradient(135deg,#f4e2ba,#d3ad68 60%,#b78f4c);
  box-shadow:0 4px 12px -6px rgba(231,202,141,.85);
}
.sku.tile .sku-name{font-size:13.5px}
.sku.tile .sku-reward{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;white-space:normal;line-height:1.45;font-size:10.5px;min-height:30px}
.sku-foot{display:flex;align-items:flex-end;justify-content:space-between;gap:6px;margin-top:auto;padding-top:9px}
.sku-foot b{font:600 16px/1 "Songti SC",serif;color:var(--gold3)}
.sku-foot b .cny{font:400 10px/1 sans-serif;font-style:normal;color:var(--gold-dim)}
.sku-foot b.free{font-size:13px;color:#8fd0a8}
.sku-foot .sku-meta{max-width:60%;justify-content:flex-end;font-size:9px;text-align:right}

.tag{
  flex:0 0 auto;padding:3px 5px;border-radius:3px;border:1px solid rgba(231,202,141,.35);
  font:400 8.5px/1 -apple-system,sans-serif;font-style:normal;letter-spacing:.08em;
  color:var(--gold);background:rgba(231,202,141,.06);
}
.tag-hot{color:#ffd9cf;border-color:rgba(224,104,92,.45);background:rgba(224,104,92,.12)}
.tag-best{color:#1a1408;border-color:transparent;background:linear-gradient(135deg,#f7e7c2,#c9a25e)}
.tag-test{color:#a8b4c4;border-color:rgba(168,180,196,.28);background:rgba(168,180,196,.07)}
.sku.tile .tag{position:absolute;top:10px;right:10px;z-index:2}

.sku-veil{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:radial-gradient(120% 120% at 50% 40%,rgba(9,11,15,.63),rgba(5,6,9,.86));-webkit-backdrop-filter:blur(.5px);backdrop-filter:blur(.5px)}
.sku-veil b{padding:7px 13px;border-radius:999px;border:1px solid rgba(231,202,141,.28);background:rgba(8,10,14,.82);box-shadow:0 6px 18px -8px #000;font:500 11.5px/1 -apple-system,sans-serif;letter-spacing:.06em;color:#ded8ca}
.sku.is-locked .sku-art,.sku.is-out .sku-art{opacity:.45}
.sku.is-locked .sku-name,.sku.is-out .sku-name{color:#8b867c}
.sku.is-locked .sku-buy,.sku.is-out .sku-buy,.sku.is-locked .sku-foot,.sku.is-out .sku-foot{opacity:.35}

/* 保障 */
.assure{
  display:grid;gap:9px;margin-top:20px;padding:14px 15px;border-radius:13px;
  border:1px solid rgba(255,255,255,.06);
  background:linear-gradient(180deg,rgba(255,255,255,.028),rgba(255,255,255,.008));
}
.assure div{display:flex;align-items:center;gap:9px;font-size:11px;color:var(--dim);letter-spacing:.03em}
.assure svg{width:13px;height:13px;flex:0 0 13px;color:var(--gold2)}
.assure b{color:#cfc8b8;font-weight:500}

.foot{margin-top:16px;text-align:center;font-size:10px;line-height:1.9;color:var(--dim2);letter-spacing:.05em}
.foot span{color:rgba(231,202,141,.42)}

/* 弹层 */
.mask{
  position:fixed;inset:0;z-index:80;display:flex;align-items:flex-end;justify-content:center;
  background:rgba(3,4,6,.66);-webkit-backdrop-filter:blur(7px);backdrop-filter:blur(7px);
  opacity:0;visibility:hidden;transition:opacity .26s ease,visibility .26s;
}
.mask.on{opacity:1;visibility:visible}
.sheet{
  position:relative;width:100%;max-width:520px;max-height:92vh;overflow-y:auto;
  border-radius:20px 20px 0 0;border:1px solid rgba(231,202,141,.22);border-bottom:0;
  background:linear-gradient(180deg,#12161d,#0b0e13 42%);
  box-shadow:0 -30px 60px -20px #000;
  transform:translateY(102%);transition:transform .34s cubic-bezier(.22,.82,.24,1);
  padding-bottom:calc(16px + env(safe-area-inset-bottom));
}
.sheet::before{content:"";position:absolute;top:0;left:12%;right:12%;height:1px;background:linear-gradient(90deg,transparent,rgba(231,202,141,.7),transparent)}
.mask.on .sheet{transform:translateY(0)}
.grip{width:34px;height:3px;margin:9px auto 0;border-radius:3px;background:rgba(255,255,255,.16)}
.sheet-close{
  position:absolute;top:12px;right:14px;z-index:3;width:26px;height:26px;border-radius:50%;
  display:flex;align-items:center;justify-content:center;font-size:15px;line-height:1;color:var(--dim);
  background:rgba(255,255,255,.05);
}
.sheet-inner{padding:14px 18px 0}

.cf-head{display:flex;align-items:center;gap:13px;padding:8px 0 16px;border-bottom:1px solid rgba(255,255,255,.06)}
.cf-art{
  width:56px;height:56px;flex:0 0 56px;border-radius:15px;display:flex;align-items:center;justify-content:center;
  color:var(--gold);border:1px solid rgba(231,202,141,.28);
  background:radial-gradient(circle at 30% 24%,rgba(231,202,141,.2),rgba(231,202,141,.02) 70%);
}
.cf-art svg{width:28px;height:28px}
.cf-title{flex:1;min-width:0}
.cf-title h3{font:600 17px/1.3 "Songti SC",serif;letter-spacing:.06em}
.cf-title p{margin-top:5px;font-size:11.5px;color:var(--gold-dim)}
.cf-price{white-space:nowrap;font:600 22px/1 "Songti SC",serif;color:var(--gold3)}
.cf-price i{font:400 11px/1 sans-serif;font-style:normal;color:var(--gold-dim)}
.cf-price.free{font-size:16px;color:#8fd0a8}

.rows{padding:5px 0 3px}
.row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:10px 0;font-size:12px}
.row span{flex:0 0 auto;color:var(--dim);letter-spacing:.04em}
.row b{font-weight:500;font-size:12.5px;text-align:right;color:#e4dfd3}
.row b em{font:400 14px/1 "Songti SC",serif;font-style:normal;letter-spacing:.03em;color:var(--gold)}
.row b.arrow i{margin:0 6px;font-style:normal;color:var(--dim2)}

.pay-title{padding:14px 0 4px;font-size:11px;letter-spacing:.14em;color:var(--dim2)}
.pay-list{display:grid;gap:8px;padding:6px 0 2px}
.pay{
  display:flex;align-items:center;gap:11px;padding:11px 13px;border-radius:11px;text-align:left;
  border:1px solid rgba(255,255,255,.075);background:rgba(255,255,255,.022);
  transition:border-color .18s,background .18s;
}
.pay.on{border-color:rgba(231,202,141,.55);background:rgba(231,202,141,.07)}
.pay-ic{width:26px;height:26px;flex:0 0 26px;border-radius:50%;display:flex;align-items:center;justify-content:center;font:600 12px/1 "Songti SC",serif;color:#0d0a05}
.pay-ic.wx{background:linear-gradient(135deg,#8fe0a8,#3fae6a)}
.pay-ic.ali{background:linear-gradient(135deg,#9fc6ff,#3f7fe0)}
.pay-ic.bal{background:linear-gradient(135deg,#f4dba0,#c69b43)}
.pay-ic.up{background:linear-gradient(135deg,#f2d5a8,#c9a25e)}
.pay-t{flex:1;font-size:12.5px;color:#ded9cd;text-align:left}
.pay-t i{display:block;margin-top:2px;font-style:normal;font-size:9.5px;color:var(--dim2)}
.radio{position:relative;width:15px;height:15px;flex:0 0 15px;border-radius:50%;border:1px solid rgba(255,255,255,.22)}
.pay.on .radio{border-color:var(--gold);background:var(--gold)}
.pay.on .radio::after{content:"";position:absolute;inset:4px;border-radius:50%;background:#0b0d12}

.cf-foot{
  position:sticky;bottom:0;display:flex;align-items:center;gap:14px;
  margin:14px -18px 0;padding:12px 18px 6px;
  border-top:1px solid rgba(255,255,255,.06);
  background:linear-gradient(180deg,rgba(11,14,19,.55),rgba(11,14,19,.97));
}
.cf-total{flex:0 0 auto;min-width:62px}
.cf-total i{display:block;font-style:normal;font-size:9.5px;letter-spacing:.1em;color:var(--dim2)}
.cf-total b{display:block;margin-top:3px;font:600 21px/1.1 "Songti SC",serif;color:var(--gold3)}
.cf-total b small{font:400 11px/1 sans-serif;color:var(--gold-dim)}
.btn-gold{
  position:relative;flex:1;overflow:hidden;height:46px;border-radius:11px;text-align:center;
  font:600 14.5px/46px "Songti SC",serif;letter-spacing:.18em;color:#1d1607;
  background:linear-gradient(135deg,#f8e9c8 0%,#e3c184 38%,#c19a56 72%,#a9813f 100%);
  box-shadow:0 10px 26px -12px rgba(231,202,141,.85),inset 0 1px 0 rgba(255,255,255,.55);
}
.btn-gold::after{
  content:"";position:absolute;top:0;bottom:0;left:-60%;width:45%;
  background:linear-gradient(100deg,transparent,rgba(255,255,255,.55),transparent);
  transform:skewX(-18deg);animation:btnSheen 3.6s ease-in-out infinite;
}
@keyframes btnSheen{0%,68%{left:-60%}88%,100%{left:120%}}
.note{margin:10px 0 2px;font-size:9.5px;line-height:1.7;text-align:center;color:var(--dim2);letter-spacing:.03em}

.busy{padding:46px 0 34px;text-align:center}
.spin{width:44px;height:44px;margin:0 auto 18px;border-radius:50%;border:2px solid rgba(231,202,141,.15);border-top-color:var(--gold);animation:spin .9s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.busy h3{font:600 16px/1.4 "Songti SC",serif;letter-spacing:.08em}
.busy p{margin-top:8px;font-size:11.5px;color:var(--dim)}
.steps{display:flex;align-items:center;justify-content:center;gap:8px;margin-top:22px}
.steps i{width:5px;height:5px;border-radius:50%;background:rgba(255,255,255,.14);transition:.3s}
.steps i.on{background:var(--gold);box-shadow:0 0 8px rgba(231,202,141,.8)}
.steps i.done{background:rgba(231,202,141,.4)}

.done{padding:30px 0 6px;text-align:center;position:relative}
.seal{
  position:relative;width:94px;height:94px;margin:0 auto 20px;border-radius:50%;
  display:flex;flex-direction:column;align-items:center;justify-content:center;
  color:var(--gold3);border:1.5px solid rgba(231,202,141,.75);
  box-shadow:0 0 0 5px rgba(231,202,141,.06),0 0 40px rgba(231,202,141,.22),inset 0 0 26px rgba(231,202,141,.14);
  animation:stamp .55s cubic-bezier(.2,1.5,.4,1) both;transform:rotate(-8deg);
}
.seal::before{content:"";position:absolute;inset:6px;border-radius:50%;border:1px solid rgba(231,202,141,.32)}
.seal b{font:600 21px/1.15 "Songti SC",serif;letter-spacing:.1em}
.seal span{margin-top:5px;font:400 8px/1 -apple-system,sans-serif;letter-spacing:.28em;color:var(--gold-dim)}
@keyframes stamp{0%{transform:scale(1.9) rotate(-18deg);opacity:0}60%{opacity:1}100%{transform:scale(1) rotate(-8deg);opacity:1}}
.done h3{font:600 18px/1.4 "Songti SC",serif;letter-spacing:.1em}
.done .sub{margin-top:9px;font-size:11.5px;line-height:1.8;color:var(--dim)}
.done .gain{margin:18px 0 6px;padding:13px 14px;border-radius:12px;border:1px solid rgba(231,202,141,.2);background:linear-gradient(120deg,rgba(231,202,141,.1),rgba(231,202,141,.02));text-align:left}
.done .gain .g1{font-size:9.5px;letter-spacing:.16em;color:var(--gold-dim)}
.done .gain .g2{margin-top:6px;font:600 15px/1.5 "Songti SC",serif;color:var(--gold3)}
.done .gain .g3{margin-top:5px;font-size:10.5px;color:var(--dim)}
.done .oinfo{margin:14px 0 4px;font-size:9.5px;color:var(--dim2);letter-spacing:.04em;word-break:break-all}
.btn-ghost{
  width:100%;height:44px;margin-top:16px;border-radius:11px;border:1px solid rgba(231,202,141,.3);
  font-size:13px;letter-spacing:.14em;line-height:42px;color:var(--gold);
}
.fail{padding:38px 0 20px;text-align:center}
.fail .fico{width:64px;height:64px;margin:0 auto 18px;border-radius:50%;display:flex;align-items:center;justify-content:center;border:1px solid rgba(224,104,92,.5);background:rgba(224,104,92,.07);font:600 26px/1 "Songti SC",serif;color:#e0685c}
.fail h3{font:600 16px/1.4 "Songti SC",serif}
.fail p{margin-top:9px;font-size:11.5px;line-height:1.7;color:var(--dim)}

/* 订单抽屉 */
.dr-mask{
  position:fixed;inset:0;z-index:85;background:rgba(3,4,6,.55);
  opacity:0;visibility:hidden;transition:opacity .28s ease,visibility .28s;
}
.dr-mask.on{opacity:1;visibility:visible}
.drawer{
  position:fixed;top:0;right:0;bottom:0;z-index:90;width:min(86vw,380px);
  display:flex;flex-direction:column;
  background:linear-gradient(180deg,#11151c,#090b0f);
  border-left:1px solid rgba(231,202,141,.16);box-shadow:-30px 0 60px -30px #000;
  transform:translateX(102%);transition:transform .32s cubic-bezier(.22,.82,.24,1);
}
.drawer.on{transform:translateX(0)}
.dr-head{display:flex;align-items:flex-start;justify-content:space-between;padding:calc(16px + env(safe-area-inset-top)) 18px 14px;border-bottom:1px solid rgba(255,255,255,.06)}
.dr-head h3{font:600 16px/1 "Songti SC",serif;letter-spacing:.16em}
.dr-head p{margin-top:6px;font-size:10px;letter-spacing:.06em;color:var(--dim2)}
.dr-head .sheet-close{position:static}
.dr-list{flex:1;overflow-y:auto;padding:12px 14px calc(20px + env(safe-area-inset-bottom))}
.ord{margin-bottom:9px;padding:12px 13px;border-radius:11px;border:1px solid rgba(255,255,255,.065);background:rgba(255,255,255,.018)}
.ord-top{display:flex;align-items:center;justify-content:space-between;gap:10px}
.ord-name{font:600 13.5px/1.3 "Songti SC",serif;color:#e9e4d7}
.ord-st{flex:0 0 auto;padding:4px 7px;border-radius:3px;font:400 9px/1 sans-serif;letter-spacing:.06em}
.st-delivered{color:#8fd0a8;background:rgba(116,193,147,.1);border:1px solid rgba(116,193,147,.28)}
.st-pending{color:var(--gold);background:rgba(231,202,141,.08);border:1px solid rgba(231,202,141,.28)}
.st-failed{color:#e0685c;background:rgba(224,104,92,.09);border:1px solid rgba(224,104,92,.3)}
.ord-sub{margin-top:7px;font-size:10.5px;line-height:1.6;color:var(--dim)}
.ord-bot{display:flex;align-items:center;justify-content:space-between;margin-top:8px;padding-top:8px;border-top:1px dashed rgba(255,255,255,.055)}
.ord-bot i{font-style:normal;font-size:9.5px;color:var(--dim2)}
.ord-bot b{font:600 13px/1 "Songti SC",serif;color:var(--gold2)}
.dr-empty{padding:60px 0;text-align:center;font-size:11.5px;line-height:2;color:var(--dim2)}
.dr-sum{display:flex;justify-content:space-between;padding:12px 18px calc(12px + env(safe-area-inset-bottom));border-top:1px solid rgba(255,255,255,.06);font-size:10.5px;color:var(--dim2)}
.dr-sum b{font:600 13px/1 "Songti SC",serif;color:var(--gold)}

.toast{
  position:fixed;left:50%;bottom:96px;z-index:120;max-width:80vw;padding:10px 16px;border-radius:9px;
  font-size:12px;letter-spacing:.03em;text-align:center;color:#f0ebe0;
  background:rgba(20,24,31,.96);border:1px solid rgba(231,202,141,.28);
  box-shadow:0 16px 40px -16px #000;opacity:0;visibility:hidden;transform:translate(-50%,14px);transition:.24s ease;
}
.toast.on{opacity:1;visibility:visible;transform:translate(-50%,0)}

@media (max-width:360px){
  .w-main b{font-size:26px}
  .resline{grid-template-columns:repeat(3,1fr);row-gap:9px}
  .rcell:nth-child(4)::before{display:none}
  .sku.wide{gap:10px;padding:12px 12px 12px 11px}
  .sku-art{width:46px;height:46px;border-radius:11px}
  .sku-art svg{width:23px;height:23px}
  .sku-name{font-size:14.5px;gap:4px}
  .sku-reward{font-size:10.5px}
  .lock-txt{max-width:78px;padding:4px 7px;font-size:9px}
  .sku-foot .sku-meta{max-width:52%;font-size:8.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cf-title h3{font-size:15.5px}
}
/* ---- 选将器（同名武将靠阵营区分） ---- */
.hp{margin-top:10px;border:1px solid rgba(214,178,110,.16);border-radius:14px;background:linear-gradient(180deg,rgba(26,29,36,.92),rgba(13,15,20,.92));padding:10px 10px 4px}
.hp-q{width:100%;height:36px;border-radius:10px;border:1px solid rgba(255,255,255,.09);background:rgba(0,0,0,.34);color:var(--txt);font-size:12.5px;padding:0 12px;outline:none;font-family:inherit}
.hp-q::placeholder{color:var(--dim2)}
.hp-q:focus{border-color:rgba(214,178,110,.5)}
.hp-camps{display:flex;flex-wrap:wrap;gap:6px;padding:9px 0 7px}
.hp-camp{flex:0 0 auto;border:1px solid rgba(255,255,255,.1);background:transparent;color:var(--dim);font-size:11.5px;padding:5px 11px;border-radius:999px;font-family:inherit}
.hp-camp.on{color:#1b1408;background:linear-gradient(180deg,#f3dfae,#d8b26a);border-color:transparent;font-weight:600}
.hp-camp i{opacity:.6;font-style:normal;margin-left:4px;font-size:10px}
.hp-list{max-height:36vh;overflow-y:auto;display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:2px 0 8px;-webkit-overflow-scrolling:touch}
.hp-item{display:flex;align-items:center;gap:7px;border:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.02);border-radius:10px;padding:8px 9px;text-align:left;font-family:inherit;min-width:0}
.hp-item.on{border-color:rgba(231,202,141,.78);background:rgba(231,202,141,.12)}
.hp-item .cp{flex:0 0 auto;width:20px;height:20px;line-height:20px;text-align:center;border-radius:6px;font-size:11px;font-style:normal;font-weight:600;color:#0d0f14}
.hp-item .nm{flex:1 1 auto;min-width:0;font-size:12.5px;color:var(--txt);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hp-item .id{flex:0 0 auto;font-size:10px;color:var(--dim2);font-variant-numeric:tabular-nums}
.hp-empty{display:none;padding:18px 0 20px;text-align:center;font-size:12px;color:var(--dim2)}
.cp.c1{background:#b998e0}.cp.c2{background:#7fa4e6}.cp.c3{background:#e07a62}.cp.c4{background:#63bd8b}
.cp.c5{background:#dcb768}.cp.c6{background:#98a0b3}.cp.c0{background:#7d7a74}

/* 帝阙鎏金陈列 */
:root{--bg:#080e13;--panel:#101c22;--gold:#e9c77e;--gold3:#fff0c6;--gold-dim:#c3aa78;--dim:#a7b2b3;--dim2:#77898b;--line:rgba(224,185,107,.23)}
body{background:radial-gradient(ellipse at 50% 0%,#233238 0%,#101a20 35%,#080e13 78%);background-attachment:fixed}
.topbar{padding:12px max(20px,calc((100vw - 1140px)/2));min-height:64px;gap:12px;background:rgba(8,15,20,.95);border-bottom:1px solid var(--line)}
.brand{width:39px;height:39px;flex-basis:39px;border-radius:10px;font-size:22px;box-shadow:0 0 22px #b9833838}
.tb-title{font-size:20px;letter-spacing:.18em}.tb-title small{font-size:9px;color:#b19b70}
.orders-btn{padding:10px 17px;background:#17242a;border-color:#6b5938}
.wrap{max-width:1180px;padding:22px 20px 48px}
.palace-banner{position:relative;isolation:isolate;overflow:hidden;min-height:clamp(245px,32vw,390px);display:flex;align-items:center;border:1px solid #8c713e;border-radius:18px;background:#13282c url('/mall-art/imperial-palace-v1.jpg') center 14%/cover no-repeat;box-shadow:0 20px 55px -24px #000,inset 0 0 0 1px #e9c77e55}
.palace-banner::before{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(90deg,rgba(7,17,22,.94),rgba(7,17,22,.69) 33%,rgba(7,17,22,.08) 70%),linear-gradient(0deg,#07111766,transparent 45%)}
.palace-banner::after{content:"";position:absolute;inset:8px;border:1px solid #edc87955;border-radius:12px;pointer-events:none}
.banner-copy{padding:clamp(24px,5vw,62px);position:relative;z-index:1;max-width:590px}
.banner-kicker{display:inline-flex;align-items:center;gap:8px;color:#e7c47d;font-size:11px;letter-spacing:.24em;font-weight:600}
.banner-kicker::before{content:"";width:22px;height:1px;background:#d9af62}
.banner-copy h1{margin:14px 0 9px;font:700 clamp(32px,5vw,64px)/1.18 "Songti SC","Noto Serif SC",STSong,serif;letter-spacing:.14em;color:#fff1cd;text-shadow:0 3px 20px #0009}
.banner-copy p{color:#d5d4c7;font-size:clamp(12px,1.4vw,16px);letter-spacing:.13em}
.banner-rule{width:94px;height:2px;margin-top:20px;background:linear-gradient(90deg,#ffe09a,#bd8a40,transparent)}
.hero{margin-top:18px;border-radius:14px;padding:17px 20px;background:linear-gradient(115deg,#19292f,#101b21);display:grid;grid-template-columns:1fr auto;gap:12px 24px}
.hero-top{grid-column:1;grid-row:1}.wallet{grid-column:2;grid-row:1;margin:0;padding:0;border:0;min-width:200px}
.resline{grid-column:1/-1;margin:0;padding-top:12px;border-color:#d3b36a26}
.avatar{border-radius:12px;background:linear-gradient(145deg,#66502c,#213c3c);box-shadow:inset 0 0 0 3px #111b20;color:#ffe3a2}
.rcell i{font-size:11px;color:#94a6a6}.rcell b{font-size:14px;color:#e3dcc8}
.strip{margin-top:12px;background:transparent;border:0;color:#ad9c77;justify-content:flex-start;padding:4px 2px}
.tabs{top:64px;margin:10px 0 0;padding:14px 0 10px;gap:8px;background:#0d171d;box-shadow:0 1px 0 var(--line);z-index:20}
.tab{padding:8px 14px;border:1px solid #d4ae6330;border-radius:7px;font:500 13px/1.3 -apple-system,"PingFang SC",sans-serif;letter-spacing:.04em}
.tab.on{background:linear-gradient(135deg,#dfbd76,#a87d39);color:#21170b;border-color:#efce87;font-weight:700}
.tab.on::before,.tab.on::after{display:none}.tab.on em{color:#493718}.tab em{vertical-align:1px;margin-left:5px}
.shelf{grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-top:16px}
.sku.wide{grid-column:auto;display:flex;flex-direction:column;align-items:stretch;gap:0;padding:0;min-width:0;border-radius:14px;background:linear-gradient(155deg,#1b2b31,#10191f);border-color:#a5874e55;box-shadow:0 12px 25px -18px #000,inset 0 1px 0 #e9c77e22}
.sku.wide:hover{border-color:#d9b76d;transform:translateY(-2px)}
.sku.wide .sku-art{position:relative;width:100%;height:clamp(105px,13vw,155px);border:0;border-radius:0;overflow:hidden;background:radial-gradient(ellipse at 50% 55%,#51634966,transparent 65%),linear-gradient(135deg,#25373b,#102127);color:var(--gold)}
.sku-art::before{content:"";position:absolute;inset:9px;border:1px solid #ddb86b30;border-radius:7px;pointer-events:none}
.sku-art.kind-yufu{background:radial-gradient(ellipse at 50% 50%,#2f917e4d,transparent 64%),linear-gradient(135deg,#122a27,#0a1618)}
.sku-art.kind-hufu{background:radial-gradient(ellipse at 50% 55%,#8a622766,transparent 65%),linear-gradient(135deg,#423225,#1c2427)}
.sku-art.kind-hero,.sku-art.kind-hero_bundle,.sku-art.kind-skill{background:radial-gradient(ellipse at 50% 55%,#37767488,transparent 65%),linear-gradient(135deg,#244147,#112329)}
.sku-art.kind-skin{background:radial-gradient(ellipse at 50% 55%,#79534488,transparent 65%),linear-gradient(135deg,#3d3030,#172329)}
.sku.wide .sku-art .product-art{width:clamp(88px,10vw,126px);height:100%;filter:drop-shadow(0 8px 8px #0008);transition:transform .2s}
.sku:hover .product-art{transform:scale(1.05)}
.sku-main{padding:13px 14px 0;gap:5px}.sku-name{font-size:17px;color:#f8e8c4;flex-wrap:wrap}
.sku-reward{white-space:normal;line-height:1.5;min-height:2.9em;color:#bfc9c4;font-size:12px}
.sku-meta{font-size:11px;color:#9eaa9f}.sku-buy{flex-direction:row;align-items:center;justify-content:space-between;margin:12px 14px 14px;padding:11px 0 0;border-top:1px solid #d7b56b33}
.buy-txt{padding:7px 14px;font-weight:600;font-size:12px;border-radius:6px;letter-spacing:.06em}
.sku.wide.cat-hufu::after{display:none}.tag{font-size:10px;padding:3px 7px}
.assure{grid-template-columns:repeat(3,1fr);gap:14px;background:#152229;border-color:var(--line);padding:16px}
.assure div{align-items:flex-start;line-height:1.6}
.cf-art{background:radial-gradient(circle,#40594b,#17292b);overflow:hidden}
.cf-art .product-art{width:52px;height:52px}
@media(max-width:850px){.shelf{grid-template-columns:repeat(3,minmax(0,1fr))}.wrap{padding:16px 16px 36px}}
@media(max-width:640px){
 .topbar{min-height:54px;padding:8px 14px}.brand{width:32px;height:32px;flex-basis:32px;font-size:18px}.tb-title{font-size:16px}.tb-title small{font-size:8px}
 .wrap{padding:10px 10px 30px}.palace-banner{min-height:210px;border-radius:12px;background-position:62% center}
 .palace-banner::before{background:linear-gradient(90deg,#071116e8,#07111680 48%,#07111610)}
 .banner-copy{padding:20px 17px}.banner-copy h1{font-size:30px;letter-spacing:.1em}.banner-copy p{font-size:11px;letter-spacing:.04em}.banner-kicker{font-size:9px}.banner-rule{margin-top:12px}
 .hero{padding:12px;gap:10px;grid-template-columns:1fr}.hero-top,.wallet,.resline{grid-column:1;grid-row:auto}.wallet{min-width:0;border-top:1px solid var(--line);padding-top:10px}.w-main b{font-size:25px}
 .rcell i{font-size:9px}.rcell b{font-size:11px}.tabs{top:54px;gap:6px;overflow-x:auto}.tab{padding:7px 10px;white-space:nowrap}
 .shelf{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:10px}.sku.wide .sku-art{height:100px}.sku.wide .sku-art .product-art{width:85px}
 .sku-main{padding:10px 9px 0}.sku-name{font-size:14px}.sku-reward{font-size:11px}.sku-buy{margin:8px 9px 10px;padding-top:8px}.sku-buy b{font-size:16px}.buy-txt{padding:6px 8px;font-size:10px}.assure{grid-template-columns:1fr}
}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;transition-duration:.01ms!important}}

${mallNav.styles}
body{padding-bottom:calc(68px + env(safe-area-inset-bottom,0px))}
#personalPage[hidden],#shopPage[hidden]{display:none!important}
.personal-card{border:1px solid #705a34;border-radius:18px;padding:22px;background:linear-gradient(135deg,#303126,#17242a 60%,#2c241b);margin-bottom:16px}
.personal-card h1{font:600 28px/1.3 serif;color:#f5d99b;letter-spacing:.12em}
.personal-card .eyebrow{font-size:11px;letter-spacing:.2em;color:#c4a569}
.money-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:18px 0}
.money-grid>div{background:#11191eaa;border:1px solid #67583b;border-radius:12px;padding:14px}
.money-grid span,.personal-card p{font-size:13px;color:#b3aa98}
.money-grid b{display:block;font:600 clamp(21px,5vw,34px)/1.5 Georgia,serif;color:#f4d797;overflow-wrap:anywhere}
.personal-actions{display:flex;gap:9px;flex-wrap:wrap;margin:12px 0}
.personal-actions button,.personal-card form button{border:1px solid #8b7040;background:#3c3020;color:#f4d797;padding:10px 15px;border-radius:10px;cursor:pointer}
.personal-card input{width:100%;border:1px solid #665637;border-radius:8px;background:#10171c;color:#eee;padding:11px;margin:5px 0}
.personal-card details{margin-top:14px;color:#d5c6a6}
.personal-card summary{cursor:pointer}
</style></head>
<body>
<header class="topbar">
  <span class="brand">率</span>
  <div class="tb-title">充值中心<small>IMPERIAL COLLECTION</small></div>
  <button type="button" class="orders-btn" id="cdkBtn">兑换码</button>
  <button type="button" class="orders-btn" id="ordersBtn">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4h12v16l-3-2-3 2-3-2-3 2z"/><path d="M9 9h6M9 13h4"/></svg>
    订单
  </button>
</header>

<main class="wrap">
<div id="shopPage">
  <section class="palace-banner" aria-label="鎏金珍藏">
    <div class="banner-copy"><div class="banner-kicker">率土之滨 · 充值商城</div>
      <h1>鎏金珍藏</h1><p>帝阙灯明，珍藏尽览</p><div class="banner-rule"></div>
    </div>
  </section>
  <section class="hero">
    <div class="hero-top">
      <div class="avatar">${esc(noRole ? '？' : roleName.slice(0, 1))}</div>
      <div class="who">
        <div class="who-name"><span class="nm">${esc(noRole ? '未匹配角色' : roleName)}</span><span class="chip">官方直充</span></div>
        <div class="who-sub">${esc(serverName || '未选择区服')}${level ? '<i>·</i>Lv.' + level : ''}${accountId ? '<i>·</i>ID ' + esc(accountId) : ''}</div>
      </div>
    </div>
    <div class="wallet">
      <div class="w-main">
        <div class="w-label">虎符余额</div>
        <b id="wHufu" title="${esc(thousands(bal.hufu || 0))}">${esc(thousands(bal.hufu || 0))}</b>
      </div>
      <div class="w-side">
        <div class="w-label" style="justify-content:flex-end">玉符</div>
        <b id="wYufu" title="${esc(thousands(bal.yufu || 0))}">${esc(thousands(bal.yufu || 0))}</b>
      </div>
    </div>
    <div class="resline">${resCells}</div>
  </section>

  <div class="strip"><span>游戏邮件领取</span><s></s><span>领取后生效</span><s></s><span>7×24 自动发货</span></div>

  <nav class="tabs" id="tabs">${tabs}</nav>

  <section class="shelf" id="shelf">${cards || '<div class="shelf-empty">暂无可售商品</div>'}</section>

  <div class="assure">
    <div><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v6c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6z"/><path d="M9 12l2 2 4-4"/></svg><span><b>官方直充通道</b>　下单后由游戏服直接写入角色存档</span></div>
    <div><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg><span><b>秒级发信</b>　支付完成即自动发货，无需人工</span></div>
    <div><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16v11H4z"/><path d="M4 10h16M8 15h3"/></svg><span><b>订单可追溯</b>　每笔充值生成独立订单，随时查看</span></div>
  </div>

  <div class="foot">
    虚拟商品到账后不支持退款，请确认角色与区服<br>
    <span>率土之滨 · 官方充值中心</span>　${opts.paymentEnabled ? '支持微信和支付宝安全支付' : '支付通道暂未开通'}
  </div>
</div>
<section id="personalPage" hidden>
  <div class="personal-card">
    <div class="eyebrow">PERSONAL WALLET</div><h1>个人首页</h1>
    <p>${esc(noRole ? '未匹配角色' : roleName)} · ${esc(serverName)}</p>
    <div class="money-grid"><div><span>商城余额</span><b id="walletBalance">—</b></div><div><span>总充值金额</span><b id="walletTotal">—</b></div></div>
    <p id="walletStatus">正在读取钱包</p>
    <div class="personal-actions"><button type="button" id="topupBtn">充值余额</button><button type="button" id="personalOrders">查看订单</button></div>
    <p>总充值金额包含已到账的余额充值和平台直接购买。余额消费不会重复计入。</p>
  </div>
  <div class="personal-card" id="cdkCard">
    <h2 style="color:#f2d69a;font:600 20px serif">CDK 兑换</h2>
    <p>输入兑换码，奖励直接发放到当前角色，即时到账。</p>
    <form id="cdkForm"><input id="cdkCode" autocomplete="off" placeholder="请输入兑换码" required><button type="submit">立即兑换</button></form>
    <p id="cdkResult" style="min-height:20px"></p>
  </div>
  <div class="personal-card">
    <h2 style="color:#f2d69a;font:600 20px serif">支付档案</h2>
    <p>支付档案保存在当前浏览器。更换浏览器前请保存找回码。</p>
    <details><summary>保存支付档案找回码</summary>
      <form id="exportForm"><input id="exportPassword" type="password" autocomplete="current-password" placeholder="支付密码" required><button>验证并显示找回码</button></form>
      <input id="recoveryDisplay" readonly hidden aria-label="支付档案找回码">
    </details>
    <details><summary>从找回码恢复档案</summary>
      <p>恢复将切换当前浏览器的支付档案，请先保存当前档案的找回码。</p>
      <form id="restoreForm"><input id="restoreCode" autocomplete="off" placeholder="64 位找回码" required><input id="restorePassword" type="password" autocomplete="current-password" placeholder="支付密码" required><button>恢复档案</button></form>
    </details>
  </div>
</section>
</main>
${mallNav.markup}
${mallNav.init('shop')}

<div class="mask"  id="mask">
  <div class="sheet" id="sheet">
    <div class="grip"></div>
    <button type="button" class="sheet-close" id="sheetClose">×</button>
    <div class="sheet-inner" id="sheetBody"></div>
  </div>
</div>

<div class="dr-mask" id="drMask"></div>
<aside class="drawer" id="drawer">
  <div class="dr-head">
    <div><h3>我的订单</h3><p id="ordSub">最近 20 笔充值记录</p></div>
    <button type="button" class="sheet-close" id="drawerClose">×</button>
  </div>
  <div class="dr-list" id="ordList"><div class="dr-empty">加载中…</div></div>
  <div class="dr-sum"><span>累计充值</span><b id="ordSum">￥0</b></div>
</aside>

<div class="toast" id="toast"></div>

<script>var __BOOT__ = ${jsonForScript(boot)};</script>
<script>
(function () {
  var B = window.__BOOT__ || {};
  var goods = B.goods || [];
  var heroes = B.heroes || [];
  var heroQ = '';
  var heroCamp = 'all';
  var acc = B.accountId || '';
  var sid = B.serverId || 0;
  var roleName = B.roleName || '角色';
  var noRole = !!B.noRole;
  var balance = B.balance || {};
  var cur = null;
  var selHero = 0;
  var channel = 'wx';
  var order = null;
  var pollN = 0;
  var pollTimer = null;
  var payState = null;
  var payStateLoading = false;
  var walletData = null;
  function yuan(cents) { return '￥' + ((Number(cents) || 0) / 100).toFixed(2); }
  function refreshWallet() {
    if (noRole || !B.paymentEnabled) { $('walletStatus').textContent = '请从游戏内打开商城'; return; }
    ajax('POST', '/api/wallet/summary', { accountId: acc, serverId: sid }, function (st, res) {
      if (st !== 200 || !res.data) {
        $('walletStatus').textContent = '钱包读取失败，请重新进入个人首页重试'; return;
      }
      walletData = res.data;
      $('walletBalance').textContent = yuan(walletData.balance);
      $('walletTotal').textContent = yuan(walletData.totalRecharge);
      $('walletStatus').textContent = walletData.configured ? '余额可用于商城商品购买' : '首次充值或购买时设置支付密码';
    });
  }

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) { var v = Number(n) || 0; return v % 1 ? v.toFixed(2) : String(v); }
  function thousands(n) { return String(Math.round(Number(n) || 0)).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ','); }
  function compact(n) {
    n = Math.round(Number(n) || 0);
    if (n >= 100000000) return (n / 100000000).toFixed(n % 100000000 ? 1 : 0) + '亿';
    if (n >= 10000) return (n / 10000).toFixed(n % 10000 ? 1 : 0) + '万';
    return String(n);
  }
  function goodById(id) {
    for (var i = 0; i < goods.length; i++) if (String(goods[i].goodId) === String(id)) return goods[i];
    return null;
  }
  function toast(t) {
    var el = $('toast'); el.textContent = t; el.className = 'toast on';
    clearTimeout(el._t); el._t = setTimeout(function () { el.className = 'toast'; }, 2200);
  }
  function ajax(method, url, body, cb) {
    var x = new XMLHttpRequest();
    x.open(method, url, true);
    if (body) x.setRequestHeader('Content-Type', 'application/json');
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      var data = null;
      try { data = JSON.parse(x.responseText); } catch (e) {}
      cb(x.status, data || {}, x.responseText);
    };
    x.send(body ? JSON.stringify(body) : null);
  }

  function paintBalance(b) {
    if (!b) return;
    balance = b;
    if ($('wHufu')) { $('wHufu').textContent = thousands(b.hufu || 0); $('wHufu').title = thousands(b.hufu || 0); }
    if ($('wYufu')) { $('wYufu').textContent = thousands(b.yufu || 0); $('wYufu').title = thousands(b.yufu || 0); }
    var cells = document.querySelectorAll('[data-bal]');
    for (var i = 0; i < cells.length; i++) {
      var k = cells[i].getAttribute('data-bal');
      cells[i].textContent = compact(b[k] || 0);
      cells[i].title = thousands(b[k] || 0);
    }
  }
  function refreshGoods() {
    if (!acc) return;
    ajax('GET', '/api/goods?accountId=' + encodeURIComponent(acc) + '&serverId=' + sid, null, function (st, res) {
      if (st !== 200 || !res || !res.data) return;
      goods = res.data;
      paintBalance(res.balance);
      for (var i = 0; i < goods.length; i++) paintCard(goods[i]);
    });
  }
  function paintCard(g) {
    var el = document.querySelector('.sku[data-id="' + g.goodId + '"]');
    if (!el) return;
    var lim = el.querySelector('[data-lim]');
    if (lim) {
      if (g.kind === 'skin' && g.owned) lim.textContent = g.applied ? '已拥有 · 使用中' : '已拥有 · 点击应用';
      else if (g.kind === 'skin' && g.limitType === 'once') lim.textContent = '永久限购 1 次';
      else if (g.test) lim.textContent = '不限购';
      else if (g.limitType === 'once') lim.textContent = g.boughtTotal ? '已购买 · 永久限购 1 次' : '永久限购 1 次';
      else if (g.limitType === 'daily') lim.textContent = '今日 ' + (g.boughtToday || 0) + '/' + (g.limit || 0) + ' 次';
    }
    if (g.soldOut) el.classList.add('is-out'); else el.classList.remove('is-out');
    if (g.locked) el.classList.add('is-locked'); else el.classList.remove('is-locked');
    var veil = el.querySelector('.sku-veil');
    if (veil && !g.locked && !g.soldOut) {
      veil.parentNode.removeChild(veil);
      el.setAttribute('data-locked', '0');
      el.setAttribute('data-out', '0');
    }
    var buy = el.querySelector('.sku-buy');
    if (buy && g.pendingDelivery) {
      buy.innerHTML = '<span class="lock-txt">请到邮件领取</span>';
    } else if (buy && g.kind === 'skin' && g.owned) {
      buy.innerHTML = '<i class="buy-txt">' + (g.applied ? '使用中' : '应用外观') + '</i>';
    } else if (buy && buy.querySelector('.lock-txt') && !g.locked && !g.soldOut) {
      var price = Number(g.price) || 0;
      buy.innerHTML = (price > 0 ? '<b><i class="cny">￥</i>' + money(price) + '</b>' : '<b class="free">免费</b>')
        + '<i class="buy-txt">' + (price > 0 ? '购买' : '领取') + '</i>';
    }
  }

  var tabs = document.querySelectorAll('.tab');
  for (var t = 0; t < tabs.length; t++) {
    tabs[t].onclick = function () {
      for (var i = 0; i < tabs.length; i++) tabs[i].classList.remove('on');
      this.classList.add('on');
      var cat = this.getAttribute('data-cat');
      var cells = document.querySelectorAll('.sku');
      var vis = 0;
      for (var j = 0; j < cells.length; j++) {
        var show = (cat === 'all' || cells[j].getAttribute('data-cat') === cat);
        cells[j].style.display = show ? '' : 'none';
        if (show) vis++;
      }
      var shelf = $('shelf');
      var empty = shelf.querySelector('.shelf-empty');
      if (!vis && !empty) {
        empty = document.createElement('div');
        empty.className = 'shelf-empty';
        empty.textContent = '该分类暂无商品';
        shelf.appendChild(empty);
      } else if (vis && empty) {
        empty.parentNode.removeChild(empty);
      }
    };
  }

  var mask = $('mask');
  function openSheet() { mask.className = 'mask on'; }
  function closeSheet() {
    if (mask.className.indexOf('on') < 0) return;
    mask.className = 'mask';
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    if (order && order.status === 'delivered') refreshGoods();
  }
  $('sheetClose').onclick = closeSheet;
  mask.onclick = function (e) { if (e.target === mask) closeSheet(); };

  function artOf(kind) {
    var node = document.querySelector('.sku[data-kind="' + kind + '"] .sku-art');
    return node ? node.innerHTML : '';
  }
  function resKeyOf(g) {
    var n = String(g.name || '');
    if (n.indexOf('木') >= 0) return 'wood';
    if (n.indexOf('石') >= 0) return 'stone';
    if (n.indexOf('铁') >= 0) return 'iron';
    if (n.indexOf('粮') >= 0) return 'food';
    return '';
  }
  function payItem(ch, name, sub, ch2) {
    return '<button type="button" class="pay' + (channel === ch ? ' on' : '') + '" data-ch="' + ch + '">'
      + '<span class="pay-ic ' + ch + '">' + ch2 + '</span>'
      + '<span class="pay-t">' + name + '<i>' + sub + '</i></span>'
      + '<span class="radio"></span></button>';
  }
  function heroLabel(hid) {
    for (var i = 0; i < heroes.length; i++) if (Number(heroes[i].id) === Number(hid)) return heroes[i].name + ' · ' + (heroes[i].campName || '未定');
    return String(hid || '');
  }

  function heroSelector() {
    if (!heroes.length) return '';
    return '<div class="pay-title">指定武将（同名武将按阵营区分 · 到账满进阶）</div>'
      + '<div class="rows"><div class="row"><span>已选武将</span><b id="heroPick">' + (selHero ? heroLabel(selHero) : '未选择') + '</b></div></div>'
      + '<div class="hp">'
      + '<input id="heroQ" class="hp-q" placeholder="搜索武将名 / 武将ID" autocomplete="off" />'
      + heroCampBar()
      + '<div class="hp-list" id="heroList"></div>'
      + '<div class="hp-empty" id="heroEmpty">没有匹配的武将，换个关键词试试</div>'
      + '</div>';
  }

  function heroCampBar() {
    var order = [['all', '全部'], ['2', '魏'], ['3', '蜀'], ['4', '吴'], ['5', '群'], ['1', '汉'], ['6', '晋']];
    var h = '<div class="hp-camps">';
    for (var i = 0; i < order.length; i++) {
      var k = order[i][0];
      var n = k === 'all' ? heroes.length : 0;
      if (k !== 'all') for (var t = 0; t < heroes.length; t++) if (String(heroes[t].camp) === k) n++;
      if (k !== 'all' && !n) continue;
      h += '<button type="button" class="hp-camp' + (heroCamp === k ? ' on' : '') + '" data-camp="' + k + '">' + order[i][1] + '<i>' + n + '</i></button>';
    }
    return h + '</div>';
  }

  function paintHeroList() {
    var box = $('heroList');
    if (!box) return;
    var q = String(heroQ || '').trim().toLowerCase();
    var out = '';
    var n = 0;
    for (var i = 0; i < heroes.length; i++) {
      var h = heroes[i];
      if (heroCamp !== 'all' && String(h.camp) !== heroCamp) continue;
      if (q && String(h.name).toLowerCase().indexOf(q) < 0 && String(h.id).indexOf(q) < 0) continue;
      n++;
      out += '<button type="button" class="hp-item' + (Number(h.id) === Number(selHero) ? ' on' : '') + '" data-hid="' + h.id + '">'
        + '<i class="cp c' + (Number(h.camp) || 0) + '">' + esc(h.campName || '—') + '</i>'
        + '<span class="nm">' + esc(h.name) + '</span>'
        + '<em class="id">#' + h.id + '</em></button>';
    }
    box.innerHTML = out;
    var empty = $('heroEmpty');
    if (empty) empty.style.display = n ? 'none' : 'block';
    var items = box.querySelectorAll('.hp-item');
    for (var k = 0; k < items.length; k++) {
      items[k].onclick = function () {
        selHero = Number(this.getAttribute('data-hid'));
        var all = box.querySelectorAll('.hp-item');
        for (var m = 0; m < all.length; m++) all[m].classList.remove('on');
        this.classList.add('on');
        $('heroPick').textContent = heroLabel(selHero);
      };
    }
  }

  function bindHeroPicker() {
    heroQ = '';
    heroCamp = 'all';
    paintHeroList();
    var q = $('heroQ');
    if (q) q.oninput = function () { heroQ = this.value; paintHeroList(); };
    var cs = document.querySelectorAll('.hp-camp');
    for (var i = 0; i < cs.length; i++) {
      cs[i].onclick = function () {
        for (var j = 0; j < cs.length; j++) cs[j].classList.remove('on');
        this.classList.add('on');
        heroCamp = this.getAttribute('data-camp');
        paintHeroList();
      };
    }
  }

  function paintPayPassword() {
    var box = $('payPasswordBox');
    if (!box) return;
    if (payState === null) {
      box.innerHTML = '<div class="note">正在读取支付密码状态…</div>';
    } else if (payState === 'error') {
      box.innerHTML = '<div class="note">支付密码服务暂不可用 <button type="button" id="retryPayState">重试</button></div>';
      $('retryPayState').onclick = loadPayState;
    } else {
      box.innerHTML = '<div class="pay-title">' + (payState ? '验证支付密码' : '首次设置支付密码') + '</div><div class="rows">'
        + '<input id="payPassword" type="password" autocomplete="' + (payState ? 'current-password' : 'new-password') + '" placeholder="输入支付密码（6 至 64 位）" style="width:100%;padding:10px;margin:4px 0">'
        + (payState ? '' : '<input id="payConfirm" type="password" autocomplete="new-password" placeholder="再次输入支付密码" style="width:100%;padding:10px;margin:4px 0">')
        + '</div><div class="note">支付密码保存在当前浏览器的角色支付档案中。</div>';
    }
  }
  function loadPayState() {
    if (payStateLoading) return;
    payStateLoading = true; payState = null; paintPayPassword();
    ajax('POST', '/api/shujie/password-status', { accountId: acc, serverId: sid }, function (st, res) {
      payStateLoading = false;
      payState = st === 200 && res.code === 200 ? !!res.configured : 'error';
      paintPayPassword();
      if (payState !== 'error') refreshWallet();
    });
  }

  function sheetConfirm() {
    var g = cur;
    var free = (Number(g.price) || 0) <= 0;
    var html = '';
    html += '<div class="cf-head">';
    html += '<span class="cf-art">' + artOf(g.kind) + '</span>';
    html += '<div class="cf-title"><h3>' + esc(g.name) + '</h3><p>' + esc(g.rewardText || g.desc || '') + '</p></div>';
    html += '<div class="cf-price' + (free ? ' free' : '') + '">' + (free ? '免费' : '<i>￥</i>' + money(g.price)) + '</div>';
    html += '</div><div class="rows">';
    html += '<div class="row"><span>到账内容</span><b>' + esc(g.rewardText || g.desc || '-') + '</b></div>';
    html += '<div class="row"><span>购买份数</span><b>1 份</b></div>';
    html += '<div class="row"><span>发放角色</span><b>' + esc(roleName) + '　' + esc(B.serverName || '') + '</b></div>';
    if (g.kind === 'hufu' || g.kind === 'yufu') {
      var isYufu = g.kind === 'yufu';
      var beforeBal = Number(isYufu ? balance.yufu : balance.hufu) || 0;
      var after = beforeBal + (Number(g.amount) || 0);
      html += '<div class="row"><span>到账后' + (isYufu ? '玉符' : '虎符') + '</span><b class="arrow">' + thousands(beforeBal) + '<i>→</i><em>' + thousands(after) + '</em></b></div>';
    }
    if (g.limitType === 'daily') html += '<div class="row"><span>今日限购</span><b>' + (g.boughtToday || 0) + ' / ' + (g.limit || 0) + ' 次</b></div>';
    if (g.limitType === 'once' && !(g.kind === 'skin' && g.owned)) html += '<div class="row"><span>限购</span><b>永久 1 次</b></div>';
    if (g.kind === 'skin' && g.owned) html += '<div class="row"><span>外观状态</span><b>' + (g.applied ? '使用中 · 可重复应用' : '已拥有 · 点击直接切换') + '</b></div>';
    html += '</div>';
    if (g.pickHero) html += heroSelector();
    if (!free) {
      if (B.paymentEnabled) {
        html += '<div class="pay-title">支付方式</div><div class="pay-list">'
          + payItem('wx', '微信支付', '使用微信完成付款', '微')
          + payItem('ali', '支付宝', '使用支付宝完成付款', '支')
          + payItem('bal', '商城余额', walletData ? '可用 ' + yuan(walletData.balance) : '使用商城余额支付', '余') + '</div>';
        html += '<div id="payPasswordBox"></div>';
      } else html += '<div class="note">支付通道暂未开通，请稍后再试。</div>';
    }
    var ownedSkin = g.kind === 'skin' && g.owned;
    html += '<div class="cf-foot"><div class="cf-total"><i>' + (ownedSkin ? '外观切换' : '合计') + '</i><b>' + (ownedSkin ? '已拥有' : (free ? '￥0' : '<small>￥</small>' + money(g.price))) + '</b></div>';
    html += '<button type="button" class="btn-gold" id="doPay">' + (ownedSkin ? '应用外观' : (free ? '确认领取' : '立即支付')) + '</button></div>';
    html += '<div class="note">' + (ownedSkin ? '已拥有该外观，无需再次付费，点击后立即切换外观。'
      : (g.kind === 'border' ? '选择武将后直接解锁，无需完成武将成就。' : free ? '测试商品不产生任何费用，确认后发送至游戏邮件。'
      : '支付完成后奖励发送至游戏邮件，领取后生效。')) + '</div>';
    $('sheetBody').innerHTML = html;
    if (!free && B.paymentEnabled) {
      paintPayPassword();
      if (payState === null) loadPayState();
    }

    var pays = document.querySelectorAll('.pay');
    for (var i = 0; i < pays.length; i++) {
      pays[i].onclick = function () {
        for (var j = 0; j < pays.length; j++) pays[j].classList.remove('on');
        this.classList.add('on');
        channel = this.getAttribute('data-ch');
      };
    }
    if (g.pickHero) bindHeroPicker();
    $('doPay').onclick = submit;
  }

  function sheetBusy(title, sub, step) {
    var s = '<div class="busy"><div class="spin"></div><h3>' + esc(title) + '</h3><p>' + esc(sub || '') + '</p><div class="steps">';
    s += '<i class="' + (step >= 1 ? 'done' : 'on') + '"></i>';
    s += '<i class="' + (step >= 2 ? 'done' : (step === 1 ? 'on' : '')) + '"></i>';
    s += '<i class="' + (step >= 3 ? 'done' : (step === 2 ? 'on' : '')) + '"></i>';
    s += '</div></div>';
    $('sheetBody').innerHTML = s;
  }

  function balHint(b, g) {
    var k = String(g.kind || '');
    if (k === 'reserve') return '当前预备兵 ' + thousands(b.reserve || 0);
    if (k === 'skill') return '当前战法经验 ' + thousands(b.skill || 0);
    if (k === 'res') {
      var rk = resKeyOf(g);
      var nm = { wood: '木材', stone: '石头', iron: '铁', food: '粮食' }[rk] || '资源';
      return '当前' + nm + ' ' + thousands(b[rk] || 0);
    }
    if (k === 'resall') return '当前木材 ' + thousands(b.wood || 0) + '　粮食 ' + thousands(b.food || 0);
    if (k === 'hero') return '已加入武将列表 · 回到游戏武将页即可上阵';
    if (k === 'yufu') return '当前玉符 ' + thousands(b.yufu || 0);
    if (k === 'skin') return '外观已切换 · 返回游戏即可看到新效果';
    return '当前虎符 ' + thousands(b.hufu || 0);
  }

  function sheetDone(o) {
    if (o.kind === 'wallet_topup') {
      $('sheetBody').innerHTML = '<div class="done"><h3>余额充值成功</h3><div class="sub">' + esc(o.rewardText || '') + '</div><button class="btn-ghost" id="doneClose">完成</button></div>';
      $('doneClose').onclick = function () { closeSheet(); showTab('personal', true); refreshWallet(); };
      refreshWallet(); return;
    }
    var g = goodById(o.goodId) || cur || {};
    var gain = o.rewardText || g.rewardText || '';
    if (g.kind === 'border') { $('sheetBody').innerHTML = '<div class="done"><h3>御龙卡框已解锁</h3><div class="sub">返回游戏武将详情选择卡框佩戴。</div><button class="btn-ghost" id="doneClose">完成</button></div>'; $('doneClose').onclick=function(){closeSheet();refreshGoods();}; return; }
    var s = '<div class="done"><div class="seal"><b>已发信</b><span>DELIVERED</span></div>';
    if (g.kind === 'skin') s += '<h3>外观已发送至邮件</h3><div class="sub">请领取后为角色「' + esc(roleName) + '」切换外观<br>' + esc(B.serverName || '') + ' · 请返回游戏查看</div>';
    else s += '<h3>支付成功</h3><div class="sub">奖励已发送至角色邮件「' + esc(roleName) + '」<br>' + esc(B.serverName || '') + ' · 请返回游戏查看</div>';
    s += '<div class="gain"><div class="g1">本次奖励</div><div class="g2">' + esc(gain) + '</div>';
    s += '</div><div class="oinfo">订单号 ' + esc(o.orderSn || '-') + '</div>';
    s += '<button type="button" class="btn-ghost" id="doneClose">完 成</button></div>';
    $('sheetBody').innerHTML = s;
    $('doneClose').onclick = function () { closeSheet(); refreshGoods(); };
    if (o.balance) paintBalance(o.balance);
  }

  function sheetFail(msg) {
    var s = '<div class="fail"><div class="fico">!</div><h3>发货未完成</h3><p>' + esc(msg || '请稍后在订单中查看，或联系客服处理') + '</p>'
      + '<button type="button" class="btn-ghost" id="failClose">关 闭</button></div>';
    $('sheetBody').innerHTML = s;
    $('failClose').onclick = function () { closeSheet(); refreshGoods(); };
  }

  function verifyPayment(done) {
    if (payState === null || payState === 'error' || !$('payPassword')) { toast('请先读取支付密码状态'); return; }
    var password = $('payPassword').value, confirm = payState ? '' : $('payConfirm').value;
    if (password.length < 6 || password.length > 64) { toast('支付密码须为 6 至 64 位'); return; }
    if (!payState && password !== confirm) { toast('两次支付密码不一致'); return; }
    if ($('doPay')) $('doPay').disabled = true;
    ajax('POST', '/api/shujie/password-verify', { accountId: acc, serverId: sid, password: password,
      confirm: confirm, mode: payState ? 'verify' : 'setup' }, function (st, res) {
      if (st !== 200 || res.code !== 200) {
        if ($('doPay')) $('doPay').disabled = false;
        if (st === 409) loadPayState();
        toast(res.msg || '支付密码验证失败'); return;
      }
      payState = true;
      if ($('payPassword')) $('payPassword').value = '';
      done();
    });
  }

  function submit() {
    if (!cur) return;
    if (noRole) { toast('未匹配到角色，请从游戏内入口进入'); return; }
    if (cur.locked) { toast(cur.lockReason || '该商品尚未解锁'); return; }
    if (cur.soldOut) { toast('该商品已售罄'); return; }
    if (cur.kind === 'skin' && cur.owned) {
      sheetBusy('正在应用外观', '正在刷新外观效果…', 2);
      ajax('POST', '/api/skin/apply', { goodId: cur.goodId, accountId: acc, serverId: sid }, function (st, res) {
        if (st !== 200 || !res || res.code !== 200) { sheetFail((res && res.msg) || '应用外观失败，请重试'); return; }
        refreshGoods();
        sheetDone({ goodId: cur.goodId, rewardText: (res.data && res.data.rewardText) || cur.rewardText, orderSn: '已有外观 · 免单应用', balance: balance });
      });
      return;
    }
    if (cur.pickHero && !selHero) { toast('请先选择要指定的武将'); return; }
    if (cur.kind === 'border') {
      sheetBusy('正在解锁卡框', '请稍候…', 2);
      ajax('POST','/api/border/claim',{accountId:acc,serverId:sid,heroId:selHero},function(st,res) {
        if(st!==200 || !res || res.code!==200) { sheetFail((res&&res.msg)||'解锁失败'); return; }
        sheetDone({goodId:cur.goodId,rewardText:res.data.rewardText,orderSn:'卡框已解锁',balance:balance});
      });
      return;
    }

    if (Number(cur.price) > 0) {
      if (!B.paymentEnabled) { toast('支付通道暂未开通'); return; }
      if (payState === null || payState === 'error') { toast('请先读取支付密码状态'); return; }
      verifyPayment(function () { createOrder(); });
      return;
    }
    createOrder();
  }

  function createOrder() {
    sheetBusy('正在创建订单', '请稍候…', 1);
    var body = { goodId: cur.goodId, accountId: acc, serverId: sid, paymentMethod: channel === 'bal' ? 'balance' : 'platform' };
    if (cur.pickHero && selHero) body.heroId = selHero;

    ajax('POST', '/api/order/create', body, function (st, res) {
      if (st !== 200 || !res || res.code !== 200 || !res.data) {
        sheetFail((res && res.msg) || '下单失败，请重试');
        return;
      }
      order = res.data;
      if (order.payChannel === 'balance') {
        if (order.status === 'delivered') sheetDone(order);
        else { sheetBusy('余额支付成功', '正在确认发货结果…', 2); pollN = 0; poll(order.orderSn); }
        refreshWallet(); return;
      }
      if (Number(order.price) > 0) { checkoutOrder(); return; }
      sheetBusy('支付通道处理中', '正在确认支付结果…', 2);
      ajax('POST', '/api/pay/mock', { orderSn: order.orderSn, channel: channel }, function (st2, res2) {
        if (st2 !== 200 || !res2 || !res2.data) {
          sheetFail((res2 && res2.msg) || '支付失败，请重试');
          return;
        }
        order = res2.data;
        if (order.status === 'delivered') sheetDone(order);
        else if (order.status === 'failed') sheetFail(order.error || (Number(order.price) > 0 ? '支付后发货异常，请联系客服处理' : '发货失败'));
        else { pollN = 0; poll(order.orderSn); }
      });
    });
  }

  function checkoutOrder() {
    sheetBusy('正在前往支付', '请在支付平台完成付款。', 2);
    ajax('POST', '/api/shujie/checkout', { orderSn: order.orderSn, type: channel === 'ali' ? 'alipay' : 'wxpay' }, function (st, res) {
      if (st !== 200 || !res.data || !res.data.fields) { sheetFail(res.msg || '支付下单失败'); return; }
      var f = document.createElement('form');
      f.method = 'POST'; f.action = res.data.url;
      Object.keys(res.data.fields).forEach(function (k) {
        var i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = res.data.fields[k]; f.appendChild(i);
      });
      document.body.appendChild(f); f.submit();
    });
  }
  function topupSheet() {
    if (noRole || !B.paymentEnabled) { toast('支付通道暂不可用'); return; }
    channel = 'wx'; cur = null; order = null;
    $('sheetBody').innerHTML = '<h2 style="color:#f3d598">充值商城余额</h2>'
      + '<div class="pay-title">充值金额（元）</div><div class="rows">'
      + '<input id="topupAmount" type="number" min="0.1" max="5000" step="0.01" value="10" style="width:100%;padding:12px">'
      + '<div class="personal-actions">' + [10,30,50,100,200,500].map(function (n) {
          return '<button type="button" data-amount="' + n + '">' + n + '元</button>'; }).join('') + '</div></div>'
      + '<div class="pay-title">支付方式</div><div class="pay-list">'
      + payItem('wx','微信支付','使用微信完成付款','微') + payItem('ali','支付宝支付','使用支付宝完成付款','支') + '</div>'
      + '<div id="payPasswordBox"></div><div class="cf-foot"><button type="button" class="btn-gold" id="doPay">确认充值</button></div>';
    paintPayPassword(); if (payState === null) loadPayState();
    $('sheetBody').querySelectorAll('[data-amount]').forEach(function (el) {
      el.onclick = function () { $('topupAmount').value = el.dataset.amount; };
    });
    $('sheetBody').querySelectorAll('.pay').forEach(function (el) {
      el.onclick = function () {
        $('sheetBody').querySelectorAll('.pay').forEach(function (x) { x.classList.remove('on'); });
        el.classList.add('on'); channel = el.dataset.ch;
      };
    });
    $('doPay').onclick = function () {
      var amount = $('topupAmount').value;
      if (!/^[0-9]{1,4}([.][0-9]{1,2})?$/.test(amount) || Number(amount) < 0.1 || Number(amount) > 5000) {
        toast('请输入 0.10 至 5000 元，最多两位小数'); return;
      }
      verifyPayment(function () {
        sheetBusy('正在创建充值订单', '请稍候…', 1);
        ajax('POST', '/api/wallet/topup', { accountId: acc, serverId: sid, amount: amount }, function (st, res) {
          if (st !== 200 || !res.data) { sheetFail(res.msg || '充值下单失败'); return; }
          order = res.data; checkoutOrder();
        });
      });
    };
    openSheet();
  }

  function poll(sn) {
    if (pollN++ > 18) {
      sheetBusy('等待支付结果', '可在我的订单中查看最新状态。', 3);
      setTimeout(function () { sheetFail('支付结果仍在确认，请稍后在我的订单中查看'); }, 1600);
      return;
    }
    pollTimer = setTimeout(function () {
      ajax('GET', '/api/order/' + encodeURIComponent(sn), null, function (st, res) {
        if (st === 200 && res && res.data) {
          order = res.data;
          if (order.status === 'delivered') { sheetDone(order); return; }
          if (order.status === 'failed') { sheetFail(order.error || (Number(order.price) > 0 ? '支付后发货异常，请联系客服处理' : '发货失败')); return; }
        }
        poll(sn);
      });
    }, 700);
  }

  document.getElementById('shelf').addEventListener('click', function (e) {
    var el = e.target;
    while (el && el !== this && !el.getAttribute('data-id')) el = el.parentNode;
    if (!el || el === this) return;
    var g = goodById(el.getAttribute('data-id'));
    if (!g) return;
    if (noRole) { toast('未匹配到角色，请从游戏内充值入口进入'); return; }
    if (g.locked) { toast(g.lockReason || '该商品尚未解锁'); return; }
    if (g.soldOut) { toast(g.pendingDelivery ? '请到游戏邮件领取' : (g.limitType === 'once' && g.boughtTotal ? '该商品已购买' : '该商品已售罄')); return; }
    cur = g; selHero = 0; channel = 'wx'; order = null;
    sheetConfirm(); openSheet();
  });

  var drawer = $('drawer');
  function orderStatus(s) {
    if (s === 'delivered') return ['已到账', 'st-delivered'];
    if (s === 'failed') return ['发货失败', 'st-failed'];
    if (s === 'paid') return ['发货中', 'st-pending'];
    return ['待支付', 'st-pending'];
  }
  function timeStr(ts) {
    if (!ts) return '-';
    var d = new Date(ts);
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function loadOrders() {
    if (!acc) { $('ordList').innerHTML = '<div class="dr-empty">未匹配到账号</div>'; return; }
    $('ordList').innerHTML = '<div class="dr-empty">加载中…</div>';
    if (payState === null) {
      if (!payStateLoading) loadPayState();
      setTimeout(loadOrders, 400); return;
    }
    if (!payState || payState === 'error') { $('ordList').innerHTML = '<div class="dr-empty">暂无当前支付档案的订单</div>'; return; }
    ajax('POST', '/api/wallet/orders', { accountId: acc, serverId: sid }, function (st, res) {
      if (st !== 200 || !res || !res.data) { $('ordList').innerHTML = '<div class="dr-empty">订单加载失败</div>'; return; }
      var list = res.data || [];
      if (!list.length) {
        $('ordList').innerHTML = '<div class="dr-empty">暂无充值记录<br>选择心仪商品开始充值</div>';
        $('ordSum').textContent = '￥0';
        $('ordSub').textContent = '最近 20 笔充值记录';
        return;
      }
      var html = '', sum = 0, cnt = 0;
      for (var i = 0; i < list.length; i++) {
        var o = list[i];
        var stt = orderStatus(o.status);
        if (o.status === 'delivered') { sum += Number(o.price) || 0; cnt++; }
        html += '<div class="ord"><div class="ord-top"><span class="ord-name">' + esc(o.name || '商品') + '</span><span class="ord-st ' + stt[1] + '">' + stt[0] + '</span></div>';
        html += '<div class="ord-sub">' + esc(o.rewardText || '') + (o.error ? '<br><span style="color:#e0685c">' + esc(o.error) + '</span>' : '') + '</div>';
        html += '<div class="ord-bot"><i>' + timeStr(o.createdAt) + '　' + esc(o.orderSn || '') + '</i><b>￥' + money(o.price) + '</b></div></div>';
      }
      $('ordList').innerHTML = html;
      $('ordSum').textContent = '￥' + money(sum);
      $('ordSub').textContent = '共 ' + list.length + ' 笔 · 成功 ' + cnt + ' 笔';
    });
  }
  function openDrawer() { drawer.className = 'drawer on'; $('drMask').className = 'dr-mask on'; loadOrders(); }
  function closeDrawer() { drawer.className = 'drawer'; $('drMask').className = 'dr-mask'; }
  $('ordersBtn').onclick = openDrawer;
  $('drawerClose').onclick = closeDrawer;
  $('drMask').onclick = closeDrawer;
  drawer.addEventListener('click', function (e) { e.stopPropagation(); });

  function showTab(tab, push) {
    var personal = tab === 'personal';
    $('shopPage').hidden = personal; $('personalPage').hidden = !personal;
    window.setMallNav(personal ? 'personal' : 'shop');
    if (push) {
      var u = new URL(location.href); u.searchParams.delete('paidOrder');
      if (personal) u.searchParams.set('tab','personal'); else u.searchParams.delete('tab');
      history.pushState({}, '', u);
    }
    window.scrollTo(0,0);
    if (personal) {
      if (payState === null) loadPayState(); else refreshWallet();
    }
  }
  document.querySelectorAll('.mall-bottom-nav [data-mall-tab]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      var tab = a.dataset.mallTab;
      if (tab === 'rank' || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault(); showTab(tab, true);
    });
  });
  window.addEventListener('popstate', function () {
    showTab(new URLSearchParams(location.search).get('tab') === 'personal' ? 'personal' : 'shop', false);
  });
  if ($('cdkBtn')) $('cdkBtn').onclick = function () {
    showTab('personal', true);
    setTimeout(function () {
      var el = $('cdkCode');
      if (el) el.focus();
      var card = $('cdkCard');
      if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };
  if ($('cdkForm')) $('cdkForm').onsubmit = function (e) {
    e.preventDefault();
    if (noRole) { toast('未匹配到角色，请从游戏内入口进入'); return; }
    var input = $('cdkCode');
    var code = String(input.value || '').trim().toUpperCase();
    if (!code) { toast('请输入兑换码'); return; }
    var btn = this.querySelector('button');
    if (btn && btn.disabled) return;
    if (btn) btn.disabled = true;
    var out = $('cdkResult');
    out.style.color = '#b3aa98';
    out.textContent = '正在兑换…';
    ajax('POST', '/api/cdk/redeem', { code: code }, function (st, res) {
      if (btn) btn.disabled = false;
      if (st !== 200 || !res || res.code !== 200 || !res.data) {
        out.style.color = '#e0685c';
        out.textContent = (res && res.msg) || '兑换失败，请稍后重试';
        toast(out.textContent);
        return;
      }
      out.style.color = '#74c193';
      out.textContent = '兑换成功：' + (res.data.rewardText || '');
      input.value = '';
      toast('兑换成功');
      if (res.data.balance) paintBalance(res.data.balance);
      refreshGoods();
    });
  };
  $('topupBtn').onclick = topupSheet;
  $('personalOrders').onclick = openDrawer;
  $('exportForm').onsubmit = function (e) {
    e.preventDefault();
    if (!payState) { toast('请先设置支付密码'); return; }
    var password = $('exportPassword').value;
    ajax('POST', '/api/shujie/password-verify', { accountId: acc, serverId: sid, password: password, mode: 'verify' }, function (st, res) {
      $('exportPassword').value = '';
      if (st !== 200 || res.code !== 200) { toast(res.msg || '验证失败'); return; }
      ajax('POST', '/api/shujie/profile-export', { accountId: acc, serverId: sid }, function (s, r) {
        if (s !== 200 || !r.recoveryCode) { toast(r.msg || '获取失败'); return; }
        $('recoveryDisplay').hidden = false; $('recoveryDisplay').value = r.recoveryCode; $('recoveryDisplay').select();
        toast('请复制并妥善保存找回码');
      });
    });
  };
  $('restoreForm').onsubmit = function (e) {
    e.preventDefault();
    ajax('POST', '/api/shujie/profile-restore', { accountId: acc, serverId: sid,
      recoveryCode: $('restoreCode').value, password: $('restorePassword').value }, function (st, res) {
      $('restorePassword').value = '';
      if (st !== 200 || res.code !== 200) { toast(res.msg || '恢复失败'); return; }
      $('restoreCode').value = ''; $('recoveryDisplay').value = ''; $('recoveryDisplay').hidden = true;
      payState = null; loadPayState(); toast('支付档案已恢复');
    });
  };
  showTab(new URLSearchParams(location.search).get('tab') === 'personal' ? 'personal' : 'shop', false);
  if (!noRole) refreshGoods();
  var returnedOrder = new URLSearchParams(window.location.search).get('paidOrder');
  if (returnedOrder && /^SN[a-f0-9]{32}$/.test(returnedOrder)) {
    openSheet(); sheetBusy('正在查询支付结果', '请稍候…', 2); pollN = 0; poll(returnedOrder);
  }
})();
</script>
</body></html>`;
}

module.exports = { page };
