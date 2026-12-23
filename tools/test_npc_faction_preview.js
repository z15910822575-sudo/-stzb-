'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'npc-preview-'));
try {
 fs.cpSync(root+'/lib',tmp+'/lib',{recursive:true});
 fs.mkdirSync(tmp+'/data',{recursive:true});
 for(const dir of ['map','seasons'])fs.cpSync(root+'/data/'+dir,tmp+'/data/'+dir,{recursive:true});
 fs.copyFileSync(root+'/data/table_schema_99991.txt',tmp+'/data/table_schema_99991.txt');
 fs.writeFileSync(tmp+'/data/characters.json','{}');
 // 只复制模块直接引用的配置表，存档文件由测试环境自行创建。
 for(const file of fs.readdirSync(root+'/lib').filter(f=>f.endsWith('.js'))){
  const source=fs.readFileSync(root+'/lib/'+file,'utf8');
  for(const match of source.matchAll(/require\(['"]\.\.\/data\/([^'"]+\.json)['"]\)/g)){
   const src=path.join(root,'data',match[1]),dest=path.join(tmp,'data',match[1]);
   if(fs.existsSync(src)&&!fs.existsSync(dest)){fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(src,dest);}
  }
 }
 fs.writeFileSync(tmp+'/data/servers.json',JSON.stringify([
  {id:1,name:'测试一区',season:'s1'},{id:2,name:'测试二区',season:'s2'}]));
 const world=require(tmp+'/lib/world'),preview=require(tmp+'/lib/npc-faction-preview');
 const schema=require(tmp+'/lib/schema99991'),city=world.npcCityAt(preview.LUOYANG);
 assert.equal(city.name,'洛阳');
 assert.equal(preview.forceFor(city,1,{}),48);
 assert.equal(preview.forceFor(city,2,{}),0);
 assert.equal(preview.forceFor(city,1,{unionId:123}),0);
 assert.equal(preview.forceFor(city,1,{ownerUid:123}),0);
 assert.equal(preview.forceFor(city,1,{capturedAt:123}),0);
 assert.equal(preview.forceFor(world.npcCityAt(4460293),1,{}),0);
 const scene=world.scenePayload(499,499,503,503,1)[14];
 for(let x=499;x<=503;x++)for(let y=499;y<=503;y++){
  const row=scene[x*10000+y]?.[0];
  assert(row,'缺少洛阳地块 '+x+','+y);
  assert.equal(row[12],48);
 }
 assert.equal(scene[preview.LUOYANG][0][5],city.facade);
 assert.equal(scene[preview.LUOYANG][0][13],'');
 const cols=schema.tableColumns('Tb_world_city');
 assert.equal(world.npcCityRow(city,1)[cols.indexOf('force_type')],48);
 assert(!world.scenePayload(499,499,503,503,2)[14][preview.LUOYANG]);
 const rows=world.worldCityRows({userid:100,serverId:1,cityWid:2000101});
 assert.equal(rows.filter(r=>Number(r[0])===preview.LUOYANG).length,1);
 console.log('PASS S1 洛阳外观、25 格、登录数据、占领后恢复与赛季隔离');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
