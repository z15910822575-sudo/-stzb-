'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert'),{performance}=require('perf_hooks');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'draw-batch-'));
try {
 const root=path.resolve(__dirname,'..');
 for(const dir of ['lib','data','cfg'])if(fs.existsSync(path.join(root,dir)))fs.cpSync(path.join(root,dir),path.join(tmp,dir),{recursive:true});
 const file=path.join(tmp,'data/characters.json');const chars=JSON.parse(fs.readFileSync(file));const c=Object.values(chars)[0];c.heroes=[];c.cardExtractInfo={};c.res={...c.res,hufu:1000000};fs.writeFileSync(file,JSON.stringify({[`${c.userid}:${c.serverId}`]:c}));
 const w=require(path.join(tmp,'lib/world'));const rename=fs.renameSync;let writes=0;fs.renameSync=(a,b,...rest)=>{if(path.basename(b)==='characters.json')writes++;return rename(a,b,...rest);};
 const stars=JSON.parse(fs.readFileSync(path.join(tmp,'data/hero_star.json')));const ids=Object.keys(stars).filter(id=>stars[id]===5).slice(0,5).map(Number);assert.equal(ids.length,5);
 const start=performance.now();const result=w.drawHeroes(c.userid,c.serverId,5,ids);const elapsed=performance.now()-start;
 fs.renameSync=rename;assert(result.ok);assert.equal(result.rows.length,5);assert.equal(result.newHeroes.length,5);assert(writes>0 && writes<=2,`五连抽写存档 ${writes} 次`);
 const saved=JSON.parse(fs.readFileSync(file));assert.equal(saved[`${c.userid}:${c.serverId}`].heroes.length,5);
 console.log(`PASS 五连新卡批量落盘 ${writes} 次，耗时 ${elapsed.toFixed(1)}ms`);
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
