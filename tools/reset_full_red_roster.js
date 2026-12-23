'use strict';
// Usage: node tools/reset_full_red_roster.js USERID SERVERID [--apply]
// Applying requires the game service to be stopped so its in-memory save
// cannot overwrite the edited file.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const world = require('../lib/world');
const custom = require('../lib/custom-heroes');
const energy = require('../lib/hero-energy');
const cfg = require('../data/hero_cfg.json');
const stars = require('../data/hero_star.json');
const root = path.resolve(__dirname, '..');
const file = path.join(root, 'data/characters.json');
const uid = Number(process.argv[2]), sid = Number(process.argv[3]);
const apply = process.argv.includes('--apply');
if (!Number.isSafeInteger(uid) || uid < 1 || !Number.isSafeInteger(sid) || sid < 1)
  throw new Error('Explicit userid and serverid required');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const char = data[uid + ':' + sid];
if (!char || Number(char.userid) !== uid || Number(char.serverId) !== sid)
  throw new Error('Character not found');
if ((char.marches || []).length || (char.armies || []).some(a => Number(a.state) !== 0))
  throw new Error('Character has active armies or marches; no changes made');
const ids = [...new Set(Object.keys(cfg))]
  .filter(id => !custom.isCustom(id) && world.isRealHero(id) &&
    Number(stars[id] || Number(cfg[id]?.f4) + 1) === 5)
  .map(Number).sort((a,b) => a-b);
if (ids.includes(Number(custom.heroId)) || ids.length < 100)
  throw new Error('Unexpected five-star catalog');
const oldCount = (char.heroes || []).length;
console.log(JSON.stringify({ userid: uid, serverId: sid, name: char.name, remove: oldCount, grant: ids.length, advance: 5, level: 1, apply }));
if (!apply) process.exit(0);
try {
  execFileSync('systemctl', ['is-active', '--quiet', 'stzb-mock']);
  throw new Error('stzb-mock is running');
} catch (e) {
  if (e.status !== 3) throw e;
}
const pendingFile = path.join(root, 'data/pending_battles.json');
if (fs.existsSync(pendingFile)) {
  const pending = JSON.parse(fs.readFileSync(pendingFile, 'utf8'));
  if (JSON.stringify(pending).includes(String(uid))) throw new Error('Pending battle references character');
}
// Preserve independently learned tactics before removing their card bindings.
for (const e of world.skillLibrary(char).values()) {
  if (!e.learnedNum || e.progress < 100) continue;
  char.researchedSkills ||= {};
  const old = char.researchedSkills[String(e.skillId)] || {};
  char.researchedSkills[String(e.skillId)] = { ...old, num: Math.max(1, Number(old.num) || 1), progress: 100 };
}
const used = new Set();
for (const c of Object.values(data)) for (const h of c.heroes || []) used.add(Number(h.id));
const stateFile = path.join(root, 'data/tcp_session_state.json');
if (fs.existsSync(stateFile)) {
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  for (const id of state.seen?.[uid + ':' + sid]?.Tb_hero || []) used.add(Number(id));
}
const now = Math.floor(Date.now()/1000);
char.heroes = ids.map(heroId => {
  let id;
  do { id = crypto.randomInt(100000, 1000000); } while (used.has(id));
  used.add(id);
  const h = { id, heroId, level: 1, energy: energy.MAX, energyTime: now, exp: 0,
    advanceNum: 5, armyId: 0, state: 0, hp: 100, skills: world.heroInitialSkills(heroId),
    awakeState: 0, getTime: now };
  h.hpMax = world.heroHpMax(h, char);
  return h;
});
for (const a of char.armies || []) {
  a.front = 0; a.middle = 0; a.base = 0;
  if ('counsellor' in a) a.counsellor = 0;
}
if (Array.isArray(char.trainingFormation)) char.trainingFormation = [];
if (new Set(char.heroes.map(h => h.heroId)).size !== ids.length ||
    !char.heroes.every(h => h.advanceNum === 5)) throw new Error('Roster validation failed');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backup = file + '.bak-full-red-' + stamp;
fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
const stat = fs.statSync(file), tmp = file + '.full-red.tmp';
fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: stat.mode & 0o777, flag: 'wx' });
try { fs.chownSync(tmp, stat.uid, stat.gid); } catch (e) { if (e.code !== 'EPERM') throw e; }
fs.renameSync(tmp, file);
console.log(JSON.stringify({ backup, removed: oldCount, granted: char.heroes.length }));
