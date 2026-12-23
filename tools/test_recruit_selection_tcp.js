'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),net=require('net'),assert=require('assert/strict');
const ROOT=path.join(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-session-test-'));
fs.cpSync(path.join(ROOT,'lib'),path.join(temp,'lib'),{recursive:true});fs.cpSync(path.join(ROOT,'config'),path.join(temp,'config'),{recursive:true});fs.mkdirSync(path.join(temp,'data'),{recursive:true});for(const n of fs.readdirSync(path.join(ROOT,'data'))){if(n.startsWith('portrait')||['characters.json','battles.json','accounts.json','tcp_session_state.json','lands.json'].includes(n))continue;fs.cpSync(path.join(ROOT,'data',n),path.join(temp,'data',n),{recursive:true});}
for(const f of ['characters','battles','accounts','tcp_session_state','lands'])fs.writeFileSync(path.join(temp,'data',f+'.json'),'{}');
process.env.GAME_TCP_COUNT='1';
const w=require(temp+'/lib/world'),store=require(temp+'/lib/store'),registry=require(temp+'/lib/tcp-session-state'),protocol=require(temp+'/lib/protocol'),servers=require(temp+'/lib/servers');servers.list=()=>[{id:1,name:'test'}];
// 测试只验证征兵，隔离复制过来的赛季迁移锁。
const war=require(temp+'/lib/war-preparation'),merge=require(temp+'/lib/season-merge');
war.sourceLocked=()=>false;war.targetPending=()=>false;
merge.sourceLocked=()=>false;merge.targetLocked=()=>false;
require(temp+'/lib/season-rollover').store().locked=()=>false;
const now=Math.floor(Date.now()/1000);
for(const uid of [900001,900002]){const city=uid===900001?5150816:5160820,army=city*10+1;w.upsertCharacter({userid:uid,serverId:1,name:'角色'+uid,createTime:now,cityWid:city,cityType:1,beginnerProfile:true,builds:[{id:1,buildId:10,level:1,state:0,cityWid:city},{id:2,buildId:40,level:1,state:0,cityWid:city}],heroes:[{id:uid+100,heroId:100741,level:5,hp:100,armyId:army,skills:[{id:200126,level:1}]}],armies:[{armyId:army,base:uid+100,middle:0,front:0,state:0,resideWid:city}],marches:[],resTime:now,res:{wood:10000,stone:10000,iron:10000,food:10000,money:10000,hufu:1000,yufu:0,woodMax:985000,stoneMax:985000,ironMax:985000,foodMax:985000}});}
const tokenA=store.issueToken(900001,'A').token,tokenB=store.issueToken(900002,'B').token;
registry.bind('a'.repeat(32),900001,1);registry.bind('b'.repeat(32),900002,1);
registry.remember(900001,1,[[1,'Tb_real_march',[777]],[1,'Tb_army',[999]]]);
const port=30000+process.pid%15000,live=require(temp+'/lib/tcp').startTcpServers({host:'127.0.0.1',gameTcp:port,loginTcp:port+1});
const sockets=[];
async function connect(){const s=net.connect(port,'127.0.0.1');s.frames=[];const parser=new protocol.FrameParser('down');s.on('data',chunk=>{for(const f of parser.push(chunk)){let p;try{p=JSON.parse(f.plainText);}catch{p=null;}s.frames.push({cmd:f.cmd,p});}});await new Promise((r,j)=>{s.once('connect',r);s.once('error',j)});sockets.push(s);return s;}
function send(s,token,cmd=694,body=[],full32=false){const b=protocol.encodeUp(cmd,{plain:JSON.stringify(body),serverId:1});const auth=Buffer.alloc(36);Buffer.from(token.slice(0,full32?32:28)).copy(auth,full32?4:8);auth.copy(b,8);s.write(b);}
const pause=ms=>new Promise(r=>setTimeout(r,ms));

async function waitReply(s,cmd,from=0) {
  for(let i=0;i<300;i++){const at=s.frames.findIndex((f,n)=>n>=from&&f.cmd===cmd);if(at>=0)return at;await pause(20);}
  throw new Error('等待回包超时 '+cmd+'，收到命令 '+s.frames.slice(from).map(f=>f.cmd).join(','));
}
(async()=>{try{
  await Promise.all([live.login,...live.games].map(s=>s.listening?Promise.resolve():new Promise(r=>s.once('listening',r))));
  const a=await connect();send(a,'a'.repeat(32));await waitReply(a,5028);await pause(100);
  const c=w.getCharacter(900001,1),h=c.heroes[0],army=c.armies[0],schema=require(temp+'/lib/schema99991');
  let start=a.frames.length;send(a,'a'.repeat(32),37,[0,[[h.id,100]]]);
  let reply=await waitReply(a,37,start);await pause(100);
  assert(h.recruitment,'未选预备兵进入普通队列');assert.equal(a.frames[reply].p,army.armyId);
  const hp=h.hp,stock=c.reserve.count,wood=c.res.wood;
  start=a.frames.length;send(a,'a'.repeat(32),37,[1,[[h.id,50]]]);
  reply=await waitReply(a,37,start);
  const frames=a.frames.slice(start,reply);
  const db=frames.find(f=>f.cmd===90005&&f.p.some(op=>op[1]==='Tb_hero'&&op[2][1]===h.id));
  assert(db,'勾选预备兵时先同步武将');
  assert(db.p.some(op=>op[1]==='Tb_user_city'),'同步预备兵库存');
  assert.equal(a.frames[reply].p,army.armyId,'回执仍返回部队编号');
  assert(h.hp>=hp+50);assert.equal(c.reserve.count,stock-50);assert.equal(c.res.wood,wood);
  assert.equal(h.recruitment.count,50,'抵扣既有普通队列');
  await pause(100);c.reserve.count=0;c.reserve.time=Math.floor(Date.now()/1000);
  start=a.frames.length;const hp2=h.hp;send(a,'a'.repeat(32),37,[1,[[h.id,10]]]);
  reply=await waitReply(a,37,start);assert.equal(h.hp,hp2);
  assert(a.frames.slice(start,reply).some(f=>f.cmd===90002),'库存不足提示');
  start=a.frames.length;send(a,'a'.repeat(32),37,[3,[[h.id,10]]]);
  reply=await waitReply(a,37,start);assert.equal(h.hp,hp2);
  assert(a.frames.slice(start,reply).some(f=>f.cmd===90002),'未知来源不能误扣普通资源');
  c.reserve.count=30;
  start=a.frames.length;send(a,'a'.repeat(32),37,[5,[[h.id,20]]]);
  reply=await waitReply(a,37,start);assert(h.hp>=hp2+20);assert.equal(c.reserve.count,10);
  start=a.frames.length;send(a,'a'.repeat(32),38,[[[h.id,10,10]],1]);
  reply=await waitReply(a,38,start);assert.equal(c.reserve.count,0);
  assert(a.frames.slice(start,reply).some(f=>f.cmd===90005),'立即征兵仍先同步');
  console.log('PASS 37 普通征兵、勾选预备兵即时补兵、队列抵扣、库存不足、来源校验及回包顺序');
}finally{for(const s of sockets)s.destroy();for(const s of [live.login,...live.games])s.close();fs.rmSync(temp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
