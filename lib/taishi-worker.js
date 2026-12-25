'use strict';
const {Worker}=require('worker_threads'),path=require('path');
const scope=require('./land-scope'),authority=require('./taishi-worker-authority');
const single=require('./taishi-runtime'),multi=require('./taishi-multi-runtime');
const camp=require('./taishi-camp'),cfg=require('../data/taishi_s1.json');
let worker=null,sequence=0,retryAt=0,reportedThread=0;
const metrics={battles:0,steps:0,snapshots:0,errors:0,threadId:0};
const requests=new Map(),sessions=new Map();
let log=()=>{};
function setLogger(fn){log=fn||(()=>{});}
function fail(w,error){
 if(worker!==w)return;
 worker=null;retryAt=Date.now()+3000;metrics.errors++;
 for(const p of requests.values()){clearTimeout(p.timer);p.reject(error);}
 requests.clear();
 for(const s of sessions.values()){s.initialized=false;s.lastSnapshot=0;}
 log('太师 Worker 已停止：'+error.message);
}
function ensure(){
 if(worker)return worker;
 if(Date.now()<retryAt)throw Error('太师 Worker 等待重启');
 const w=new Worker(path.join(__dirname,'taishi-worker-thread.js'));worker=w;
 w.on('online',()=>log('太师 Worker 已启动，线程 '+w.threadId,'info'));
 w.on('message',m=>{
  const p=requests.get(m.id);if(!p)return;
  requests.delete(m.id);clearTimeout(p.timer);
  if(m.error)p.reject(Error(m.error));else p.resolve(m.result);
 });
 w.on('error',e=>fail(w,e));
 w.on('exit',code=>{if(worker===w)fail(w,Error('退出码 '+code));});
 w.unref();return w;
}
function request(op,sid,data,time,transfer=[]){
 return new Promise((resolve,reject)=>{
  let w;
  try{w=ensure();}catch(e){reject(e);return;}
  const id=++sequence,timer=setTimeout(()=>{
   fail(w,Error('任务超时'));w.terminate().catch(()=>{});
  },60000);
  requests.set(id,{resolve,reject,timer});
  try{w.postMessage({id,op,sid,data,time},transfer);}
  catch(e){clearTimeout(timer);requests.delete(id);reject(e);}
 });
}
function homes(sid){
 return camp.all(sid).map(h=>({wid:h.wid,uid:h.uid,unionId:h.unionId,aiId:h.aiId,
   range:cfg.users.find(u=>u.id===h.aiId).range,special:h.wid===camp.CAMP.wid}));
}
function readSlot(sid,h,i){
 const s=h.special?single.workerSlot(sid,i):multi.workerSlot(sid,h.wid,i);
 return h.special?{next:s.nextAt,m:s.mission||null}:{next:s.next,m:s.m||null};
}
function writeSlot(sid,h,i,s,cursor,time){
 if(h.special)single.workerApply(sid,i,{nextAt:s.next,mission:s.m});
 else multi.workerApply(sid,h.wid,i,{next:s.next,m:s.m},cursor,time);
}
function matching(s,b){return Number(s.next)===Number(b.next)&&Number(s.m?.depart||0)===Number(b.depart||0);}
async function run(world,sid,time,onEvent,session){
 const w=ensure();
 if(!session.initialized){
  session.homes=homes(sid);session.byWid=new Map(session.homes.map(h=>[h.wid,h]));
  const snap=scope.run(sid,()=>authority.snapshot(world,sid));metrics.snapshots++;
  const data={homes:session.homes,single:single.workerState(sid,time),multi:multi.workerState(sid,time),snapshot:snap};
  await request('init',sid,data,time,[snap.lands.buffer]);
  if(worker!==w)throw Error('太师 Worker 已重启');
  session.initialized=true;session.lastSnapshot=time;
 }else if(time-session.lastSnapshot>=15){
  const snap=scope.run(sid,()=>authority.snapshot(world,sid));metrics.snapshots++;
  await request('snapshot',sid,snap,time,[snap.lands.buffer]);session.lastSnapshot=time;
 }
 // 官方太师乱汉：夜间只防御营地周围领地，不发起新的进攻（北京时间0:00-8:00）。
 const bjHour=new Date((Number(time)+8*3600)*1000).getUTCHours();
 const plan=bjHour<8?{actions:[],versions:[],cursor:0}:await request('step',sid,null,time),acks=[];metrics.steps++;
 for(const a of plan.actions){
  const h=session.byWid.get(a.home);if(!h)continue;
  const current=readSlot(sid,h,a.i);
  let next=current,change,event;
  if(matching(current,a.before)){
   if(a.type==='start'){
    next=scope.run(sid,()=>authority.valid(world,sid,h,a.after.m))?a.after:{next:time+30,m:null};
   }else if(a.type==='arrive'){
    const job=scope.run(sid,()=>authority.prepare(world,sid,h,current.m,a.i));
    if(!job)next={next:current.next,m:{...current.m,settled:true,captured:false}};
    else{
     const r=await request('battle',sid,{kind:job.kind,attackers:job.attackers,sides:job.sides},time);
     if(!r.threadId)throw Error('战斗未在 Worker 执行');
     metrics.battles++;metrics.threadId=r.threadId;
     if(reportedThread!==r.threadId){reportedThread=r.threadId;log('太师战斗已在 Worker 执行，线程 '+r.threadId,'info');}
     const outcome=scope.run(sid,()=>authority.commit(world,sid,h,current.m,job,r));
     if(!outcome.retry){
      let nm={...current.m,settled:true,captured:!!outcome.captured,hp:r.hp},nextAt=current.next;
      if(outcome.holdSeconds&&outcome.captured){
       const travel=Math.max(0,Number(current.m.arrive)-Number(current.m.depart||0));
       const returnAt=time+Number(outcome.holdSeconds),oldHome=Number(current.m.home)||time;
       const rest=Math.max(0,Number(current.next)-oldHome),home=returnAt+travel;
       nm={...nm,returnAt,home};nextAt=home+rest;
      }
      next={next:nextAt,m:nm};
      change=outcome.change;
      event=outcome.event;
     }
    }
   }else next=a.after;
   if(next!==current)writeSlot(sid,h,a.i,next,plan.cursor,time);
  }
  acks.push({home:a.home,i:a.i,...next,change});
  if(event)try{onEvent(event,sid);}catch(e){log('太师地图同步失败：'+e.message);}
 }
 if(plan.versions.includes('single'))single.workerVersion(sid,require('./taishi-offense').cfg.version);
 if(plan.versions.includes('multi'))multi.workerVersion(sid,require('./taishi-offense').cfg.version);
 multi.workerFlush(sid,time);
 await request('ack',sid,acks,time);
}
function pulse(world,sid,onEvent,clock){
 let s=sessions.get(sid);
 if(!s){s={busy:false,initialized:false,lastSnapshot:0};sessions.set(sid,s);}
 if(s.busy)return s.promise;
 s.busy=true;
 const time=Number(clock)||Math.floor(Date.now()/1000);
 s.promise=run(world,sid,time,onEvent,s).then(()=>true).catch(e=>{
  // 任一消息或提交异常后重建镜像，避免 Worker 使用未确认的队列。
  s.initialized=false;log('太师 Worker 调度失败，区服 '+sid+'：'+e.message);return false;
 }).finally(()=>{s.busy=false;});
 return s.promise;
}
function close(){
 const w=worker;if(!w)return;
 fail(w,Error('服务关闭'));w.terminate().catch(()=>{});
}
// GM 直接改过区服的太师出征队列后，让 Worker 侧镜像在下一拍用主线程存档重建。
function reinit(sid){
 const s=sessions.get(Number(sid));
 if(s){s.initialized=false;s.lastSnapshot=0;}
}
module.exports={pulse,close,reinit,setLogger,stats:()=>({...metrics})};
