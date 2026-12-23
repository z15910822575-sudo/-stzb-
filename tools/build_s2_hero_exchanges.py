#!/usr/bin/env python3
"""Extract the classic exchange entries from the 8.3.8 client script.npk."""
import hashlib, json, struct, sys
from pathlib import Path
import zstandard
from marshal37 import Reader
from npk_extract import xor

root = Path(__file__).resolve().parents[1]
source = Path(sys.argv[1])
with source.open('rb') as f:
    header = f.read(32)
    count, offset = struct.unpack_from('<I', header, 4)[0], struct.unpack_from('<I', header, 20)[0]
    f.seek(offset)
    table = f.read(count * 28)
    entries = sorted((struct.unpack_from('<7I', table, i*28) for i in range(count)), key=lambda r:r[1])
    entry = entries[6248]
    f.seek(entry[1])
    frame = zstandard.ZstdDecompressor().decompress(f.read(entry[2]))
    assert frame[:4] == b'STZB'
    size = struct.unpack_from('<I', frame, 12)[0]
    raw = xor(frame[16:16+size])
code = Reader(raw).obj()
mains, main, condition, ext = [], None, None, 0
for i in range(0, len(code.code), 2):
    op, arg = code.code[i:i+2]
    arg += ext
    ext = (arg << 8) if op == 204 else 0
    if op == 164 and arg == 1:
        main, condition = [], None
    elif op == 164 and arg == 2 and main is not None:
        condition = []
    elif op == 219 and main is not None:
        (condition if condition is not None else main).append(code.consts[arg])
    elif op == 207 and condition is not None:
        main.append({'condition':condition})
        condition = None
    elif op == 207 and arg == 8 and main is not None:
        mains.append(main)
        main = None
heroes = json.loads((root/'data/hero_cfg.json').read_text())
skills = json.loads((root/'data/skill_table.json').read_text())
research = json.loads((root/'data/skill_research.json').read_text())
rows = []
for row in mains:
    if row[-2] != 1:  # Collection cards, excluding book cards.
        continue
    exchange_id, hero_id = row[0], row[-3]
    name = heroes[str(hero_id)]['name']
    candidates = [int(k) for k,v in skills.items() if 200000 <= int(k) < 210000
                  and v.get('name') == name and k in research]
    assert len(candidates) == 1, (name, candidates)
    conditions = []
    for item in row:
        if not isinstance(item, dict): continue
        n, hero, quality, country, troop, flag = item['condition']
        assert not troop and not flag
        conditions.append(dict(count=n, heroId=hero, quality=list(quality), country=list(country)))
    rows.append(dict(id=exchange_id, heroId=hero_id, skillId=candidates[0], conditions=conditions))
assert len(rows) == 10 and rows[0]['heroId'] == 110500 and rows[-1]['heroId'] == 110509
out = dict(source='8.3.8 script.npk / tb_cfg_hero_exchange_2',
           sourceSha256=hashlib.sha256(raw).hexdigest(), exchanges=rows)
(root/'data/seasons/s2/hero-exchanges.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
print('Extracted',len(rows),'collection exchanges')
