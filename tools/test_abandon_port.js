'use strict';
const fs=require('fs'), os=require('os'), path=require('path'), assert=require('assert/strict'), Module=require('module');
const root=path.resolve(__dirname,'..'), tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-port-'));
try {
  fs.cpSync(root+'/lib',tmp+'/lib',{recursive:true});
  fs.mkdirSync(tmp+'/data');
  for(const e of fs.readdirSync(root+'/data',{withFileTypes:true})) {
    if(e.name==='map'&&e.isDirectory())fs.symlinkSync(root+'/data/map',tmp+'/data/map','dir');
    else if(e.isFile()&&/\.(json|txt)$/.test(e.name))fs.copyFileSync(root+'/data/'+e.name,tmp+'/data/'+e.name);
  }
  for(const f of ['characters','lands','battles'])fs.writeFileSync(tmp+'/data/'+f+'.json','{}');
  fs.rmSync(tmp+'/data/npc_sieges.json',{force:true});
  if(fs.existsSync(root+'/cfg'))fs.symlinkSync(root+'/cfg',tmp+'/cfg','dir');
  const w=require(tmp+'/lib/world'), siege=require(tmp+'/lib/npc-siege');
  const port=w.mapCities().find(c=>Number(c.city_type)===6);
  const other=w.mapCities().find(c=>Number(c.city_type)===6&&c.wid!==port.wid);
  const owner=900001;
  const state=(city,sid)=>({wid:city.wid,serverId:sid,ownerUid:owner,unionId:100,
    capturedAt:1,protectEnd:0,durability:200,durabilityTime:1,revision:1,enemy:null,defenderStates:[]});
  fs.writeFileSync(tmp+'/data/npc_sieges.json',JSON.stringify({version:1,states:{
    ['1:'+port.wid]:state(port,1),['2:'+port.wid]:state(port,2),['1:'+other.wid]:state(other,1)}}));
  siege.reset();
  const c={userid:owner,serverId:1,armies:[{armyId:1,state:5,resideWid:port.wid}]};
  w.allChars()[owner+':1']=c;
  assert.equal(siege.abandonPort(900002,1,port.wid).error,'not_owner');
  assert.equal(siege.abandonPort(owner,3,port.wid).error,'not_owner');
  assert.equal(siege.abandonPort(owner,1,port.wid).error,'army_present');
  c.armies[0].resideWid=100;
  require(tmp+'/lib/servers').list=()=>[{id:1}];
  const file=tmp+'/lib/tcp.js', tcp=new Module(file,module);
  tcp.filename=file;tcp.paths=Module._nodeModulePaths(path.dirname(file));
  tcp._compile(fs.readFileSync(file,'utf8')+'\nmodule.exports.handlers=gameHandlers;',file);
  const handler=tcp.exports.handlers({sdkuid:owner,localPort:58209,cfg:{gameTcp:58209}})[56];
  const response=handler([port.wid]);
  assert(!response.pushes);
  assert.deepEqual(response.reply,[56,[]]);
  assert.equal(siege.view(port,1).ownerUid,0);
  assert.equal(siege.view(port,1).unionId,0);
  assert.equal(siege.view(port,2).ownerUid,owner);
  assert.equal(siege.view(other,1).ownerUid,owner);
  siege.reset();assert.equal(siege.view(port,1).ownerUid,0);
  assert.equal(handler([port.wid]).pushes[0][0],90002);
  console.log('personal port abandonment tests passed');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
