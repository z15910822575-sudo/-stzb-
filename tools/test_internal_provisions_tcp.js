'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),net=require('net'),assert=require('assert/strict');
if(process.env.STZB_PROVISIONS_TEST !== '1'){
  const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-provisions-test-'));
  try {
    for(const name of ['lib','data','config']) fs.cpSync(path.join(root,name),path.join(tmp,name),
      {recursive:true,filter:src=>!['portrait_assets','characters.json','battles.json','accounts.json','tcp_session_state.json','lands.json'].includes(path.basename(src))});
    for(const f of ['characters','battles','accounts','tcp_session_state','lands'])fs.writeFileSync(path.join(tmp,'data',f+'.json'),'{}');
    fs.mkdirSync(path.join(tmp,'tools'));fs.copyFileSync(__filename,path.join(tmp,'tools',path.basename(__filename)));
    const r=require('child_process').spawnSync(process.execPath,[path.join(tmp,'tools',path.basename(__filename))],
      {stdio:'inherit',env:{...process.env,STZB_PROVISIONS_TEST:'1',GAME_TCP_COUNT:'1'}});
    if(r.error)throw r.error;process.exitCode=r.status ?? 1;
  } finally {fs.rmSync(tmp,{recursive:true,force:true});}
} else {
  const w=require('../lib/world'),store=require('../lib/store'),sessions=require('../lib/tcp-session-state'),
    proto=require('../lib/protocol'),servers=require('../lib/servers');
  servers.list=()=>[{id:1,name:'test'}];
  const now=Math.floor(Date.now()/1000),uid=900001,city=5150816;
  w.upsertCharacter({userid:uid,serverId:1,name:'测试',createTime:now,cityWid:city,cityType:1,beginnerProfile:true,
    builds:[{id:1,buildId:10,level:1,state:0,cityWid:city}],heroes:[],armies:[],marches:[],
    resTime:now,res:{wood:100,stone:100,iron:100,food:100,money:1000,hufu:100,
      woodMax:1000000,stoneMax:1000000,ironMax:1000000,foodMax:1000000},
    reserve:{count:100,time:now,rate:582,max:24600}});
  const token='a'.repeat(32);store.issueToken(uid,'test');sessions.bind(token,uid,1);
  const port=30000+process.pid%15000,live=require('../lib/tcp').startTcpServers({host:'127.0.0.1',gameTcp:port,loginTcp:port+1});
  let socket;const frames=[];
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  async function wait(cmd,start=0){for(let i=0;i<200;i++){const n=frames.findIndex((x,j)=>j>=start&&x.cmd===cmd);if(n>=0)return n;await sleep(20);}throw Error('回包超时 '+cmd);}
  function send(cmd,body){const b=proto.encodeUp(cmd,{plain:JSON.stringify(body),serverId:1});const auth=Buffer.alloc(36);Buffer.from(token).copy(auth,4);auth.copy(b,8);socket.write(b);}
  (async()=>{try{
    await Promise.all([live.login,...live.games].map(s=>s.listening?Promise.resolve():new Promise(r=>s.once('listening',r))));
    socket=net.connect(port,'127.0.0.1');const parser=new proto.FrameParser('down');
    socket.on('data',chunk=>{for(const f of parser.push(chunk)){let p;try{p=JSON.parse(f.plainText);}catch{p=null;}frames.push({cmd:f.cmd,p});}});
    await new Promise((r,j)=>{socket.once('connect',r);socket.once('error',j);});
    send(694,[]);await wait(5028);
    const c=w.getCharacter(uid,1);let start=frames.length;
    send(29990,[city,'__stzb_provisions_v1__','recruit']);let n=await wait(29990,start);
    assert(frames[n].p>0);assert(frames.slice(start,n).some(x=>x.cmd===90005&&x.p.some(op=>op[1]==='Tb_user_city')));
    start=frames.length;send(29990,[city,'__stzb_provisions_v1__','recruit']);await wait(90002,start);
    const land=5150817;w.lands(1)[land]={owner:uid,serverId:1,level:4};
    w.landInfo=()=>({resType:'木'});w.landConfigId=()=>41;
    start=frames.length;send(29991,['__stzb_provisions_v1__','warehouse']);n=await wait(29991,start);
    assert(Array.isArray(frames[n].p)&&frames[n].p[0][1]>0);
    assert(frames.slice(start,n).some(x=>x.cmd===90005&&x.p.some(op=>op[1]==='Tb_user_res')));
    start=frames.length;send(29991,['__stzb_provisions_v1__','warehouse']);await wait(90002,start);
    assert(c.internalProvisions.recruitTime&&c.internalProvisions.warehouseTime);
    console.log('内政完整请求、数据推送及冷却回归通过');
  }finally{socket?.destroy();for(const s of [live.login,...live.games])s.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
}
