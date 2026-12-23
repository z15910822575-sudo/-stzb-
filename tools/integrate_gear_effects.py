#!/usr/bin/env python3
"""Apply rolled equipment feature values to the current combat engine."""
from pathlib import Path
import sys
root=Path(sys.argv[1] if len(sys.argv)>1 else '.')
def edit(name,old,new):
    p=root/name
    s=p.read_text()
    if new in s:return
    if s.count(old)!=1:raise SystemExit(f'{name}: unexpected anchor count {s.count(old)}')
    p.write_text(s.replace(old,new,1))
edit('lib/battle.js',
"""  for (const id of (hero.gearSkills || [])) {
    const sk=skillById(id,1); if(sk.id) abilities.push({...sk,type:'passive',level:1,slot:10+abilities.length});
  }""",
"""  const gear=require('./gear');
  const feature=gear.features.get(Number(hero.gearInfo?.[2]));
  for (const id of (hero.gearSkills || [])) {
    const sk=skillById(id,1);
    const roll=feature && Number(feature[8])===Number(id) ? gear.featureRoll(feature[0]) : null;
    if(sk.id) abilities.push({...sk,type:'passive',level:1,slot:10+abilities.length,...(roll?{gearRoll:roll}:{})});
  }""")
edit('lib/combat-runtime.js',
""" function effect(src,sk,d,depth=0,cache={},fireNow=false,periodicNow=false){
  if(!baseAlive(0)||!baseAlive(1))return;""",
""" function effect(src,sk,d,depth=0,cache={},fireNow=false,periodicNow=false){
  if(!baseAlive(0)||!baseAlive(1))return;
  // Rolled gear attributes use percentage or flat values from the feature tier.
  const roll=sk.gearRoll, gearAttr=[101,102,103,104].includes(Number(d.effect_id));
  if(roll && gearAttr) d={...d,constant_param:Math.round(roll.value*(roll.percent?1000000:100)),intel_param:0};""")
edit('lib/combat-runtime.js',
"""  const encoded=Math.abs(Number(d.constant_param))>=1000000||Math.abs(Number(d.intel_param))>=1000000;""",
"""  const encoded=(!!sk.gearRoll?.percent && [101,102,103,104].includes(eid))||Math.abs(Number(d.constant_param))>=1000000||Math.abs(Number(d.intel_param))>=1000000;""")
