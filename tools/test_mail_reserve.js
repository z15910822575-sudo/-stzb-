'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path'),Module=require('module');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mail-reserve-test-'));
try {
 const root=path.resolve(__dirname,'..');
 for(const dir of ['lib','data','cfg']) if(fs.existsSync(path.join(root,dir))) fs.cpSync(path.join(root,dir),path.join(tmp,dir),{recursive:true});
 if(process.argv[2])for(const f of ['lib/tcp.js','lib/routes-admin.js'])fs.copyFileSync(path.join(process.argv[2],f),path.join(tmp,f));
 fs.writeFileSync(path.join(tmp,'data/servers.json'),JSON.stringify([{id:1,name:'测试服',status:'smooth'}]));
 const chars=JSON.parse(fs.readFileSync(path.join(tmp,'data/characters.json'))),base=Object.values(chars)[0];
 const c={...base,userid:990001,serverId:1,name:'邮件测试',unionId:0,reserve:{count:10,max:20,rate:0,time:Math.floor(Date.now()/1000)},items:[],res:{...base.res,hufu:0,yufu:0}};
 fs.writeFileSync(path.join(tmp,'data/characters.json'),JSON.stringify({'990001:1':c}));
 fs.writeFileSync(path.join(tmp,'data/mail.json'),JSON.stringify({'990001:1':{mails:[],seq:1}}));
 const file=path.join(tmp,'lib/tcp.js'),mod=new Module(file,module);mod.filename=file;mod.paths=Module._nodeModulePaths(path.dirname(file));
 mod._compile(fs.readFileSync(file,'utf8')+'\nmodule.exports.testHandlers=gameHandlers;',file);
 const world=require(path.join(tmp,'lib/world')),mail=require(path.join(tmp,'lib/mail')),schema=require(path.join(tmp,'lib/schema99991'));
 const h=mod.exports.testHandlers({sdkuid:990001,serverId:1,nickname:'邮件测试'});
 const router=require(path.join(tmp,'lib/routes-admin')).buildAdminRouter({});
 function send(body){let out;router.match('POST','/api/gm/mail').route.handler({body:{userid:990001,serverId:1,...body},json:(data,status=200)=>out={data,status},note(){}});return out;}
 for(const reserve of [-1,1.5,'abc',Infinity,100000001])assert.equal(send({reserve}).status,400);
 const sent=send({reserve:100000,title:'预备兵测试'});assert(sent.data.ok);assert.equal(sent.data.reserve,100000);
 const id=sent.data.mailId;assert(mail.info(990001,1,id)[2].includes('10,100000;'));assert(mail.info(990001,1,id)[1].includes('resource,10,100000;'));
 assert.equal(world.getCharacter(990001,1).reserve.count,10,'发送不应提前到账');
 const response=h[208]([id]);assert.equal(world.getCharacter(990001,1).reserve.count,100010);assert.equal(world.getCharacter(990001,1).reserve.max,100010);
 assert(response.pushes.some(p=>p[0]===90005&&p[1].some(op=>op[1]==='Tb_user_city')),'必须推送主城预备兵');
 h[208]([id]);assert.equal(world.getCharacter(990001,1).reserve.count,100010,'重复领取不得加兵');
 assert(send({reserve:100,hufu:30,yufu:20}).data.ok);assert(send({reserve:200}).data.ok);
 assert.equal(mail.claimAllQuery(990001,1)[2],2);h[221]([]);
 const after=world.getCharacter(990001,1);assert.equal(after.reserve.count,100310);assert.equal(after.res.hufu,30);assert.equal(after.res.yufu,20);
 assert(!(after.items||[]).some(i=>i.itemId===10||i.item_id===10),'预备兵不能进入背包');
 h[221]([]);assert.equal(world.getCharacter(990001,1).reserve.count,100310);
 world.reset();assert.equal(world.getCharacter(990001,1).reserve.count,100310,'重读存档必须保留超容量奖励');
 console.log('PASS：后台校验、预备兵附件、领取前不发放、单领、批量领取、重复领取、混合奖励、在线主城刷新及持久化');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
