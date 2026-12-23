#!/usr/bin/env python3
from pathlib import Path
import sys
root=Path(sys.argv[1] if len(sys.argv)>1 else '.')
def edit(name, pairs):
 p=root/name;s=p.read_text()
 for old,new in pairs:
  if new in s:continue
  if s.count(old)!=1:raise SystemExit(f'{name}: anchor count {s.count(old)}: {old[:90]}')
  s=s.replace(old,new,1)
 p.write_text(s)
edit('lib/tcp.js',[
 ('    h.gearSkills=gear.skills(c,h);','    h.gearSkills=gear.skills(c,h); h.gearInfo=gear.reportInfo(c,h);'),
 ('    if(h)h.gearSkills=gear.skills(c,h);','    if(h){h.gearSkills=gear.skills(c,h); h.gearInfo=gear.reportInfo(c,h);}')
])
edit('lib/battle.js',[
 ('    id: hero.id,\n    heroId: hero.heroId,','    id: hero.id,\n    heroId: hero.heroId,\n    gearInfo: Array.isArray(hero.gearInfo) ? hero.gearInfo.slice() : [0,0,0],')
])
edit('lib/world.js',[
 ('      ...reportHeroProgress(h),\n      skills: JSON.parse(JSON.stringify(h.skills || heroInitialSkills(h.heroId))),',
  '      ...reportHeroProgress(h),\n      gearInfo: Array.isArray(h.gearInfo) ? h.gearInfo.slice() : [0,0,0],\n      skills: JSON.parse(JSON.stringify(h.skills || heroInitialSkills(h.heroId))),'),
 ('    type:heroTypeOfId(h.heroId),...reportHeroProgress(h),skills:reportHeroSkills(h)}));',
  '    type:heroTypeOfId(h.heroId),...reportHeroProgress(h),gearInfo:h.gearInfo||[0,0,0],skills:reportHeroSkills(h)}));'),
 ("  const GEAR = '0,0,0;0,0,0;0,0,0;0,0,0;';",
  "  const GEAR = '0,0,0;0,0,0;0,0,0;0,0,0;';\n  function gearString(rows) {return Array.from({length:4},(_,i)=>{const g=rows[i]?.gearInfo;return (Array.isArray(g)&&g.length===3?g:[0,0,0]).map(x=>Number(x)||0).join(',')+';';}).join('');}"),
 ('    attacker_gear_info: GEAR,\n    defender_gear_info: GEAR,',
  "    attacker_gear_info: gearString([null,...myRows]),\n    defender_gear_info: gearString([null,...eRows]).split(';').slice(0,4).reverse().join(';')+';',")
])
