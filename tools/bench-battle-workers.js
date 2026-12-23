'use strict';
const path=require('path'),fs=require('fs'),crypto=require('crypto'),net=require('net');
const {fork}=require('child_process'),{performance,monitorEventLoopDelay}=require('perf_hooks');
if (!process.argv[2]) throw Error('Pass an isolated benchmark directory');
const root=path.resolve(process.argv[2]), L=n=>require(path.join(root,'lib',n));
if (!fs.existsSync(path.join(root,'.battle-benchmark-isolated'))) throw Error('Missing isolated benchmark marker');
for (const name of ['characters','lands','battles']) {
 const value=JSON.parse(fs.readFileSync(path.join(root,'data',name+'.json'),'utf8'));
 if (Object.keys(value).length) throw Error('Benchmark data must be empty: '+name);
}
const token=i=>crypto.createHash('sha256').update('s1-load-'+i).digest('hex').slice(0,28);
const uid=i=>9000001+i;
if(process.argv[3]==='server'){
 const os=require('os'); os.setPriority(0,Math.max(10,os.getPriority(0)));
 const w=L('world'),proto=L('protocol'),tcp=L('tcp'),sid=3,chars=w.allChars(),now=Math.floor(Date.now()/1000);
 function make(i){
  const id=uid(i),city=5150816,aid=100000+i;
  const heroes=[100023,100013,100027].map((heroId,j)=>({id:1000000+i*3+j,heroId,level:40,hp:8000,hpMax:8000,skills:[]}));
  const army={armyId:aid,base:heroes[0].id,middle:heroes[1].id,front:heroes[2].id,state:0,resideWid:city,lastResideWid:city,shiqi:100};
  return {userid:id,serverId:sid,name:'load'+i,unionId:1001,cityWid:city,createTime:now,resTime:now,res:{wood:1000000,stone:1000000,iron:1000000,food:1000000},heroes,armies:[army],marches:[],builds:[]};
 }
 for(let i=0;i<800;i++){const c=make(i);chars[c.userid+':3']=c;}
 const reg={tokens:{},seen:{}};
 for(let i=0;i<800;i++)reg.tokens[crypto.createHash('sha256').update(token(i)).digest('hex')]={uid:uid(i),serverId:3,expires:now+604800};
 fs.writeFileSync(path.join(root,'data/tcp_session_state.json'),JSON.stringify(reg));
 const delay=monitorEventLoopDelay({resolution:20});delay.enable();
 const live=tcp.startTcpServers({host:'127.0.0.1',gameTcp:38173,loginTcp:38174});
 Promise.all([live.login,...live.games].map(s=>s.listening?Promise.resolve():new Promise(r=>s.once('listening',r)))).then(()=>process.send({ready:true}));
 process.on('message',m=>{
  if(m.reset){delay.reset();L('battle-profile').snapshot(true);process.send({id:m.id,reset:true});return;}
  if(m.live){let count=0;for(let i=0;i<m.live;i++)if(tcp.isSeasonCharacterOnline(uid(i),3))count++;process.send({id:m.id,live:count});return;}
  if(m.stats){process.send({id:m.id,loopP95:delay.percentile(95)/1e6,loopMax:delay.max/1e6,rss:process.memoryUsage().rss,cpu:process.cpuUsage(),pool:L('battle-worker-pool').stats(),profile:L('battle-profile').snapshot()});return;}

  if(m.burst){
   const start=performance.now(),siege=L('npc-siege');
   const cities=w.mapCities().filter(c=>c.city_type===8&&siege.allowed(c,3,uid(0),1001).ok).slice(m.offset,m.offset+m.cities);
   if(!cities.length){process.send({id:m.id,error:'no cities'});return;}
   const attackers=[], targets=[];
   for(let i=0;i<m.burst;i++){
    const c=chars[uid(i)+':3'];
    if(!c || c.marches.length) {process.send({id:m.id,error:'invalid attacker '+i});return;}
    c._legacyArmyRepaired=1;
    const army=c.armies[0];army.state=1;
    c.marches.push({id:now+i,armyId:army.armyId,targetWid:cities[i%cities.length].wid,lastWid:c.cityWid,
     originWid:c.cityWid,marchType:1,stayAfterBattle:true,beginTime:now-1,endTime:now});
    attackers.push(c);targets.push(cities[i%cities.length]);
   }
   const timer=setInterval(()=>{
    if(attackers.some(c=>c.marches.some(x=>Number(x.marchType)===1)))return;
    clearInterval(timer);
    const burstMs=performance.now()-start;
    let fights=0, reports=0, errors=0; const counts=new Map(), ids=new Set();
    attackers.forEach((c,i)=>{
      const rows=w.listBattles(c.userid,100,3);
      if(rows.length){fights++;counts.set(targets[i].wid,(counts.get(targets[i].wid)||0)+1);}
      for(const r of rows){
        reports++;
        if(r.wid!==targets[i].wid||r.userid!==c.userid||ids.has(r.id)||!['win','lose','draw','invalid'].includes(r.outcome))errors++;
        ids.add(r.id);
      }
    });
    for(const city of cities){
      const st=siege.view(city,3);
      if(st.revision!==(counts.get(city.wid)||0) || st.durability<0 || (st.unionId && st.unionId!==1001)) errors++;
    }
    process.send({id:m.id,burstMs,cities:cities.length,fights,reports,integrityErrors:errors,pool:L('battle-worker-pool').stats()});
   },50);
  }
 });}else{
 const fullLogin=process.env.FULL_LOGIN!=='0';
 const levels=[Number(process.env.LOAD_N||50)],proto=require(path.join(root,'lib/protocol'));
 const child=fork(__filename,[root,'server'],{env:{...process.env,GAME_TCP_COUNT:'1'},stdio:['ignore','ignore','ignore','ipc'],execArgv:['--max-old-space-size=1536']});
 let seq=0;const pending=new Map();let ready;
 child.on('message',m=>{if(m.ready){ready();return;}const f=pending.get(m.id);if(f){pending.delete(m.id);f(m);}});
 const boot=new Promise((r,j)=>{ready=r;child.once('exit',c=>j(Error('server exited '+c)));});
 const rpc=m=>new Promise((r,j)=>{const id=++seq;const t=setTimeout(()=>{pending.delete(id);j(Error('server timeout'));},180000);pending.set(id,x=>{clearTimeout(t);r(x);});child.send({...m,id});});
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 function packet(cmd,p,i){const b=proto.encodeUp(cmd,{serverId:3,plain:JSON.stringify(p)});b.write(token(i),16,'ascii');return b;}
 const pct=(a,p)=>a.length?+a[Math.min(a.length-1,Math.ceil(a.length*p)-1)].toFixed(1):null;
 function summary(samples,sent,fail){samples.sort((a,b)=>a-b);return {sent,done:samples.length,fail,p50:pct(samples,.5),p95:pct(samples,.95),p99:pct(samples,.99),max:pct(samples,1)};}
 (async()=>{let exit=0;try{
  await Promise.race([boot,pause(20000).then(()=>{throw Error('boot timeout');})]);
  for(const n of levels){
   const sockets=[];let phase='warm',fail=0;
   for(let i=0;i<n;i++){
    const s=net.connect(38173,'127.0.0.1'),parser=new proto.FrameParser('down');
    s.on('error',()=>fail++);s.on('data',b=>{for(const f of parser.push(b)){
      if(f.cmd===694||f.cmd===99991){if(f.cmd===(fullLogin?99991:694))s.authed=true;if(f.cmd===694)s.emit('probeReply');}
      if(f.cmd===21&&s.started){s.started.samples.push(performance.now()-s.started.time);s.started=null;}
      if(f.cmd===90007||f.cmd===90002)fail++;
    }});s.on('connect',()=>s.write(packet(fullLogin?99991:694,fullLogin?[{}]:[],i)));sockets.push(s);
    if(fullLogin ? i%5===4 : i%10===9)await pause(fullLogin?100:25);
   }
   for(let k=0;k<1800&&sockets.filter(s=>s.authed).length<n;k++)await pause(100);
   if(sockets.filter(s=>s.authed).length!==n)throw Error('incomplete authentication '+sockets.filter(s=>s.authed).length+'/'+n);
   // Wait for the first request from every connection before sampling.
   const warm=[];sockets.forEach((s,i)=>{if(s.writable){s.started={time:performance.now(),samples:warm};s.write(packet(21,[501,501],i));}});
   for(let k=0;k<150&&warm.length<n;k++)await pause(100);
   if(warm.length!==n)throw Error('incomplete warmup '+warm.length+'/'+n);
   await pause(700);
   const liveCount=await rpc({live:n});
   if(fullLogin&&liveCount.live!==n)throw Error('Incomplete broadcast registration '+liveCount.live+'/'+n);
   async function measure(ms,burstSpec){
    const samples=[];let sent=0;const failBefore=fail;
    await rpc({reset:true});
    const cpuStart=require('os').cpus(), cpuPeaks=cpuStart.map(()=>0);
    let lastCpu=cpuStart;
    const sampleCpu=()=>{
      const cur=require('os').cpus();
      cur.forEach((c,i)=>{
        const prev=lastCpu[i];if(!prev)return;
        const total=Object.values(c.times).reduce((a,b)=>a+b,0)-Object.values(prev.times).reduce((a,b)=>a+b,0);
        const busy=total-(c.times.idle-prev.times.idle);
        if(total>0)cpuPeaks[i]=Math.max(cpuPeaks[i],100*busy/total);
      });lastCpu=cur;
    };
    const cpuTimer=setInterval(sampleCpu,250);
    const cpuBefore=await rpc({stats:true});
    function poll(){sockets.forEach((s,i)=>{if(s.destroyed||!s.writable||s.started)return;
      s.started={time:performance.now(),samples};sent++;s.write(packet(21,[501+i%12,501+i%9],i));});}
    poll();const timer=setInterval(poll,2000);
    let burst=null;
    let probeTimer=null;const probe=[];let probeStart=0;
    if(burstSpec){
      const sock=sockets[0];
      sock.on('data',buf=>{});sock.probe=()=>{if(!probeStart&&sock.writable){probeStart=performance.now();sock.write(packet(694,[],0));}};
      sock.on('probeReply',()=>{if(probeStart){probe.push(performance.now()-probeStart);probeStart=0;}});
      probeTimer=setInterval(sock.probe,50);
      await pause(250);burst=await rpc(burstSpec);await pause(300);
    }
    await pause(ms);clearInterval(timer);if(probeTimer)clearInterval(probeTimer);await pause(400);
    const st=await rpc({stats:true});
    clearInterval(cpuTimer);sampleCpu();
    const coreAvg=lastCpu.map((c,i)=>{
      const prev=cpuStart[i];if(!prev)return 0;
      const total=Object.values(c.times).reduce((a,b)=>a+b,0)-Object.values(prev.times).reduce((a,b)=>a+b,0);
      return total>0?100*(total-(c.times.idle-prev.times.idle))/total:0;
    });
    return {...summary(samples,sent,fail-failBefore),pending:sent-samples.length,loopMax:+st.loopMax.toFixed(1),loopP95:+st.loopP95.toFixed(1),hottestCoreAvg:+Math.max(...coreAvg).toFixed(1),hottestCorePeak:+Math.max(...cpuPeaks).toFixed(1),processCpuMs:+((st.cpu.user+st.cpu.system-cpuBefore.cpu.user-cpuBefore.cpu.system)/1000).toFixed(1),pool:st.pool,profile:st.profile,rssMiB:Math.round(st.rss/1048576),burst,probeMax:probe.length?+Math.max(...probe).toFixed(1):null};
   }
   const base=await measure(5000,null);
   const burst=process.env.BURST ? {burst:Number(process.env.BURST),cities:Number(process.env.CITIES||1),offset:40} : null;
   const combat=burst?await measure(5000,burst):null;
   console.log(JSON.stringify({connections:n,fullLogin,registeredForBroadcast:liveCount.live,base,combat,connectionErrors:fail}));
   sockets.forEach(s=>s.destroy());await pause(500);
   if(fail||base.pending>n*.1||base.loopMax>5000||base.p95>2500)break;
  }
 }catch(e){console.error(String(e));exit=1;}finally{child.kill('SIGKILL');process.exit(exit);}})();
}
