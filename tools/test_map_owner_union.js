'use strict';
const fs=require('fs'), path=require('path'), os=require('os'), assert=require('assert/strict');
const root=path.resolve(__dirname,'..'), tmp=fs.mkdtempSync(path.join(os.tmpdir(),'map-owner-union-'));
try {
  fs.cpSync(path.join(root,'lib'),path.join(tmp,'lib'),{recursive:true});
  fs.mkdirSync(path.join(tmp,'data'));
  // Static configuration is copied into the isolated test directory.
  const configs=new Set();
  for (const f of fs.readdirSync(path.join(root,'lib'))) {
    if (!f.endsWith('.js')) continue;
    const source=fs.readFileSync(path.join(root,'lib',f),'utf8');
    for (const m of source.matchAll(/require\(['"]\.\.\/data\/([A-Za-z0-9_-]+\.json)['"]\)/g)) configs.add(m[1]);
  }
  for (const f of configs) if(fs.existsSync(path.join(root,'data',f)))
    fs.copyFileSync(path.join(root,'data',f),path.join(tmp,'data',f));
  fs.writeFileSync(path.join(tmp,'data','characters.json'),'{}');
  const w=require(path.join(tmp,'lib/world'));
  w.upsertCharacter({userid:10,serverId:1,unionId:77,cityWid:1000100,heroes:[],armies:[],builds:[]});
  w.upsertCharacter({userid:10,serverId:2,unionId:88,cityWid:1000200,heroes:[],armies:[],builds:[]});
  const land={owner:10,serverId:1,level:1,time:100};
  assert.equal(w.landMapRow(1000101,land,1)[0][3],77);
  assert.equal(w.landMapRow(1000101,land,2)[0][3],88);
  assert.equal(w.landMapRow(1000101,{...land,owner:0},1)[0][3],0);
  assert.equal(w.landWorldRow(1000101,land,1)[8],77);
  assert.equal(w.landWorldRow(1000101,land,2)[8],88);
  console.log('Map owner union tests passed');
} finally { fs.rmSync(tmp,{recursive:true,force:true}); }
