'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const hash = x => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const positive = x => Number.isSafeInteger(Number(x)) && Number(x) > 0;
const copy = x => JSON.parse(JSON.stringify(x));
const active = e => ['pending','claiming','claimed'].includes(e.status);

// 单进程管理。先持久化领取意图，再写角色，最后确认；中断记录由管理员核对恢复。
function createStore(directory = path.join(__dirname, '..', 'data')) {
  const file = path.join(directory, 'season_rollovers.json');
  let entries, sourceIndex, targetIndex;
  const keyOf = (sid,uid) => Number(sid)+':'+Number(uid);
  function index(data) {
    sourceIndex=new Set(); targetIndex=new Map();
    for (const e of Object.values(data)) if (active(e)) {
      sourceIndex.add(keyOf(e.sourceId,e.uid));
      targetIndex.set(keyOf(e.targetId,e.uid),e);
    }
  }
  function read() {
    if (entries) return entries;
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('转季记录格式错误');
      entries = data;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      entries = {};
    }
    index(entries);
    return entries;
  }
  function write(next) {
    fs.mkdirSync(directory, {recursive:true});
    const tmp = file + '.tmp';
    const fd = fs.openSync(tmp, 'w', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(next)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
    const dir = fs.openSync(directory, 'r');
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
    entries = next; index(next);
  }
  function findTarget(sid, uid) {
    read(); return targetIndex.get(keyOf(sid,uid));
  }
  function locked(sid, uid) {
    read(); return sourceIndex.has(keyOf(sid,uid));
  }
  function snapshot(c, world) {
    const ids = new Set();
    const heroes = (c.heroes || []).map(h => {
      if (Number(h.seasonItem || h.seasonOnly || h.seasonHero)) throw new Error('含赛季限定武将');
      if (!positive(h.id) || !positive(h.heroId) || ids.has(Number(h.id)) || !world.isRealHero(h.heroId))
        throw new Error('武将数据异常或含无法转移的武将');
      ids.add(Number(h.id));
      return {id:Number(h.id), ...require('./season-hero-carryover').snapshot(h)};
    });
    const researchedSkills = {};
    for (const [id, r] of world.skillLibrary(c)) if (positive(id) && r)
      researchedSkills[String(id)] = {num:Math.max(1,Number(r.num)||1),progress:Math.max(0,Math.min(100,Number(r.progress)||0))};
    const currency = Object.fromEntries(['hufu','yufu'].map(k => {
      const n = Math.floor(Number(c.res?.[k])||0);
      if (!Number.isSafeInteger(n) || n < 0) throw new Error('货币余额异常');
      return [k,n];
    }));
    return {heroes,researchedSkills,currency,heroIdentities:require('./season-hero-carryover').identities(c)};
  }
  function plan(source, target, world, online = () => false) {
    if (!source || !target || (source.season||'s1') !== 's1' || target.season !== 's2' ||
        Number(source.id) === Number(target.id)) throw new Error('请选择 S1 来源和 S2 目标');
    const targets = new Map(world.listCharacters(target.id).map(c => [Number(c.userid), c]));
    const prep = require('./season-preparation').createService().list().players;
    const reserved = new Set(prep.filter(p=>['enrolled','locked','transferred'].includes(p.state))
      .map(p=>keyOf(p.sourceId,p.uid)));
    const reservedTargets = new Set(prep.filter(p=>p.targetId && ['locked','transferred'].includes(p.state))
      .map(p=>keyOf(p.targetId,p.uid)));
    const rows = world.listCharacters(source.id).filter(c => Number(c.createTime)>0 && positive(c.userid)).map(c => {
      const uid = Number(c.userid), t = targets.get(uid);
      let status = 'ready', data = null;
      if (locked(source.id,uid)) status = 'staged';
      else if (reserved.has(keyOf(source.id,uid)) || reservedTargets.has(keyOf(target.id,uid)) || findTarget(target.id,uid) || (t && (Number(t.createTime)>0 || (t.heroes||[]).length || (t.marches||[]).length))) status = 'conflict';
      else if (online(uid,source.id)) status = 'online';
      else try { data = snapshot(c,world); } catch (_) { status = 'invalid'; }
      return {uid,name:String(c.name||''),status,data};
    }).sort((a,b)=>a.uid-b.uid);
    const token = hash({source:[source.id,source.openTime],target:[target.id,target.openTime],rows});
    return {token,rows};
  }
  function preview(source,target,world,online) {
    const p=plan(source,target,world,online);
    return {sourceId:Number(source.id),targetId:Number(target.id),token:p.token,
      players:p.rows.map(r=>({uid:r.uid,name:r.name,status:r.status,targetExists:r.status==='conflict',
        heroes:r.data?.heroes.length||0,advanced:r.data?.heroes.filter(h=>h.advanceNum>0).length||0,
        awakened:r.data?.heroes.filter(h=>h.awakeState>0).length||0,
        troopUnlocked:r.data?.heroes.filter(h=>h.heroTypeExt.split(',').some(v=>Number(v)>0)).length||0,
        researched:Object.keys(r.data?.researchedSkills||{}).length,currency:r.data?.currency||{hufu:0,yufu:0}})),
      conflicts:p.rows.filter(r=>r.status==='conflict').length,ready:p.rows.filter(r=>r.status==='ready').length };
  }
  function stage(source,target,world,online,token,confirmId) {
    if (Number(confirmId)!==Number(target?.id)) throw new Error('请确认目标区服');
    const p=plan(source,target,world,online);
    if (!token || token!==p.token) throw new Error('预览已变化，请重新核对');
    const next=copy(read()); let count=0;
    for (const r of p.rows) if (r.status==='ready') {
      const key=source.id+':'+r.uid;
      const id=hash([source.id,source.openTime,target.id,target.openTime,r.uid,r.data]);
      next[key]={id,sourceId:Number(source.id),targetId:Number(target.id),uid:r.uid,status:'pending',data:r.data};
      count++;
    }
    if (!count) throw new Error('没有可暂存的离线角色');
    write(next); return {staged:count,skipped:p.rows.length-count};
  }
  function beginClaim(sid,uid,char,world) {
    const e=findTarget(sid,uid);
    if (!e || e.status==='claimed') return null;
    if (e.status!=='pending') throw new Error('转季记录待管理员核对恢复');
    if (Number(char.createTime)>0 || (char.heroes||[]).length || (char.marches||[]).length)
      throw new Error('目标角色已有数据，未覆盖');
    const now=Math.floor(Date.now()/1000);
    const heroes=e.data.heroes.map(h=>{
      const hero={...copy(h),level:1,exp:0,armyId:0,state:0,hp:0,energy:1000000,energyTime:now,
        skills:world.heroInitialSkills(h.heroId),getTime:now};
      require('./season-hero-carryover').restore(hero,h);
      hero.hpMax=world.heroHpMax(hero,char);
      return hero;
    });
    const next=copy(read()); next[e.sourceId+':'+e.uid].status='claiming'; write(next);
    return {id:e.id,heroes,researchedSkills:copy(e.data.researchedSkills),currency:copy(e.data.currency),heroIdentities:copy(e.data.heroIdentities||{})};
  }
  function finishClaim(sid,uid,id) {
    const e=findTarget(sid,uid);
    if (!e || e.id!==id || e.status!=='claiming') throw new Error('转季领取记录不匹配');
    const next=copy(read()); const n=next[e.sourceId+':'+e.uid]; n.status='claimed';
    delete n.data; write(next);
  }
  function manage(source,target,world,action,confirmId) {
    if (!source || !target || (source.season||'s1')!=='s1' || target.season!=='s2' || Number(confirmId)!==Number(target.id))
      throw new Error('请确认 S1 来源和 S2 目标');
    const next=copy(read()), chars=new Map(world.listCharacters(target.id).map(c=>[Number(c.userid),c]));
    let count=0, held=0;
    for (const e of Object.values(next)) if(e.sourceId===Number(source.id)&&e.targetId===Number(target.id)) {
      if(action==='cancel' && e.status==='pending') {e.status='cancelled';delete e.data;count++;}
      if(action==='recover' && e.status==='claiming') {
        const c=chars.get(e.uid);
        if(c?.seasonCarryoverId===e.id && c.createTime){e.status='claimed';delete e.data;count++;}
        else if(!c || (!c.createTime && !(c.heroes||[]).length)){e.status='pending';count++;}
        else held++;
      }
    }
    if(!['cancel','recover'].includes(action)) throw new Error('未知操作');
    write(next); return {updated:count,held};
  }
  return {preview,stage,locked,findTarget,beginClaim,finishClaim,manage};
}
let singleton;
module.exports={createStore,store:()=>singleton||(singleton=createStore())};
