#!/usr/bin/env python3
"""Extract S2 native tables from an unpacked client script directory.
Accepts both STZB-wrapped files and plain marshal files. No network access.
Usage: python3 tools/build_s2_defenders.py /path/to/npk_out/script
"""
import hashlib
import json
import struct
import sys
from collections import defaultdict
from pathlib import Path
import client_marshal as marshal

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(sys.argv[1])
KEY = bytes.fromhex('8e509fe8596791fb')
FILES = {'count': '05569', 'army': '05583', 'hero': '06629',
         'cityS1': '07559', 'cityS2': '07555'}
hashes = {}

def rows(label):
    number = FILES[label]
    data = (SOURCE / ('script_' + number + '.bin')).read_bytes()
    if data.startswith(b'STZB'):
        length = struct.unpack_from('<I', data, 12)[0]
        data = bytes(b ^ KEY[i % 8] for i, b in enumerate(data[16:16+length]))
    hashes[number] = hashlib.sha256(data).hexdigest()
    reader = marshal.Reader(data)
    try:
        code = reader.obj()
    except Exception:
        code = None
    if not isinstance(code, marshal.Code):
        code = next(c for c in reader.refs if isinstance(c, marshal.Code) and c.name == '<module>')
    result, args, ext = [], None, 0
    for i in range(0, len(code.code), 2):
        op, arg = code.code[i:i+2]
        arg += ext
        ext = (arg << 8) if op == 204 else 0
        if op == 164:
            args = []
        elif op == 219 and args is not None:
            args.append(code.consts[arg])
        elif op == 207 and args is not None:
            if args:
                result.append(args)
            args = None
    return result

counts = {str(r[0]): r for r in rows('count') if len(r) == 3}
armies = {r[0]: r for r in rows('army') if len(r) == 7}
heroes = {r[0]: r for r in rows('hero') if len(r) == 9}
city1 = {r[0]: r for r in rows('cityS1') if len(r) == 13}
city2 = {r[0]: r for r in rows('cityS2') if len(r) == 13}
by_key, by_name = defaultdict(list), defaultdict(list)
for r in city1.values():
    by_key[(r[1], r[2], r[5])].append(r)
for r in city2.values():
    by_name[(r[1], r[5])].append(r)

template = json.loads((ROOT/'data/map/template/city.json').read_text())
overrides = {}
for wid, city in template.items():
    if city['city_type'] != 8 or not city['name'] or city['param'] >= 70000:
        continue
    candidates = by_key[(8, city['param'], city['name'])]
    targets = {(city2[r[0]][2], city2[r[0]][9]) for r in candidates if r[0] in city2}
    if len(targets) != 1:
        targets = {(r[2], r[9]) for r in by_name[(8, city['name'])]}
    if len(targets) != 1:
        raise ValueError('Ambiguous S2 city: ' + city['name'])
    param, durability = next(iter(targets))
    overrides[wid] = {'originalParam': city['param'], 'param': param, 'durabilityMax': durability}

params = {str(c['param']) for c in template.values()}
params.update(str(c['param']) for c in overrides.values())
params.update(str(n) for n in range(81, 91))
params.update(str(n) for n in range(1, 10))
pools = defaultdict(list)
for aid, army in sorted(armies.items()):
    p = str(aid // 100)
    if p not in params:
        continue
    hs = []
    for pos, key in zip(('base', 'middle', 'front'), army[1:4]):
        if not key:
            continue
        h = heroes[key]
        skills = [dict(id=int(s.split(',')[0]), level=int(s.split(',')[1]))
                  for s in h[4].split(';') if s]
        hs.append(dict(heroId=h[1], level=h[2], hp=h[3], heroType=h[5], pos=pos, skills=skills))
    if not hs:
        raise ValueError('Empty army: ' + str(aid))
    pools[p].append(dict(armyId=aid, heroes=hs))

profiles = {}
for p in sorted(params, key=int):
    if p not in counts or not pools[p]:
        continue  # Some world-city records describe resource tiles, not combat profiles.
    profiles[p] = dict(count=counts[p][1], recoverSeconds=counts[p][2], lineups=pools[p])

land = {}
for level in range(1, 10):
    p = str(level)
    profile = profiles[p]
    totals = {sum(h['hp'] for h in team['heroes']) for team in profile['lineups']}
    if len(totals) != 1:
        raise ValueError('Variable land strength at level ' + p)
    land[p] = dict(count=profile['count'], soldiers=totals.pop(), lineups=profile['lineups'])

guards = {str(n): profiles[str(80+n)]['lineups'][0] for n in range(1, 11)}
for n in range(1, 10):
    profiles.pop(str(n), None)
for n in range(81, 91):
    profiles.pop(str(n), None)
out = dict(source=dict(seasonIndex=2, sha256=hashes,
                       tables=['tb_cfg_army_count_2','tb_cfg_army_2','tb_cfg_hero_u_2','tb_cfg_world_city','tb_cfg_world_city_2']),
           cityOverrides=overrides, params=profiles, guards=guards, land=land)
dest = ROOT/'data/seasons/s2/defenders.json'
dest.parent.mkdir(parents=True, exist_ok=True)
dest.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':'))+'\n')
print('S2 native profiles:', len(profiles), 'cities:', len(overrides), 'land levels:', len(land))
