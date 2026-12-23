'use strict';
function page(admin) {
  const boot = admin ? 'true' : 'false';
  return String.raw`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="referrer" content="no-referrer"><title>小小英雄 · 账号交易</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#10151b;color:#e9e5d9;font:15px/1.55 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;min-height:100vh}
button,input,select,textarea{font:inherit}button,a{cursor:pointer}a{color:#edcb82;text-decoration:none}
button{border:1px solid #645436;border-radius:10px;background:#232a2e;color:#e9d6a7;padding:9px 15px}
button:hover{border-color:#e1bb70}button:disabled{opacity:.5;cursor:not-allowed}
.primary{background:linear-gradient(135deg,#ebce89,#ad8240);color:#231c0f;border:1px solid #e2bd73;font-weight:700}
header{position:sticky;top:0;z-index:2;background:#11171df5;border-bottom:1px solid #3f382a}
.bar{max-width:1120px;margin:auto;display:flex;align-items:center;gap:12px;padding:12px 20px}
.brand{width:39px;height:39px;display:grid;place-items:center;border:1px solid #b59454;border-radius:11px;background:#30291b;color:#f2d38e;font:700 23px serif}
.brandtext{font:600 19px serif;color:#f4d69a;letter-spacing:.07em;flex:1}.brandtext small{display:block;font:10px sans-serif;letter-spacing:.18em;color:#b2a184}
main{max-width:1120px;margin:auto;padding:22px 20px 50px}
.hero{position:relative;overflow:hidden;border:1px solid #6c5734;border-radius:20px;background:radial-gradient(ellipse at 88% 20%,#5e5230 0,transparent 37%),linear-gradient(120deg,#283b3b,#1c292e 55%,#30291d);padding:32px}
.hero:after{content:"";position:absolute;right:-70px;top:-120px;width:350px;height:350px;border:1px solid #caa45b55;transform:rotate(45deg);box-shadow:0 0 0 24px #caa45b13,0 0 0 49px #caa45b10;pointer-events:none}
.eyebrow{font-size:11px;color:#d4b574;letter-spacing:.22em}.hero h1{font:700 clamp(28px,5vw,46px)/1.25 serif;letter-spacing:.1em;color:#f5dc9f;margin:10px 0}
.hero p{color:#c1b9a7;max-width:590px;margin:0}.hero-actions,.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:18px;position:relative;z-index:1}
.stats{display:flex;gap:18px;margin:20px 0;color:#bdb19a}.stats b{color:#ecd297}
.panel{border:1px solid #373c3e;border-radius:16px;background:#191f25;padding:18px;margin:16px 0}
.section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:22px 0 12px}
h2,h3,p{margin-top:0}h2{font:600 24px serif;color:#efdaa7;margin:0}h3{color:#f1dba8;margin:0 0 8px}
.filters{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
input,select,textarea{color:#eee9df;background:#10171d;border:1px solid #49504d;border-radius:9px;padding:10px 12px;min-width:0}
.filters input{flex:1;min-width:150px}textarea{resize:vertical;min-height:85px}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.card{border:1px solid #454135;background:#191f25;border-radius:15px;overflow:hidden;display:flex;flex-direction:column}
.art{height:100px;display:flex;align-items:center;padding:15px;background:radial-gradient(ellipse at 80% 10%,#74613a,#293a38 48%,#1b282e);position:relative;overflow:hidden}
.art:after{content:"";position:absolute;width:110px;height:110px;right:20px;top:-20px;border:1px solid #e3bd7255;transform:rotate(45deg);box-shadow:0 0 0 13px #e3bd7215}
.seal{width:53px;height:53px;display:grid;place-items:center;border:1px solid #bb9852;border-radius:12px;background:#2b281c;color:#f5d58c;font:600 30px serif}
.card-body{padding:15px;display:flex;flex-direction:column;flex:1}.card h3{font-size:18px;overflow-wrap:anywhere}
.desc{color:#b9b5a9;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;flex:1}
.tag{display:inline-block;background:#29372e;border:1px solid #435a44;color:#bdd6b8;padding:3px 8px;border-radius:20px;font-size:12px;margin:2px}
.price{font:700 24px Georgia,serif;color:#efce88}.card-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px}
.muted,small{color:#a8a69b}.empty{padding:36px 16px;text-align:center;border:1px dashed #4b493e;border-radius:14px;color:#b2ad9f;grid-column:1/-1}
.row{border-bottom:1px solid #343a3d;padding:13px 0;overflow-wrap:anywhere}.row:last-child{border:0}
.badge{font-size:12px;color:#e9cb8a;background:#332b1e;padding:3px 8px;border-radius:15px}
form.fields{display:grid;gap:10px}label{display:grid;gap:4px;color:#c8c3b4;font-size:14px}
dialog{color:#e9e5d9;background:#1b232a;border:1px solid #705d3b;border-radius:18px;width:min(460px,calc(100% - 24px));max-height:90vh;overflow:auto;padding:20px}
dialog::backdrop{background:#080c10bd;backdrop-filter:blur(3px)}.dialog-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}.close{padding:3px 10px;font-size:20px}
#toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:9;background:#3b3323;border:1px solid #a4844a;color:#fff0c9;padding:10px 16px;border-radius:10px;max-width:90vw;display:none}
[hidden]{display:none!important}.tabs{display:flex;gap:8px;margin:18px 0;flex-wrap:wrap}.tabs .on{border-color:#d6ae65;background:#3a3020;color:#f4d58f}
.notice{font-size:13px;color:#a9a799;margin:14px 0}.admin-grid{display:grid;gap:12px}
@media(max-width:850px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:540px){main{padding:12px 12px 35px}.bar{padding:9px 12px}.brandtext{font-size:16px}.hero{padding:21px 16px}.grid{grid-template-columns:1fr}.art{height:72px}.panel{padding:14px}}
</style></head><body>
<header><div class="bar"><div class="brand">易</div><div class="brandtext">小小英雄 · 账号交易<small>ACCOUNT MARKET</small></div>
<a href="/mall">商城</a><button id="accountBtn">登录</button></div></header>
<main id="market" hidden>
<section class="hero"><div class="eyebrow">率土之滨 · 账号交易市场</div><h1>群雄易市</h1>
<p>浏览已审核的账号，查看角色与区服信息。付款后由卖家确认，买家设置新的游戏登录资料完成交付。</p>
<div class="hero-actions"><button class="primary" id="sellBtn">发布账号</button><button id="mineBtn">我的交易</button></div></section>
<div class="stats"><span>在售账号 <b id="count">—</b></span><span>交易方式 <b>平台支付</b></span></div>
<nav class="tabs"><button data-tab="hall" class="on">交易大厅</button><button data-tab="mine">我的交易</button><button data-tab="sell">发布账号</button></nav>
<section id="hall">
<div class="section-head"><h2>在售账号</h2><button id="refresh">刷新</button></div>
<div class="filters"><input id="search" placeholder="搜索标题、角色或区服"><select id="server"><option value="">全部区服</option></select>
<select id="sort"><option value="new">最新发布</option><option value="low">价格从低到高</option><option value="high">价格从高到低</option></select></div>
<div class="grid" id="cards"></div>
</section>
<section id="mine" hidden><div class="section-head"><h2>我的交易</h2></div>
<div id="myContent" class="panel"></div></section>
<section id="sell" hidden><div class="section-head"><h2>发布账号</h2></div>
<div class="panel"><p class="muted">发布后需要管理员审核。交易范围为该游戏账号下的全部角色。</p>
<form id="sellForm" class="fields">
<label>商品标题<input name="title" maxlength="40" required placeholder="例如：S1 多队成型账号"></label>
<label>售价（元）<input name="price" type="number" min=".1" max="5000" step=".01" required></label>
<label>账号说明<textarea name="description" maxlength="600" required placeholder="说明阵容、资源和账号情况，请勿填写密码或手机号"></textarea></label>
<label>私密结算联系方式<input name="contact" maxlength="120" required placeholder="仅管理员可见，用于线下结算"></label>
<button class="primary">提交审核</button></form></div></section>
<p class="notice">付款前请核对区服与角色。卖家确认交付后，买家可设置新的登录账号。卖家结算与退款由管理员在线下处理。</p>
</main>
<main id="admin" hidden><div class="section-head"><h2>交易管理</h2><button id="adminRefresh">刷新</button></div>
<p class="notice">审核账号并核对支付流水。退款和卖家结算须先在支付平台或线下完成，再登记流水。</p>
<h2>商品审核</h2><div id="adminListings" class="admin-grid"></div>
<div class="section-head"><h2>交易订单</h2></div><div id="adminOrders" class="admin-grid"></div></main>
<dialog id="dialog"><div class="dialog-head"><h3 id="dialogTitle"></h3><button class="close" id="close">×</button></div><div id="dialogBody"></div></dialog>
<div id="toast" role="status"></div>
<script>
(function(){
'use strict';
var admin=${boot}, me=null, listings=[], payment=false, tab='hall', dialog=document.getElementById('dialog');
var $=function(id){return document.getElementById(id);};
var esc=function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
var money=function(n){return '￥'+(Number(n||0)/100).toFixed(2);};
var status={pending:'待审核',active:'在售',reserved:'交易中',sold:'已售',rejected:'审核未通过',withdrawn:'已撤下',awaiting_payment:'待付款',paid:'待卖家确认',seller_confirmed:'待买家交付',transferring:'交付处理中',delivered:'已交付',cancelled:'已取消',refunded:'已退款',payment_review:'付款待核查'};
function tip(s){$('toast').textContent=s;$('toast').style.display='block';clearTimeout(tip.t);tip.t=setTimeout(function(){$('toast').style.display='none';},3500);}
async function request(path,body){
 var r=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 var j=await r.json();if(!r.ok||j.code!==200)throw Error(j.msg||'请求失败');return j;
}
async function action(a,b){return request('/trade/api/action',Object.assign({action:a},b||{}));}
function modal(title,html){$('dialogTitle').textContent=title;$('dialogBody').innerHTML=html; if(!dialog.open)dialog.showModal();}
$('close').onclick=function(){dialog.close();};
function form(html,fn){
 $('dialogBody').innerHTML='<form class="fields" id="modalForm">'+html+'</form>';
 $('modalForm').onsubmit=async function(e){e.preventDefault();var f=this,btn=f.querySelector('button[type=submit]');if(btn)btn.disabled=true;
  try{await fn(Object.fromEntries(new FormData(f)));}catch(err){tip(err.message);}finally{if(btn)btn.disabled=false;}
 };
}
function login(){
 modal('登录游戏账号','');
 form('<p class="muted">使用已注册的游戏账号。共享演示账号不可交易。</p><label>游戏登录账号<input name="phone" inputmode="numeric" autocomplete="username" required></label><label>游戏密码<input name="password" type="password" autocomplete="current-password" required></label><button type="submit" class="primary">登录交易平台</button>',async function(b){
  await action('login',b);dialog.close();await loadMe();tip('登录成功');
 });
}
async function loadMe(){
 var j=await action('me');me=j.data;
 $('accountBtn').textContent=me?'退出登录':'登录';
 renderMine();
}
$('accountBtn').onclick=async function(){
 if(admin){location.href='/trade/';return;}
 if(!me){login();return;}
 try{await action('logout');me=null;await loadMe();tip('已退出登录');}catch(e){tip(e.message);}
};
function show(t){tab=t;['hall','mine','sell'].forEach(function(k){$(k).hidden=k!==t;});
 document.querySelectorAll('[data-tab]').forEach(function(b){b.classList.toggle('on',b.dataset.tab===t);});
 if(t==='mine'&&me)loadMe().catch(function(e){tip(e.message);});
}
document.querySelectorAll('[data-tab]').forEach(function(b){b.onclick=function(){show(b.dataset.tab);};});
$('sellBtn').onclick=function(){show('sell');if(!me)login();};
$('mineBtn').onclick=function(){show('mine');};
function roleTags(rs){return (rs||[]).map(function(r){return '<span class="tag">'+esc(r.serverName)+' · '+esc(r.name)+' · Lv.'+esc(r.level)+'</span>';}).join('');}
function renderCards(){
 var q=$('search').value.trim().toLowerCase(),sid=$('server').value,sort=$('sort').value;
 var rows=listings.filter(function(l){return (!sid||l.roles.some(function(r){return String(r.serverId)===sid;}))&&
  (!q||[l.title,l.description].concat(l.roles.map(function(r){return r.name+' '+r.serverName;})).join(' ').toLowerCase().includes(q));});
 rows.sort(function(a,b){return sort==='low'?a.cents-b.cents:sort==='high'?b.cents-a.cents:b.createdAt-a.createdAt;});
 $('cards').innerHTML=rows.length?rows.map(function(l){return '<article class="card"><div class="art"><span class="seal">阵</span></div><div class="card-body"><h3>'+esc(l.title)+'</h3><div>'+roleTags(l.roles)+'</div><p class="desc">'+esc(l.description)+'</p><div class="card-foot"><b class="price">'+money(l.cents)+'</b><button class="primary" data-buy="'+esc(l.id)+'">查看购买</button></div></div></article>';}).join(''):
  '<div class="empty">暂无符合条件的在售账号<br><small>审核通过的账号会在这里展示</small></div>';
 $('cards').querySelectorAll('[data-buy]').forEach(function(b){b.onclick=function(){buy(b.dataset.buy);};});
}
async function catalog(){
 var j=await request('/trade/api/catalog');listings=j.data||[];payment=j.paymentEnabled;
 $('count').textContent=listings.length;
 var old=$('server').value, map={};listings.forEach(function(l){l.roles.forEach(function(r){map[r.serverId]=r.serverName;});});
 $('server').innerHTML='<option value="">全部区服</option>'+Object.keys(map).map(function(k){return '<option value="'+esc(k)+'">'+esc(map[k])+'</option>';}).join('');
 if(map[old])$('server').value=old;renderCards();
}
$('search').oninput=renderCards;$('server').onchange=renderCards;$('sort').onchange=renderCards;
$('refresh').onclick=function(){catalog().catch(function(e){tip(e.message);});};
function buy(id){
 if(!me){login();return;}
 var l=listings.find(function(x){return x.id===id;});if(!l)return;
 modal(l.title,'');
 form('<div>'+roleTags(l.roles)+'</div><p class="muted">'+esc(l.description)+'</p><h3>'+money(l.cents)+'</h3><label>支付方式<select name="type"><option value="wxpay">微信支付</option><option value="alipay">支付宝</option></select></label><p class="notice">付款后等待卖家确认，随后设置新登录资料。</p><button class="primary" type="submit">前往支付</button>',async function(b){
  if(!payment)throw Error('支付通道暂未开通');
  var j=await action('buy',{id:id,type:b.type}),f=document.createElement('form');f.method='POST';f.action=j.data.url;
  Object.keys(j.data.fields).forEach(function(k){var i=document.createElement('input');i.type='hidden';i.name=k;i.value=j.data.fields[k];f.appendChild(i);});
  document.body.appendChild(f);f.submit();
 });
}
function renderMine(){
 if(!me){$('myContent').innerHTML='<p class="muted">请登录查看交易记录。</p><button id="mineLogin">登录</button>';$('mineLogin').onclick=login;return;}
 var html='<h3>我的在售与申请</h3>';
 html+=me.listings.length?me.listings.map(function(l){return '<div class="row"><b>'+esc(l.title)+'</b> · '+money(l.cents)+' <span class="badge">'+esc(status[l.status]||l.status)+'</span>'+
  (['pending','active','rejected'].includes(l.status)?' <button data-withdraw="'+esc(l.id)+'">撤下</button>':'')+'</div>';}).join(''):'<p class="muted">暂无发布记录</p>';
 html+='<h3 style="margin-top:20px">交易订单</h3>';
 html+=me.orders.length?me.orders.map(function(o){var button=o.side==='seller'&&o.status==='paid'?'<button data-confirm="'+esc(o.id)+'">确认交付</button>':
  o.side==='buyer'&&o.status==='seller_confirmed'?'<button class="primary" data-deliver="'+esc(o.id)+'">设置新登录资料</button>':'';
  return '<div class="row"><b>'+esc(o.title)+'</b> · '+money(o.cents)+' <span class="badge">'+esc(status[o.status]||o.status)+'</span><br><small>'+
  (o.side==='seller'?'卖出':'购买')+' · '+esc(o.id)+'</small><div class="actions">'+button+'</div></div>';}).join(''):'<p class="muted">暂无订单</p>';
 $('myContent').innerHTML=html;
 $('myContent').querySelectorAll('[data-withdraw]').forEach(function(b){b.onclick=async function(){try{await action('withdraw',{id:b.dataset.withdraw});await loadMe();await catalog();tip('已撤下');}catch(e){tip(e.message);}};});
 $('myContent').querySelectorAll('[data-confirm]').forEach(function(b){b.onclick=function(){
  var id=b.dataset.confirm;modal('确认卖出账号','');
  form('<p class="notice">确认后买家将能够变更该游戏账号的登录资料。</p><label>游戏登录账号<input name="phone" required autocomplete="username"></label><label>游戏密码<input name="password" type="password" required autocomplete="current-password"></label><button type="submit" class="primary">核验并确认交付</button>',async function(v){
   await action('seller_confirm',Object.assign({id:id},v));dialog.close();await loadMe();tip('已确认，等待买家设置新资料');});
 };});
 $('myContent').querySelectorAll('[data-deliver]').forEach(function(b){b.onclick=function(){
  var id=b.dataset.deliver;modal('设置新游戏登录资料','');
  form('<p class="notice">完成后旧登录资料和游戏会话将失效。请使用未注册的数字账号。</p><label>新登录账号<input name="newPhone" inputmode="numeric" autocomplete="username" required></label><label>新密码<input name="newPassword" type="password" autocomplete="new-password" minlength="8" required></label><button type="submit" class="primary">完成账号交付</button>',async function(v){
   await action('deliver',Object.assign({id:id},v));dialog.close();await loadMe();await catalog();tip('交付完成，请用新账号登录游戏');});
 };});
}
$('sellForm').onsubmit=async function(e){
 e.preventDefault();if(!me){login();return;}
 var f=this,btn=f.querySelector('button');btn.disabled=true;
 try{await action('list',Object.fromEntries(new FormData(f)));f.reset();await loadMe();show('mine');tip('已提交审核');}
 catch(err){tip(err.message);}finally{btn.disabled=false;}
};
function adminButton(label,act,id){return '<button data-admin-action="'+esc(act)+'" data-id="'+esc(id)+'">'+esc(label)+'</button>';}
async function adminLoad(){
 var j=await request('/trade/admin/data'),d=j.data;
 $('adminListings').innerHTML=d.listings.length?d.listings.map(function(l){return '<div class="panel"><h3>'+esc(l.title)+'</h3><div>'+money(l.cents)+' · '+esc(status[l.status]||l.status)+'</div><p>'+esc(l.description)+'</p><div>'+roleTags(l.roles)+'</div><small>卖家 UID '+esc(l.sellerUid)+' · 私密联系方式 '+esc(l.contact)+'</small><div class="actions">'+(l.status==='pending'?adminButton('通过','approve',l.id)+adminButton('拒绝','reject',l.id):'')+'</div></div>';}).join(''):'<div class="empty">暂无商品</div>';
 $('adminOrders').innerHTML=d.orders.length?d.orders.map(function(o){return '<div class="panel"><h3>'+esc(o.id)+'</h3><div>'+money(o.cents)+' · '+esc(status[o.status]||o.status)+'</div><small>卖家 '+esc(o.sellerUid)+' · 买家 '+esc(o.buyerUid)+' · 流水 '+esc(o.tradeNo||'—')+'</small><div class="actions">'+
  (o.status==='awaiting_payment'?adminButton('核对未付后取消','cancel_unpaid',o.id):'')+
  (['paid','seller_confirmed','payment_review'].includes(o.status)?adminButton('登记已退款','refund_record',o.id):'')+
  (o.status==='delivered'&&!o.payoutReference?adminButton('登记卖家结算','payout_record',o.id):'')+'</div></div>';}).join(''):'<div class="empty">暂无订单</div>';
 document.querySelectorAll('[data-admin-action]').forEach(function(b){b.onclick=async function(){
  var act=b.dataset.adminAction,ref='';
  if(act==='refund_record'||act==='payout_record'){ref=prompt('请填写已完成操作的流水号');if(!ref)return;}
  if(!confirm(act==='cancel_unpaid'?'已在支付平台核对该订单未付款？':'确认执行此管理操作？'))return;
  try{await request('/trade/admin/action',{action:act,id:b.dataset.id,reference:ref,confirmed:true});await adminLoad();tip('操作已记录');}catch(e){tip(e.message);}
 };});
}
$('adminRefresh').onclick=function(){adminLoad().catch(function(e){tip(e.message);});};
if(admin){$('admin').hidden=false;$('accountBtn').textContent='返回大厅';adminLoad().catch(function(e){tip(e.message);});}
else{
 $('market').hidden=false;show('hall');
 Promise.all([catalog(),loadMe()]).then(function(){
  var q=new URLSearchParams(location.search);if(q.get('order')){show('mine');tip('支付结果以交易订单状态为准');}
 }).catch(function(e){tip(e.message);});
}
})();
</script></body></html>`.replace('\\${boot}', boot);
}
module.exports = { page };
