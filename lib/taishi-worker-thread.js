'use strict';
const {parentPort,threadId}=require('worker_threads');
const planners=new Map();
parentPort.on('message',msg=>{
 try{
  let result;
  if(msg.op==='init'){
   const {Planner}=require('./taishi-worker-planner');
   planners.set(msg.sid,new Planner(msg.data));result=true;
  }else if(msg.op==='battle'){
   result={...require('./taishi-worker-battle').simulate(msg.data),threadId};
  }else{
   const p=planners.get(msg.sid);if(!p)throw Error('太师 Worker 尚未初始化');
   if(msg.op==='snapshot'){p.snapshot(msg.data);result=true;}
   else if(msg.op==='step')result=p.step(msg.time);
   else if(msg.op==='ack'){p.ack(msg.data);result=true;}
   else throw Error('未知操作 '+msg.op);
  }
  parentPort.postMessage({id:msg.id,result});
 }catch(e){parentPort.postMessage({id:msg.id,error:e.stack||e.message});}
});
