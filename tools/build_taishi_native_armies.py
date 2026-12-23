#!/usr/bin/env python3
"""Extract the twenty thematic native army pools from bundled client tables.

The pool-to-ai mapping follows the ordered 301x..320x groups and their named
leaders. Exact server-side selection of the five waves is not in the client.
"""
import json
import sys
from pathlib import Path

import client_marshal as m

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(sys.argv[1])


def rows(number, size):
    reader = m.Reader((SOURCE / ('script_%05d.bin' % number)).read_bytes())
    try:
        code = reader.obj()
    except Exception:
        code = next(x for x in reader.refs if isinstance(x, m.Code) and x.name == '<module>')
    row, extended, result = None, 0, []
    for offset in range(0, len(code.code), 2):
        op, arg = code.code[offset:offset + 2]
        arg += extended
        extended = arg << 8 if op == 204 else 0
        if op == 164:
            row = []
        elif op == 219 and row is not None:
            row.append(code.consts[arg])
        elif op == 207 and row is not None:
            if len(row) == size:
                result.append(row)
            row = None
    return result


heroes = {row[0]: row for row in rows(6725, 9)}
pools, armies = {}, {}
for row in rows(5584, 7):
    pool = row[6]
    if not 3010 <= pool <= 3209:
        continue
    ai = pool // 10 - 300
    if not 1 <= ai <= 20:
        continue
    roster = [heroes[h] for h in row[1:4] if h in heroes]
    if len(roster) != 3:
        raise ValueError('Incomplete native army %s' % row[0])
    armies[str(row[0])] = [
        dict(heroId=h[1], level=h[2], hp=h[3], heroType=h[5], pos=pos,
             skills=[dict(id=int(s.split(',')[0]), level=int(s.split(',')[1]))
                     for s in h[4].split(';') if s])
        for pos, h in zip(('base', 'middle', 'front'), roster)
    ]
    pools.setdefault(str(ai), []).append(row[0])
if set(pools) != set(map(str, range(1, 21))) or any(len(p) != 8 for p in pools.values()):
    raise ValueError('Unexpected native Taishi pool layout')
out = dict(source='client tb_cfg_army / tb_cfg_hero_u, thematic pools 301x–320x',
           pools=pools, armies=armies)
(ROOT / 'data/taishi_native_armies.json').write_text(
    json.dumps(out, ensure_ascii=False, separators=(',', ':')) + '\n')
print('Native pools:', len(pools), 'armies:', len(armies))
