'use strict';
const styles = `
.mall-bottom-nav{position:fixed;z-index:30;bottom:0;left:0;right:0;padding:5px 12px calc(5px + env(safe-area-inset-bottom,0px));background:rgba(13,19,25,.97);border-top:1px solid #685437;box-shadow:0 -8px 25px #0004}
.mall-bottom-inner{display:grid;grid-template-columns:repeat(3,1fr);max-width:620px;margin:auto;gap:8px}
.mall-bottom-nav a{display:flex;align-items:center;justify-content:center;gap:7px;min-height:47px;color:#aaa394;text-decoration:none;font:500 14px/1.3 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;border-radius:10px}
.mall-bottom-nav a[aria-current=page]{background:linear-gradient(130deg,#443622,#26251d);color:#f5d796;box-shadow:inset 0 0 0 1px #846a3e}
.mall-bottom-nav svg{width:21px;height:21px;stroke:currentColor;fill:none;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
`;
const markup = `<nav class="mall-bottom-nav" aria-label="商城导航"><div class="mall-bottom-inner">
<a data-mall-tab="shop" href="/mall?tab=shop"><svg viewBox="0 0 24 24"><path d="M3 9l2-5h14l2 5M4 11v9h16v-9M3 9c0 4 4 4 4 0 0 4 5 4 5 0 0 4 5 4 5 0 0 4 4 4 4 0M9 20v-6h6v6"/></svg>商店</a>
<a data-mall-tab="personal" href="/mall?tab=personal"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-5 3-8 8-8s8 3 8 8"/></svg>个人首页</a>
<a data-mall-tab="rank" href="/mall/rankings"><svg viewBox="0 0 24 24"><path d="M8 4h8v7a4 4 0 0 1-8 0zM8 6H4v2c0 3 2 5 5 5m7-7h4v2c0 3-2 5-5 5M12 15v5m-4 0h8"/></svg>排行榜</a>
</div></nav>`;
const script = `(function(){
var q=new URLSearchParams(location.search);
['tab','paidOrder'].forEach(function(k){q.delete(k);});
var nav=document.querySelector('.mall-bottom-nav');
window.setMallNav=function(active){
nav.querySelectorAll('[data-mall-tab]').forEach(function(a){
 var tab=a.dataset.mallTab, p=new URLSearchParams(q);
 if(tab==='personal')p.set('tab','personal');
 a.href=(tab==='rank'?'/mall/rankings':'/mall')+(p.toString()?'?'+p:'');
 if(tab===active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
});
};`;
function init(active) { return '<script>' + script + 'window.setMallNav(' + JSON.stringify(active) + ');})();</script>'; }
module.exports = { styles, markup, init };
