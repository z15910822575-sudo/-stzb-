#!/usr/bin/env python3
"""Extract the client achievement and unlock tables from the original script archive."""
import json
from pathlib import Path
import struct
import zstandard
from marshal37 import Reader
from npk_extract import xor

ROOT = Path(__file__).resolve().parent.parent

def extract(archive):
    data = archive.read_bytes()
    offset = struct.unpack_from('<I', data, 20)[0]
    dc = zstandard.ZstdDecompressor()
    result = {}
    for index, key, argc in [(213, 'achievements', 10), (652, 'unlock', 6)]:
        entry = struct.unpack_from('<7I', data, offset + 28 * index)
        frame = dc.decompress(data[entry[1]:entry[1]+entry[2]])
        assert frame[:4] == b'STZB'
        size = struct.unpack_from('<I', frame, 12)[0]
        code = Reader(xor(frame[16:16+size])).obj()
        assert ('tb_cfg_hero_achieve' + ('_unlock' if key == 'unlock' else '') + '.py') in code.cellvars
        rows, args, ext = {}, [], 0
        for pos in range(0, len(code.code), 2):
            op, arg = code.code[pos:pos+2]
            if op == 204:
                ext = (ext << 8) | arg
                continue
            arg |= ext << 8
            ext = 0
            if op == 164:
                args = []
            elif op == 219:
                args.append(code.consts[arg])
            elif op == 207 and arg == argc and len(args) == argc:
                rows[args[0]] = args
        result[key] = rows
    return result

if __name__ == '__main__':
    result = extract(ROOT / '小小英雄/assets/script.npk')
    (ROOT / 'data/hero_achieve_cfg.json').write_text(
        json.dumps(result, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print('Extracted', len(result['achievements']), 'achievements and', len(result['unlock']), 'unlock rows')
