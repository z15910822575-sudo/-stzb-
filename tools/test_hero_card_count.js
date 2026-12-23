'use strict';
const assert=require('assert/strict'),fs=require('fs'),path=require('path'),os=require('os');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-card-count-'));
try {
  for(const dir of ['lib','config','data']) fs.cpSync(path.join(root,dir),path.join(tmp,dir),{
    recursive:true,filter:p=>!['characters.json','accounts.json','lands.json','battles.json','tcp_session_state.json'].includes(path.basename(p)) && !path.basename(p).startsWith('portrait')
  });
  for(const n of ['characters','accounts','lands','battles','tcp_session_state'])fs.writeFileSync(path.join(tmp,'data',n+'.json'),'{}');
  const world=require(path.join(tmp,'lib/world')),schema=require(path.join(tmp,'lib/schema99991'));
  assert.equal(schema.cardCountValue({heroes:[]}), '0,0;1,0;2,0;');
  assert.equal(schema.cardCountValue({heroes:[{heroId:100016},{heroId:100017,seasonOnly:1}]}),'0,1;1,0;2,1;');
  const {char}=world.ensureCharacter(998877660,9993,'测试');
  const table=schema.build({char,serverId:9993},true).find(x=>x[0]==='Tb_user_stuff_temp');
  const col=schema.tableColumns('Tb_user_stuff_temp').indexOf('card_count');
  assert.equal(table[1][0][col],schema.cardCountValue(char));
  assert.match(table[1][0][col],/^0,\d+;1,\d+;2,\d+;$/);
  console.log('PASS 武将卡数量登录字段与分类字符串');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
