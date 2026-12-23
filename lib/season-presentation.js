'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const SIGNAL_ID=2147000001;
const ranks={'征服':1,'割据':2,'乱世':3};
function createPresentation(directory=path.join(__dirname,'..','data')) {
  const ledger=path.join(directory,'season_settlements.json');
  const seenFile=path.join(directory,'season_animation_seen.log');
  let signature='',entries={},indexes=new Map(),seen;
  const replayFile=path.join(directory,'season_animation_replays.json');
  let replays;
  function loadReplays() {
    if (replays) return replays;
    let raw={};
    try { raw=JSON.parse(fs.readFileSync(replayFile,'utf8')); }
    catch(e) { if(e.code!=='ENOENT') throw e; }
    replays=new Map(Object.entries(raw));
    return replays;
  }
  function saveReplays() {
    fs.mkdirSync(directory,{recursive:true});
    const tmp=replayFile+'.tmp';
    fs.writeFileSync(tmp,JSON.stringify(Object.fromEntries(loadReplays())),{mode:0o600});
    fs.renameSync(tmp,replayFile);
  }
  function load() {
    let st;
    try {st=fs.statSync(ledger);} catch(e) {if(e.code==='ENOENT')return {};throw e;}
    const sig=st.mtimeMs+':'+st.size;
    if(sig!==signature) {
      entries=JSON.parse(fs.readFileSync(ledger,'utf8'));signature=sig;indexes=new Map();
    }
    return entries;
  }
  function loadSeen() {
    if(seen)return seen;
    let raw='';
    try {raw=fs.readFileSync(seenFile,'utf8');} catch(e){if(e.code!=='ENOENT')throw e;}
    seen=new Set(raw.split('\n').filter(s=>/^[a-f0-9]{32}$/.test(s)));
    return seen;
  }
  function rowFor(server,uid,entry,player) {
    if(!server || !entry || entry.status!=='completed' ||
      !player?.eligible || !ranks[player.rank])return null;
    const key=server.id+':'+(server.season||'s1')+':'+server.openTime;
    const replayKey=key+':'+entry.token+':'+Number(uid);
    const token=loadReplays().get(replayKey) ||
      crypto.createHash('sha256').update(key+':'+entry.token+':'+uid).digest('hex').slice(0,32);
    if(loadSeen().has(token))return null;
    return [SIGNAL_ID,ranks[player.rank],String(server.id)+':'+Number(uid)+':'+token];
  }
  function replay(server,uid,entry,player) {
    if(!server || !entry || entry.status!=='completed' ||
      !player?.eligible || !ranks[player.rank] || Number(player.uid)!==Number(uid))return null;
    const key=server.id+':'+(server.season||'s1')+':'+server.openTime;
    loadReplays().set(key+':'+entry.token+':'+Number(uid),crypto.randomBytes(16).toString('hex'));
    saveReplays();
    return rowFor(server,uid,entry,player);
  }
  function get(server,uid,char) {
    if(!server || !Number.isSafeInteger(Number(uid)) || Number(uid)<=0)return null;
    if(require('./season-rules').rulesFor(server).carryoverTarget && char) {
      const reward=require('./season-entitlements').store().find(char);
      if(reward)return rowFor(server,Number(uid),reward.entry,reward.player);
    }
    const data=load(), key=server.id+':'+(server.season||'s1')+':'+server.openTime, entry=data[key];
    if(!entry || entry.status!=='completed')return null;
    let byUid=indexes.get(key);
    if(!byUid) {byUid=new Map(entry.snapshot.recipients.map(p=>[Number(p.uid),p]));indexes.set(key,byUid);}
    return rowFor(server,Number(uid),entry,byUid.get(Number(uid)));
  }
  function acknowledge(server,uid,token,char) {
    if(typeof token!=='string'|| !/^[a-f0-9]{32}$/.test(token))return false;
    const row=get(server,uid,char);
    if(!row || row[2].split(':')[2]!==token)return false;
    fs.mkdirSync(directory,{recursive:true});
    fs.appendFileSync(seenFile,'\n'+token+'\n',{mode:0o600});
    loadSeen().add(token);
    const replayKey=server.id+':'+(server.season||'s1')+':'+server.openTime;
    const data=load();
    const entry=data[replayKey] || (require('./season-rules').rulesFor(server).carryoverTarget && char &&
      require('./season-entitlements').store().find(char)?.entry);
    if(entry && loadReplays().delete(replayKey+':'+entry.token+':'+Number(uid))) saveReplays();
    return true;
  }
  return {rowFor,get,acknowledge,replay};
}
let singleton;
module.exports={SIGNAL_ID,createPresentation,store:()=>singleton||(singleton=createPresentation())};
