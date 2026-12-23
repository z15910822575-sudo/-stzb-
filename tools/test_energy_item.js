'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-energy-item-'));
const oldNow=Date.now;let clock=1800000000;Date.now=()=>clock*1000;
try {
 fs.cpSync(root+'/lib',tmp+'/lib',{recursive:true});fs.cpSync(root+'/data',tmp+'/data',{recursive:true});
 fs.writeFileSync(tmp+'/data/characters.json','{}');
 const w=require(tmp+'/lib/world'),s=require(tmp+'/lib/schema99991');
 const c={userid:909010,serverId:1,cityWid:5150816,createTime:clock,heroes:[],items:[],armies:[],builds:[],marches:[],res:{},resTime:clock};
 for(const [id,level,energy] of [[1,49,400000],[2,50,400000],[3,5,1000000],[4,5,900000]])c.heroes.push({id,heroId:100013,level,exp:0,energy,energyTime:clock,hp:100});
 c.items=[{id:101,itemId:2000100014,num:10,validTime:0}];w.upsertCharacter(c);
 const use=data=>w.useHeroEnergyItem(c.userid,1,data);
 let r=use([1,1]);assert(r.ok);assert.equal(c.heroes[0].energy,600000);assert.equal(c.items[0].num,9);
 const cols=s.tableColumns('Tb_hero'),row=s.heroRow(c,c.heroes[0]);assert.equal(row[cols.indexOf('energy')],600000);
 const unchanged=data=>{const before=JSON.stringify({heroes:c.heroes,items:c.items});const result=use(data);assert(!result.ok);assert.equal(JSON.stringify({heroes:c.heroes,items:c.items}),before);return result.error;};
 assert.equal(unchanged([2,1]),'hero_level_limit');assert.equal(unchanged([3,1]),'energy_full');
 assert.equal(unchanged([999,1]),'hero_not_owned');assert.equal(unchanged([1,3]),'too_many_energy_items');
 for(const data of [[],[1],[1,0],[1,-1],[1,1.5],[1,1,1,1],null])assert.equal(unchanged(data),'bad_args');
 assert.equal(unchanged([1,1,2,1]),'hero_level_limit'); // 整批拒绝，不先扣第一个
 c.items[0].num=1;assert.equal(unchanged([1,1,4,1]),'item_not_enough');
 c.items[0].num=3;r=use([1,2,4,1]);assert(r.ok);assert(r.removed);assert.equal(c.items.length,0);
 assert.equal(c.heroes[0].energy,1000000);assert.equal(c.heroes[3].energy,1000000);
 c.items=[{id:102,itemId:2000100014,num:1}];c.heroes[0].energy=500000;c.heroes[0].energyTime=clock-200;
 r=use([1,1]);assert(r.ok);assert.equal(c.heroes[0].energy,710000);assert.equal(c.heroes[0].energyTime,clock);
 const saved=JSON.parse(fs.readFileSync(tmp+'/data/characters.json'))['909010:1'];assert.equal(saved.heroes[0].energy,710000);assert.equal(saved.items.length,0);
 console.log('PASS 20 energy/item; level49 allowed/50 rejected; batch atomicity; ownership/count/inventory validation; cap100; natural recovery; DB row and saved energy; delete exhausted stack');
}finally{Date.now=oldNow;fs.rmSync(tmp,{recursive:true,force:true});}
