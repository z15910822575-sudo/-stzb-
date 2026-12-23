'use strict';
// Lightweight host and process sampling. No shell commands or remote probes.
const os=require('os');
const fs=require('fs');
const path=require('path');
const {monitorEventLoopDelay}=require('perf_hooks');
const INTERVAL=5000, LIMIT=720;
const read=p=>{try{return fs.readFileSync(p,'utf8');}catch(_){return null;}};
function cpuTotals(){
  let idle=0,total=0;
  for(const cpu of os.cpus()) { const t=cpu.times; idle+=t.idle; total+=Object.values(t).reduce((a,b)=>a+b,0); }
  return {idle,total};
}
function parseNet(text){
  if(!text)return null;
  const rows={};
  for(const line of text.split('\n')){
    const i=line.indexOf(':');if(i<0)continue;
    const name=line.slice(0,i).trim(),v=line.slice(i+1).trim().split(/\s+/).map(Number);
    if(name && name!=='lo' && v.length>=16 && Number.isFinite(v[0]) && Number.isFinite(v[8]))
      rows[name]={rx:v[0],tx:v[8]};
  }
  return rows;
}
function parseTcp(text,counts){
  if(!text)return;
  for(const line of text.split('\n').slice(1)){
    const p=line.trim().split(/\s+/); if(p.length<4)continue;
    const port=parseInt(p[1].split(':').pop(),16); if(!Number.isFinite(port))continue;
    const row=counts[port] ||= {listening:false,established:0};
    if(p[3]==='0A')row.listening=true;
    if(p[3]==='01')row.established++;
  }
}
function memory(){
  const raw=read('/proc/meminfo'), total=os.totalmem();
  const m=raw && /^MemAvailable:\s+(\d+)\s+kB/m.exec(raw);
  const available=m?Math.min(total,Number(m[1])*1024):os.freemem();
  return {total,used:total-available,available};
}
const rate=(a,b,seconds)=>a!=null && b!=null && seconds>0 && b>=a ? (b-a)/seconds : null;
class SystemMonitor{
  constructor(dir=path.join(__dirname,'..')){
    this.dir=dir;this.history=[];this.current=null;this.previous=null;this.disk=null;
    this.delay=monitorEventLoopDelay({resolution:20});this.timer=null;this.busy=false;
  }
  start(){
    if(this.timer)return;
    this.delay.enable();this.sample();
    this.timer=setInterval(()=>this.sample(),INTERVAL);this.timer.unref();
  }
  stop(){if(this.timer)clearInterval(this.timer);this.timer=null;this.delay.disable();}
  async sample(){
    if(this.busy)return;this.busy=true;
    try{
      const now=Date.now(),cpu=cpuTotals(),proc=process.cpuUsage(),net=parseNet(read('/proc/net/dev'));
      const prev=this.previous,seconds=prev?(now-prev.time)/1000:0;
      const delta=prev?cpu.total-prev.cpu.total:0;
      const cpuPercent=delta>0?Math.max(0,Math.min(100,100*(1-(cpu.idle-prev.cpu.idle)/delta))):null;
      const processCpu=prev&&seconds>0?Math.max(0,100*((proc.user+proc.system)-(prev.proc.user+prev.proc.system))/1e6/seconds):null;
      const interfaces=net?Object.entries(net).map(([name,n])=>({name,rx:n.rx,tx:n.tx,
        rxRate:rate(prev?.net?.[name]?.rx,n.rx,seconds),txRate:rate(prev?.net?.[name]?.tx,n.tx,seconds)})):[];
      const sum=k=>interfaces.length&&interfaces.every(n=>n[k]!=null)?interfaces.reduce((s,n)=>s+n[k],0):null;
      const tcp={};const tcp4=read('/proc/net/tcp'),tcp6=read('/proc/net/tcp6');
      parseTcp(tcp4,tcp);parseTcp(tcp6,tcp);
      try{
        const st=await fs.promises.statfs(this.dir),total=st.blocks*st.bsize,free=st.bfree*st.bsize;
        this.disk={total,used:total-free,available:st.bavail*st.bsize};
      }catch(_){this.disk=null;}
      const pm=process.memoryUsage();
      const loopMs=prev&&this.delay.count>0?this.delay.mean/1e6:null;
      const loopMaxMs=prev&&this.delay.count>0?this.delay.max/1e6:null;
      this.delay.reset();
      this.current={time:now,hostname:os.hostname(),platform:os.platform(),cores:os.cpus().length,
        cpuPercent,load:os.loadavg(),memory:memory(),disk:this.disk,
        network:{available:net!==null,rxRate:sum('rxRate'),txRate:sum('txRate'),interfaces},
        tcpAvailable:!!(tcp4||tcp6),tcp,process:{pid:process.pid,uptime:process.uptime(),
          rss:pm.rss,heapUsed:pm.heapUsed,heapTotal:pm.heapTotal,cpuPercent:processCpu,loopMs,loopMaxMs},
        hostUptime:os.uptime()};
      this.history.push({time:now,cpu:cpuPercent,memory:this.current.memory.used/this.current.memory.total*100,
        rx:sum('rxRate'),tx:sum('txRate'),loopMs});
      if(this.history.length>LIMIT)this.history.splice(0,this.history.length-LIMIT);
      this.previous={time:now,cpu,proc,net};
    }catch(_){/* Keep the previous valid sample if the host does not expose a metric. */}
    finally{this.busy=false;}
  }
  snapshot(ports={}){
    if(!this.current)return {current:null,history:[],services:[],interval:INTERVAL};
    const {tcp,...current}=this.current;
    const services=Object.entries(ports).filter(([,port])=>Number(port)>0).map(([name,port])=>({
      name,port:Number(port),listening:current.tcpAvailable?!!tcp[port]?.listening:null,
      established:current.tcpAvailable?(tcp[port]?.established||0):null
    }));
    return {current,history:this.history,services,interval:INTERVAL};
  }
}
module.exports={SystemMonitor,parseNet,parseTcp,rate};
