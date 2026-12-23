#!/usr/bin/env python3
"""Repair audited portrait tails. Dry run by default. Use --apply to write."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import time
import zlib

ROOT = Path(__file__).resolve().parents[1]
KEY = bytes.fromhex('8e509fe8596791fb')
TABLES = tuple(bytes(i ^ k for i in range(256)) for k in range(256))
MANIFESTS = (
    'data/portrait_updates/index.json',
    'data/portrait_updates/formation-index.json',
    'data/portrait_updates/display-index.json',
    'data/portrait_native_refresh/index.json',
    'data/portrait_official_refresh/index.json',
    'data/portrait_report_png/index.json',
    'data/cosmetic-resource-index.json',
    'data/portrait_detail_refresh/index.json',
)
LAYERS = {'detail': 'portrait_detail_refresh', 'report': 'portrait_report_png',
          'official': 'portrait_official_refresh', 'native': 'portrait_native_refresh',
          'display': 'portrait_updates', 'updates': 'portrait_updates'}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode_native(data):
    n = len(data) // 8 * 8
    out = bytearray(data)
    for i, key in enumerate(KEY):
        out[i:n:8] = data[i:n:8].translate(TABLES[key])
    out[n:] = data[n:].translate(TABLES[0xe1])
    return bytes(out)


def decode_legacy(data):
    out = bytearray(data)
    for i, key in enumerate(KEY):
        out[i::8] = data[i::8].translate(TABLES[key])
    return bytes(out)


def validate(data):
    if data.startswith(b'\xff\xd8\xff'):
        if not data.endswith(b'\xff\xd9'):
            raise ValueError('JPEG end marker')
        return
    if not data.startswith(b'\x89PNG\r\n\x1a\n'):
        raise ValueError('Image signature')
    pos, chunks = 8, []
    while pos + 12 <= len(data):
        size = int.from_bytes(data[pos:pos+4], 'big')
        tag = data[pos+4:pos+8]
        end = pos + 12 + size
        if end > len(data):
            raise ValueError('PNG chunk size')
        payload = data[pos+8:pos+8+size]
        crc = int.from_bytes(data[pos+8+size:end], 'big')
        if zlib.crc32(tag + payload) & 0xffffffff != crc:
            raise ValueError('PNG CRC')
        chunks.append((tag, payload))
        pos = end
        if tag == b'IEND':
            if pos != len(data) or chunks[0][0] != b'IHDR':
                raise ValueError('PNG end')
            zlib.decompress(b''.join(p for t, p in chunks if t == b'IDAT'))
            return
    raise ValueError('PNG missing IEND')


def index():
    return json.loads(subprocess.check_output(
        ['node', '-e', "process.stdout.write(JSON.stringify(require('./lib/portrait-assets').getIndex()))"],
        cwd=ROOT))


def replace(path, data):
    tmp = path.with_name(path.name + '.cipher-repair-tmp')
    tmp.write_bytes(data)
    os.replace(tmp, path)


def main():
    global ROOT
    parser = argparse.ArgumentParser()
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--plan', type=Path)
    args = parser.parse_args()
    ROOT = args.root.resolve()
    plan = json.loads((args.plan or ROOT / 'data/portrait_cipher_repair_plan.json').read_text())
    manifests = {name: json.loads((ROOT / name).read_text()) for name in MANIFESTS}
    effective = index()
    changes, manifest_changes = [], set()
    for name, entry in plan.items():
        if not re.fullmatch(r'card/card_(?:big|images|summon|picture|long_icon|report|icon)/[a-z_0-9]+\.(?:jpg|png)', name):
            raise ValueError('Unsafe name: ' + name)
        info = effective.get(name, {})
        if info.get('file') != name or info.get('version') != entry['version']:
            raise ValueError('Index changed: ' + name)
        layer = info.get('layer', 'updates')
        folder = 'display' if layer == 'display' else 'files'
        relative = Path('data') / LAYERS[layer] / folder / name
        raw = (ROOT / relative).read_bytes()
        if len(raw) != info['size'] or digest(raw) != entry['sourceSha256']:
            raise ValueError('Source changed: ' + name)
        # The priority entries in getIndex add 4,000,000 to the source version.
        candidates = [m for m, data in manifests.items() if name in data and
                      dict(data[name], version=info['version']) == info and
                      info['version'] - data[name]['version'] in (0, 4000000)]
        if not candidates:
            raise ValueError('Manifest not found: ' + name)
        manifest = candidates[-1]
        plain = decode_legacy(raw)
        validate(plain)
        fixed = encode_native(plain)
        if fixed == raw or len(fixed) != len(raw):
            raise ValueError('No tail change: ' + name)
        # Verify the native decoder recovers exactly the original image.
        if encode_native(fixed) != plain:
            raise ValueError('Round trip: ' + name)
        source_info = manifests[manifest][name]
        updated = dict(source_info, version=source_info['version'] + 100000000, sha256=digest(fixed))
        manifests[manifest][name] = updated
        manifest_changes.add(manifest)
        changes.append((relative, fixed))
    print('Validated', len(changes), 'images and', len(manifest_changes), 'manifests', flush=True)
    if not args.apply:
        return
    backup = ROOT / '.sync-backups' / ('portrait-cipher-' + time.strftime('%Y%m%dT%H%M%SZ', time.gmtime()) + '-' + str(time.time_ns()))
    paths = [p for p, _ in changes] + [Path(m) for m in manifest_changes]
    for relative in paths:
        dest = backup / relative
        dest.parent.mkdir(parents=True, exist_ok=True)
        os.link(ROOT / relative, dest)
    try:
        for relative, data in changes:
            replace(ROOT / relative, data)
        for name in manifest_changes:
            replace(ROOT / name, json.dumps(manifests[name], ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode())
        final = index()
        for name, entry in plan.items():
            if final[name]['version'] != entry['version'] + 100000000:
                raise ValueError('Version not effective: ' + name)
    except BaseException:
        for relative in paths:
            replace(ROOT / relative, (backup / relative).read_bytes())
        raise
    print('BACKUP', backup, flush=True)


if __name__ == '__main__':
    main()
