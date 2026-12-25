'use strict';
// 同一文件只允许一个后台快照写入。同步保存会使旧快照失效。
const snapshot=require('./async-snapshot');
function create(file,read,syncWrite,format='json',delay=1500,afterWrite){
 let epoch=0,activeEpoch=-1,dirty=false,running=false,timer=null;
 function sync(){
  epoch++;dirty=false;if(timer){clearTimeout(timer);timer=null;}
  const profile=require('./battle-profile'),at=profile.start();
  try{syncWrite();}catch(e){dirty=true;throw e;}finally{profile.end('snapshot_store_sync',at);}
 }
 function schedule(){
  if(timer||running||!dirty)return;
  timer=setTimeout(()=>{timer=null;dispatch();},delay);timer.unref();
 }
 async function dispatch(){
  if(running||!dirty)return;
  running=true;dirty=false;
  const e=epoch;activeEpoch=e;
  try{const ok=await snapshot.writeObject(file,read(),()=>epoch===e,{format});
      if(ok&&afterWrite)try{afterWrite();}catch(err){console.error('[后台存档]',file,err.message);}}
  catch(err){dirty=true;console.error('[后台存档]',file,err.message);}
  finally{running=false;schedule();}
 }
 function soon(){dirty=true;schedule();}
 process.on('exit',()=>{if(dirty||(running&&activeEpoch===epoch))try{sync();}catch(e){console.error('[退出存档]',file,e.message);}});
 return {sync,soon};
}
module.exports={create};
