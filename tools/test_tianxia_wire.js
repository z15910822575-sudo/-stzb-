'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'tianxia-wire-'));
try{
 for(const d of ['lib','config'])fs.cpSync(path.join(root,d),path.join(tmp,d),{recursive:true});
 fs.mkdirSync(path.join(tmp,'data'));
 fs.writeFileSync(path.join(tmp,'data/tianxia_test_defaults.json'),'[]');
 for(const f of ['tianxia_cfg.json','b_class.json'])
  fs.copyFileSync(path.join(root,'data',f),path.join(tmp,'data',f));
 fs.writeFileSync(path.join(tmp,'data/servers.json'),JSON.stringify([{id:3,name:'测试',season:'s1',openTime:1797985839}]));
 const lib=n=>require(path.join(tmp,'lib',n)),b=lib('b-class'),p=lib('tianxia-progress'),cfg=lib('tianxia-config');
 // 原始 871 报文的进度编号和记录编号顺序。
 const sample=[[1,92],[2,94],[3,95],[4,96],[5,97],[11,98],[12,99],[6,101],[13,102],[7,103],[8,104],[9,105],[10,106]];
 const list=b.cfg().season.progress,open=1797985839;
 assert.deepEqual(list.map(x=>x.progress_id).sort((a,b)=>a-b).slice(0,13),sample.map(x=>x[0]).sort((a,b)=>a-b),'基础编号应与 871 原始报文一致');
 const empty={landLevels:Array(10).fill(0),memberCounts:[],cities:[],fertile:0,rankedUnions:0,destroyedCorps:0,nations:0};
 const old=p.rows(list,1765000000,3,{snapshot:empty,now:open});
 assert.deepEqual(old.map(x=>[x.progress_id,x.id]),sample,'原始链路顺序');
 let rows=p.rows(list,open,3,{snapshot:empty,now:open});
 assert.deepEqual(rows.map(x=>x.progress_id),[1,2,3,4,5,11,12,14,6,13,7,8,9,10]);
 assert.equal(cfg.byProgressId(rows[0].progress_id,open).name,'北芒救驾');
 assert.equal(rows[0].state,0);assert.equal(rows[1].state,10);
 const full={...empty,landLevels:[0,10000,0,0,0,0,0,0,0,0]};
 rows=p.rows(list,open,3,{snapshot:full,now:open+1});
 assert.equal(rows[0].state,1);assert.equal(rows[1].state,0);
 b.seasonProgress=()=>rows;
 const row=lib('tianxia-state').configRow(open,3);
 assert.equal(row[1],1);assert(row[2].split(',').includes('1'));
 console.log('S1 天下 871 编号、阶段推进及登录状态测试通过');
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
