'use strict';
const nav = require('./mall-nav');

function page() {
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0b1015"><title>排行榜</title>
<style>
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at top,#26352e 0%,#10171d 42%,#090d12 100%);color:#eee7d5;font:15px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;min-height:100vh}
a,button{font:inherit;color:inherit}button,a{cursor:pointer}a{text-decoration:none}
header{position:sticky;top:0;z-index:2;background:#0d1319f5;border-bottom:1px solid #564a32;display:flex;align-items:center;gap:14px;padding:12px max(16px,calc((100vw - 780px)/2))}
.back,.tab,.page{border:1px solid #514832;border-radius:9px;background:#1a2429;padding:8px 13px;color:#d9c397}
header strong{font-family:serif;font-size:20px;letter-spacing:.16em;color:#f1d59b}
main{max-width:780px;margin:auto;padding:18px 14px 36px}
.intro{padding:22px 18px;border:1px solid #625236;border-radius:16px;background:linear-gradient(120deg,#26362f,#172329 60%,#342c20);box-shadow:0 12px 30px #0004}
.kicker{font-size:11px;letter-spacing:.22em;color:#c6a76b}.intro h1{font:600 30px/1.25 serif;letter-spacing:.13em;color:#f3d89c;margin:5px 0}.intro p,.hint{color:#a9b2a8;font-size:13px;margin:4px 0}
.tabs{display:grid;gap:7px;margin:15px 0 8px}.metrics{grid-template-columns:repeat(4,minmax(0,1fr))}.periods{grid-template-columns:repeat(2,minmax(0,1fr));margin-top:8px}
.tab{padding:10px 2px;font-size:14px;white-space:nowrap}.tab.on{background:linear-gradient(145deg,#514126,#29271e);border-color:#d3ae65;color:#ffe4aa;box-shadow:inset 0 0 0 1px #d3ae6533}
.reward{border:1px solid #56482d;background:#211f19;border-radius:12px;padding:12px;margin:14px 0}
.reward b{color:#eac681}.prizes{display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin-top:8px}
.prize{background:#302a1e;border-radius:8px;padding:8px 3px;text-align:center;font-size:12px;color:#c8b48c}.prize strong{display:block;color:#ffe1a0;font-size:19px}
.list{border:1px solid #38433e;border-radius:13px;background:#141d22;overflow:hidden}
.listhead,.row{display:grid;grid-template-columns:52px minmax(0,1fr) minmax(65px,auto);align-items:center;gap:8px;padding:11px 12px}
.listhead{background:#202c2c;color:#aeb9aa;font-size:12px}.row{border-top:1px solid #ffffff0b;min-height:47px}.row.mine{background:#393322}.rank{font-weight:700;color:#aeb5a8;text-align:center}.row.top .rank{color:#f5cf80}.name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.score{text-align:right;color:#e8cb90;font-variant-numeric:tabular-nums}
.empty{padding:32px;text-align:center;color:#aab0a7}.paging{display:flex;justify-content:center;align-items:center;gap:12px;margin:12px 0;color:#adad9e;font-size:13px}.page:disabled{opacity:.4;cursor:default}
.own{margin-top:12px;border:1px solid #514832;background:#24231b;padding:11px 14px;border-radius:10px;color:#ead5aa}
@media(min-width:600px){main{padding:24px 20px}.intro{padding:28px}.tab{font-size:16px}.row,.listhead{grid-template-columns:75px minmax(0,1fr) minmax(90px,auto)}}
${nav.styles}
body{padding-bottom:calc(68px + env(safe-area-inset-bottom,0px))}
</style></head><body>
<header><a class="back" id="back" href="/mall">‹ 商城</a><strong>排行榜</strong></header>
<main>
<section class="intro"><div class="kicker">IMPERIAL RANKINGS</div><h1>群雄榜</h1><p id="server">区服排行</p></section>
<nav class="tabs metrics" id="metrics" aria-label="榜单类型">
<button class="tab on" data-value="power">势力值</button><button class="tab" data-value="merit">武勋</button><button class="tab" data-value="siege">攻城次数</button><button class="tab" data-value="land">翻地数量</button>
</nav>
<nav class="tabs periods" id="periods" aria-label="统计周期"><button class="tab on" data-value="daily">每日榜</button><button class="tab" data-value="season">赛季榜</button></nav>
<p class="hint" id="hint"></p>
<section class="reward" id="reward"><b>每日排名奖励 · 虎符</b><div class="prizes">
<div class="prize">第 1 名<strong>10万</strong></div><div class="prize">第 2 名<strong>8万</strong></div><div class="prize">第 3 名<strong>5万</strong></div>
</div><p class="hint">北京时间零点结算，各榜独立计算，奖励通过游戏邮件发放。</p></section>
<section class="list"><div class="listhead"><span>名次</span><span>角色</span><span class="score">成绩</span></div><div id="rows"><div class="empty">正在加载</div></div></section>
<div class="paging"><button class="page" id="prev">上一页</button><span id="page">1 / 1</span><button class="page" id="next">下一页</button></div>
<div class="own" id="own">我的排名 · 暂无</div>
</main>
<script>
(function(){
  const q = new URLSearchParams(location.search);
  const sid = q.get('serverId') || '';
  const account = q.get('accountId') || q.get('userId') || '';
  const back = new URLSearchParams();
  if(sid) back.set('serverId',sid);
  if(account) back.set('accountId',account);
  if(q.get('userId')) back.set('userId',q.get('userId'));
  document.getElementById('back').href = '/mall' + (back.toString() ? '?' + back : '');
  const el = id => document.getElementById(id);
  let metric='power', period='daily', rows=[], page=0, serial=0;
  const perPage=20;
  const descriptions = {
    power:['按今日势力值净增长排行','按当前势力值排行'],
    merit:['统计今日获得的武勋','统计本赛季获得的武勋'],
    siege:['统计今日成功攻陷城池次数','统计本赛季成功攻陷城池次数'],
    land:['统计今日夺取他人土地次数','统计本赛季夺取他人土地次数']
  };
  const fmt = n => Number(n || 0).toLocaleString('zh-CN');
  function render(){
    const pages=Math.max(1,Math.ceil(rows.length/perPage));
    page=Math.max(0,Math.min(page,pages-1));
    el('rows').replaceChildren();
    if(!rows.length){ const e=document.createElement('div');e.className='empty';e.textContent='暂无上榜数据';el('rows').appendChild(e); }
    for(const r of rows.slice(page*perPage,(page+1)*perPage)){
      const row=document.createElement('div');row.className='row'+(r.rank<=3?' top':'')+(r.mine?' mine':'');
      for(const [cls,val] of [['rank',r.rank],['name',r.name],['score',fmt(r.value)]]){
        const cell=document.createElement('span');cell.className=cls;cell.textContent=val;row.appendChild(cell);
      }
      el('rows').appendChild(row);
    }
    el('page').textContent=(page+1)+' / '+pages;
    el('prev').disabled=page===0;el('next').disabled=page>=pages-1;
  }
  function active(){
    for(const [id,value] of [['metrics',metric],['periods',period]]){
      for(const b of el(id).querySelectorAll('button')) b.classList.toggle('on',b.dataset.value===value);
    }
    el('reward').hidden=period!=='daily';
    el('reward').style.display=period==='daily'?'':'none';
    el('hint').textContent=descriptions[metric][period==='daily'?0:1];
  }
  async function load(){
    const id=++serial;page=0;rows=[];active();
    el('rows').innerHTML='<div class="empty">正在加载</div>';
    el('own').textContent='我的排名 · 加载中';
    el('prev').disabled=el('next').disabled=true;
    const p=new URLSearchParams({metric,period,accountId:account});if(sid)p.set('serverId',sid);
    try {
      const res=await fetch('/api/leaderboard?'+p,{cache:'no-store'});
      const body=await res.json();
      if(!res.ok||body.code!==200)throw Error('load');
      if(id!==serial)return;
      const d=body.data;rows=d.rows||[];
      el('server').textContent=(d.serverName||'当前区服')+' · '+(period==='daily'?d.day:d.seasonName);
      el('own').textContent=d.me?'我的排名 · 第 '+d.me.rank+' 名　成绩 '+fmt(d.me.value):'我的排名 · 暂未上榜';
      render();
    } catch(e) {
      if(id!==serial)return;
      el('rows').replaceChildren();
      const b=document.createElement('button');b.className='page';b.textContent='加载失败，点击重试';b.onclick=load;
      const box=document.createElement('div');box.className='empty';box.appendChild(b);el('rows').appendChild(box);
      el('own').textContent='我的排名 · 暂不可用';
    }
  }
  el('metrics').onclick=e=>{const b=e.target.closest('button[data-value]');if(b){metric=b.dataset.value;load();}};
  el('periods').onclick=e=>{const b=e.target.closest('button[data-value]');if(b){period=b.dataset.value;load();}};
  el('prev').onclick=()=>{page--;render();};el('next').onclick=()=>{page++;render();};
  load();
})();
</script>
${nav.markup}
${nav.init('rank')}
</body></html>`;
}
module.exports = { page };
