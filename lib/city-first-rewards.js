'use strict';
const fs=require('fs'), path=require('path');
const FILE=path.join(__dirname,'../data/city-first-rewards.json');
// 各州首次占领对应等级城池的虎符附件。
const REWARDS={3:3000,4:4000,5:5000,6:10000,7:15000,8:20000,9:30000,10:150000};
// 2026-12-25 用户口径：全服首开 4~7 级城，占领同盟全员发虎符（不分州，与每州首占并存）。
const SRV_REWARDS={4:5000,5:10000,6:20000,7:50000};
function delay(region) {return region===1?5*86400:[2,3,4].includes(region)?3*86400:0;}
function load() {
  const cached=require('./db-state').get(FILE);
  if(cached!==undefined)return cached;
  try{return JSON.parse(fs.readFileSync(FILE,'utf8'));}catch(e){if(e.code==='ENOENT')return {};throw e;}
}
function save(data) {fs.writeFileSync(FILE+'.tmp',JSON.stringify(data,null,2));fs.renameSync(FILE+'.tmp',FILE);require('./db-state').set(FILE,data);}
function allianceMembers(world,serverId,unionId,capturedAt) {
  return (world.listCharacters(serverId)||[]).filter(c=>Number(c.unionId)===Number(unionId)
    && (!Number(c.unionJoinTime)||Number(c.unionJoinTime)<=Number(capturedAt)))
    .map(c=>Number(c.userid)).filter(uid=>uid>0);
}

// 从已保存的占领记录补算，首次记录和邮件来源键共同防止重复发放。
function reconcile(serverId, world, openTime) {
  const siege=require('./npc-siege'), mail=require('./mail'), data=load(), delivered=[];
  let changed=false;
  const captures=siege.touched(serverId).filter(s=>s.capturedAt&&s.unionId)
    .sort((a,b)=>a.capturedAt-b.capturedAt || a.wid-b.wid);
  // 全服首开（不分州）：同一等级城池在全服第一次被占领时，占领同盟全员发虎符。
  const srvSeen=new Set();
  for(const s of captures) {
    const city=world.npcCityAt(s.wid,serverId);
    if(!city || !siege.allianceOwned(city) || Number(city.param)>=70000 || Number(city.wid)!==Number(s.wid))continue;
    const lv=require('./city-defenders').defender(city).level;
    if(!SRV_REWARDS[lv] || srvSeen.has(lv))continue;
    srvSeen.add(lv);
    const sk=[serverId,'srv',lv].join(':');
    if(data[sk])continue;
    data[sk]={wid:s.wid,city:city.name,level:lv,region:0,scope:'srv',unionId:s.unionId,time:s.capturedAt,
      amount:SRV_REWARDS[lv],uids:[...new Set(allianceMembers(world,serverId,s.unionId,s.capturedAt))],allianceRosterVersion:1};
    changed=true;
  }
  for(const s of captures) {
    const city=world.npcCityAt(s.wid,serverId);
    if(!city || !siege.allianceOwned(city) || Number(city.param)>=70000 || Number(city.wid)!==Number(s.wid))continue;
    const level=require('./city-defenders').defender(city).level;
    const region=world.regionAt(Math.floor(s.wid/10000),s.wid%10000).id;
    if(!region || !REWARDS[level])continue;
    const key=[serverId,region,level].join(':');
    if(data[key])continue;
    const eligible=Number(openTime)>0 && s.capturedAt>=Number(openTime)+delay(region);
    const uids=[...new Set(allianceMembers(world,serverId,s.unionId,s.capturedAt))];
    data[key]={wid:s.wid,city:city.name,level,region,unionId:s.unionId,time:s.capturedAt,
      amount:eligible?REWARDS[level]:0,uids,allianceRosterVersion:1};
    changed=true;
  }
  // 旧版只记录参战者，补入占领时已加入该同盟的成员，保留已发邮件记录。
  for(const [key,r] of Object.entries(data)) {
    if(Number(key.split(':')[0])!==Number(serverId)||r.allianceRosterVersion===1)continue;
    r.uids=[...new Set([...(r.uids||[]),...allianceMembers(world,serverId,r.unionId,r.time)])];
    r.allianceRosterVersion=1;
    changed=true;
  }
  if(changed)save(data);
  for(const [key,r] of Object.entries(data)) {
    if(Number(key.split(':')[0])!==Number(serverId)||!r.amount)continue;
    for(const uid of r.uids) {
      if(r.sent?.[uid])continue;
      if(!world.getCharacter(uid,serverId))continue;
      const sourceKey='city-first:'+key+':'+uid;
      if(!mail.list(uid,serverId).some(m=>m.sourceKey===sourceKey)) {
        const title=r.scope==='srv'?'城池全服首占奖励':'城池首占奖励';
        const body=(r.scope==='srv'?'全服首个占领'+r.city+'（'+r.level+'级城）的同盟':'同盟首次占领'+r.city)+'，这是您的'+r.amount+'虎符奖励。';
        const m=mail.send(uid,serverId,{sourceKey,title,from:'系统',body,reward:[[98,r.amount]]});
        delivered.push({uid,serverId,mail:m});
      }
      r.sent ||= {};
      r.sent[uid]=true;
      save(data);
    }
  }
  return delivered;
}
module.exports={reconcile,REWARDS,delay};
