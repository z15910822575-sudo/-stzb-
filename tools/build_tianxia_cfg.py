#!/usr/bin/env python3
"""Build Tianxia metadata from the decoded client tb_cfg_progress.py marshal file."""
import json
import pathlib
import sys
from client_marshal import Reader, Code

reader = Reader(pathlib.Path(sys.argv[1]).read_bytes())
try:
    module = reader.obj()
except (ValueError, IndexError):
    module = next(x for x in reader.refs if isinstance(x, Code) and x.name == '<module>')
versions = {}
for row in module.consts:
    if not (isinstance(row, tuple) and len(row) == 32 and isinstance(row[0], int)):
        continue
    cfg_id = row[0]
    if not 1001 <= cfg_id <= 2014 or cfg_id // 1000 not in (1, 2):
        continue
    version, base_id = divmod(cfg_id, 1000)
    versions.setdefault(str(version), {})[str(base_id)] = {
        'cfgId': cfg_id, 'name': row[1], 'next': row[7],
        'conditions': row[8], 'reward': row[13],
        'switchTime': row[27], 'effectiveStart': row[28], 'effectiveEnd': row[29],
    }
target = pathlib.Path(__file__).resolve().parent.parent / 'data' / 'tianxia_cfg.json'
target.write_text(json.dumps(versions, ensure_ascii=False, indent=2) + '\n')
print(target)
