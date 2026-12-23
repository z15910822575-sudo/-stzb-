'use strict';
(() => {
  const el=id=>document.getElementById(id);
  if(!el('sys-chart'))return;
  const base=/^\/admin(\/|$)/.test(location.pathname)?'/admin':'';
  const labels={http:'游戏 HTTP',mall:'商城 HTTP',loginTcp:'登录 TCP',gameTcp:'游戏 TCP',admin:'管理后台'};
  const metricLabels={cpu:'CPU 使用率',memory:'内存使用率',network:'网络接收',loop:'事件循环延迟'};
  let data=null,metric='cpu',loading=false,lastSuccess=0;
  const finite=n=>typeof n==='number'&&Number.isFinite(n);
  const pct=n=>finite(n)?n.toFixed(1)+'%':'—';
  const bytes=n=>{
    if(!finite(n)||n<0)return '—';
    const units=['B','KB','MB','GB','TB'];let i=0;
    while(n>=1024&&i<units.length-1){n/=1024;i++;}
    return n.toFixed(i>1?1:0)+' '+units[i];
  };
  const speed=n=>finite(n)?bytes(n)+'/s':'—';
  const time=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false});
  const text=(id,s)=>{el(id).textContent=s;};
  const meter=(id,n)=>{el(id).style.width=(finite(n)?Math.max(0,Math.min(100,n)):0)+'%';};
  const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon='<svg class="ui-icon" aria-hidden="true"><use href="#ic-servers"></use></svg>';
  function drawChart(){
    const svg=el('sys-chart'),hist=data?.history||[],range=Number(el('sys-range').value)*1000;
    const end=hist.length?hist[hist.length-1].time:Date.now();
    let rows=hist.filter(r=>r.time>=end-range);
    if(rows.length>180){const step=Math.ceil(rows.length/180);rows=rows.filter((_,i)=>i%step===0||i===rows.length-1);}
    const keys=metric==='network'?['rx','tx']:[metric==='loop'?'loopMs':metric];
    const values=rows.flatMap(r=>keys.map(k=>r[k])).filter(finite);
    let max=metric==='cpu'||metric==='memory'?100:Math.max(metric==='loop'?10:1024,...values)*1.15;
    if(metric==='network'||metric==='loop')max=Math.ceil(max/(max>100?100:5))*(max>100?100:5);
    const axis=el('sys-y');axis.replaceChildren();
    for(let i=4;i>=0;i--){
      const n=max*i/4,span=document.createElement('span');
      span.textContent=metric==='network'?speed(n):metric==='loop'?n.toFixed(0)+' ms':Math.round(n)+'%';
      axis.append(span);
    }
    const w=760,h=210,grid=Array.from({length:5},(_,i)=>'<path d="M0 '+(h*i/4)+'H760" stroke="#403b32" stroke-width="1" vector-effect="non-scaling-stroke"/>').join('');
    const start=rows.length?rows[0].time:end,span=Math.max(1,end-start);
    let paths='';
    keys.forEach((key,j)=>{
      const pts=rows.filter(r=>finite(r[key])).map(r=>[(r.time-start)/span*w,h-Math.max(0,Math.min(max,r[key]))/max*h]);
      if(!pts.length)return;
      let d='M'+pts[0][0].toFixed(1)+' '+pts[0][1].toFixed(1);
      for(let i=1;i<pts.length;i++){
        const [x,y]=pts[i], [px,py]=pts[i-1],mid=(x+px)/2;
        d+=' C'+mid.toFixed(1)+' '+py.toFixed(1)+' '+mid.toFixed(1)+' '+y.toFixed(1)+' '+x.toFixed(1)+' '+y.toFixed(1);
      }
      const color=j?'#a78b54':'#e3bf73',id='sys-fill-'+j;
      const first=pts[0][0],last=pts[pts.length-1][0];
      paths+='<defs><linearGradient id="'+id+'" x1="0" y1="0" x2="0" y2="1"><stop stop-color="'+color+'" stop-opacity=".22"/><stop offset="1" stop-color="'+color+'" stop-opacity=".015"/></linearGradient></defs>'+
        '<path d="'+d+' L'+last.toFixed(1)+' '+h+' L'+first.toFixed(1)+' '+h+' Z" fill="url(#'+id+')"/>'+
        '<path d="'+d+'" fill="none" stroke="'+color+'" stroke-width="2" vector-effect="non-scaling-stroke"/>';
    });
    svg.innerHTML=grid+paths;
    const x=el('sys-x');x.replaceChildren();
    if(rows.length)for(let i=0;i<5;i++){
      const t=start+(end-start)*i/4,s=document.createElement('span');
      s.textContent=new Date(t).toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit'});x.append(s);
    }
    el('sys-legend').innerHTML=metric==='network'?'<span><i></i>网络接收</span><span><i class="tx"></i>网络发送</span>':'<span><i></i>'+metricLabels[metric]+'</span>';
  }
  function render(){
    if(!data?.current)return;
    const c=data.current,mem=c.memory,d=c.disk,net=c.network,mp=mem.total?100*mem.used/mem.total:null,dp=d?.total?100*d.used/d.total:null;
    text('sys-cpu',pct(c.cpuPercent));meter('sys-cpu-bar',c.cpuPercent);
    text('sys-cpu-sub',c.cores+' 核 · 负载 '+c.load.map(n=>n.toFixed(2)).join(' / '));
    text('sys-memory',pct(mp));meter('sys-memory-bar',mp);text('sys-memory-sub',bytes(mem.used)+' / '+bytes(mem.total));
    text('sys-disk',pct(dp));meter('sys-disk-bar',dp);text('sys-disk-sub',d?bytes(d.used)+' / '+bytes(d.total):'系统未提供磁盘数据');
    text('sys-net',speed(finite(net.rxRate)&&finite(net.txRate)?net.rxRate+net.txRate:null));
    text('sys-rx','↓ '+speed(net.rxRate));text('sys-tx','↑ '+speed(net.txRate));
    text('sys-updated','采样于 '+time(c.time));
    const serviceList=el('sys-services');serviceList.innerHTML=data.services.map(s=>{
      const state=s.listening===null?'未知':s.listening?'监听中':'未监听',cls=s.listening===null?'unknown':s.listening?'':'off';
      const meta=':'+s.port+(s.established===null?'':' · '+s.established+' 连接');
      return '<div class="ops-service"><span class="ops-service-icon">'+icon+'</span><div><div class="ops-service-name">'+escape(labels[s.name]||s.name)+'</div><div class="ops-service-meta">'+escape(meta)+'</div></div><span class="ops-service-state '+cls+'">'+state+'</span></div>';
    }).join('')||'<div class="ops-empty">暂无端口配置</div>';
    el('sys-interfaces').innerHTML=net.interfaces.length?net.interfaces.map(n=>'<tr><td>'+escape(n.name)+'</td><td>'+speed(n.rxRate)+'</td><td>'+speed(n.txRate)+'</td><td>'+bytes(n.rx)+'</td></tr>').join(''):'<tr><td colspan="4">系统未提供网卡数据</td></tr>';
    const p=c.process,items=[['进程 CPU',pct(p.cpuPercent)],['进程内存',bytes(p.rss)],['事件循环均值',finite(p.loopMs)?p.loopMs.toFixed(1)+' ms':'—'],['事件循环峰值',finite(p.loopMaxMs)?p.loopMaxMs.toFixed(1)+' ms':'—']];
    el('sys-process').innerHTML=items.map(([k,v])=>'<div class="ops-proc"><small>'+k+'</small><b>'+v+'</b></div>').join('');
    const down=data.services.some(s=>s.listening===false);
    text('sys-status',down?'端口异常':'监控运行中');
    drawChart();
  }
  async function refresh(){
    if(loading)return;loading=true;
    try{
      const r=await fetch(base+'/api/system/metrics',{cache:'no-store'});
      if(!r.ok)throw Error('HTTP '+r.status);
      const next=await r.json();if(!next.current)throw Error('等待采样');
      data=next;lastSuccess=Date.now();render();
    }catch(_){
      text('sys-status','监控连接异常');
      text('sys-updated',lastSuccess?'数据可能已过期':'等待监控数据');
    }finally{loading=false;}
  }
  document.querySelectorAll('[data-metric]').forEach(b=>b.addEventListener('click',()=>{
    metric=b.dataset.metric;
    document.querySelectorAll('[data-metric]').forEach(x=>x.classList.toggle('active',x===b));drawChart();
  }));
  el('sys-range').addEventListener('change',drawChart);
  el('sys-refresh').addEventListener('click',refresh);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
  refresh();setInterval(()=>{if(!document.hidden)refresh();},5000);
})();
