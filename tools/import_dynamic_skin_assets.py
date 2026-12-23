#!/usr/bin/env python3
"""Inventory or import original dynamic skin resources from a client cache or .mf ZIPs.

Run without --apply to inspect. Source paths must preserve res/card/... or card/....
This tool never generates substitute artwork or downloads from unverified sites.
"""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import time
import zipfile

ROOT = Path(__file__).resolve().parents[1]
KEY = bytes.fromhex('8e509fe8596791fb')
KTX = bytes.fromhex('ab4b5458203131bb')


def crypt(data):
    end = len(data) // 8 * 8
    return bytes(v ^ KEY[i % 8] for i, v in enumerate(data[:end])) + bytes(v ^ 0xe1 for v in data[end:])


def decode(data):
    if data.startswith(KTX) or data[4:8] == b'ftyp':
        return data
    return crypt(data)


def validate(name, data):
    raw = decode(data)
    if name.endswith('.astc'):
        if not raw.startswith(KTX) or len(raw) < 68:
            raise ValueError('Invalid KTX: ' + name)
        header = struct.unpack_from('<13I', raw, 12)
        if not (90 <= header[6] <= 512 and 90 <= header[7] <= 512):
            raise ValueError('Unexpected frame dimensions: ' + name)
    elif len(raw) < 32 or raw[4:8] != b'ftyp' or b'moov' not in raw:
        raise ValueError('Invalid MP4: ' + name)
    return crypt(raw)


def inventory(root):
    script = "const p=require('./lib/portrait-assets').getIndex(); if(!p) process.exit(1); console.log(JSON.stringify(p))"
    index = json.loads(subprocess.check_output(['node', '-e', script], cwd=root))
    shop = json.loads((root / 'data/icon_shop_cfg.json').read_text())['items']
    skins = json.loads((root / 'data/appearance_skins.json').read_text())['skins']
    needed = {}
    for skin in skins:
        if skin['type'] != 'hero_dynamic':
            continue
        item = str(skin['itemId'])
        row = shop[item]
        names = ['card/head_frame/frame_%s.astc' % row['head_frame_id']]
        if row.get('icon_hero_id'):
            names += ['card/card_2d_videos/facade_videos/%s_%s.mp4' % (row['icon_hero_id'], n) for n in (1, 2)]
        else:
            names += ['card/card_videos_new/new_video_%s_1.mp4' % item]
        for name in names:
            if name not in index:
                needed.setdefault(name, []).append(item)
    return needed, index


def source_bytes(source, name, archives):
    if source:
        for rel in (name, 'res/' + name):
            p = source / rel
            if p.is_file():
                return p.read_bytes()
    for archive in archives:
        with zipfile.ZipFile(archive) as z:
            for rel in (name, 'res/' + name):
                if rel in z.namelist():
                    return z.read(rel)
    return None


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + '.import-tmp')
    temp.write_bytes(data)
    os.replace(temp, path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project', type=Path, default=ROOT)
    parser.add_argument('--source', type=Path, help='Original client cache directory')
    parser.add_argument('--archive', type=Path, action='append', default=[], help='Original ZIP/.mf containing res/card paths')
    parser.add_argument('--apply', action='store_true', help='Install verified resources and bump hotfix')
    args = parser.parse_args()
    root = args.project.resolve()
    needed, index = inventory(root)
    found = {}
    for name, items in sorted(needed.items()):
        data = source_bytes(args.source, name, args.archive)
        if data is None:
            print('MISSING', name, ','.join(items))
        else:
            found[name] = validate(name, data)
            print('FOUND', name, len(found[name]), hashlib.sha256(found[name]).hexdigest())
    print('Missing resources:', len(needed), 'verified inputs:', len(found))
    if not args.apply:
        return
    if not found:
        parser.error('No verified original resources to install')
    with (root / '.code-deploy-lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        # Re-read under the lock to preserve concurrent changes.
        current, index = inventory(root)
        if any(name not in current for name in found):
            raise RuntimeError('Resource index changed; run inventory again')
        index_path = root / 'data/cosmetic-resource-index.json'
        routes_path = root / 'lib/routes-game.js'
        routes = routes_path.read_text()
        match = re.search(r"(const HOTFIX_VERSION = '8\.1\.)(\d+)(';)", routes)
        if not match:
            raise RuntimeError('Unrecognized hotfix version')
        new_version = int(match[2]) + 1
        routes = routes[:match.start(2)] + str(new_version) + routes[match.end(2):]
        backup = root / '.sync-backups' / ('dynamic-originals-' + str(time.time_ns()))
        backup.mkdir(parents=True)
        for p in (index_path, routes_path):
            dst = backup / p.relative_to(root)
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(p, dst)
        destinations = {}
        for name, data in found.items():
            dst = root / 'data/portrait_assets' / name
            if dst.exists() and dst.read_bytes() != data:
                raise RuntimeError('Existing resource differs: ' + name)
            destinations[dst] = data
        version_base = max(65020000, max(int(v.get('version', 0)) for v in index.values()) + 1)
        for n, (name, data) in enumerate(sorted(found.items())):
            index[name] = {'file': name, 'layer': 'cosmetic', 'size': len(data), 'version': version_base + n}
        created = []
        try:
            for dst, data in destinations.items():
                if not dst.exists():
                    atomic_write(dst, data)
                    created.append(dst)
            atomic_write(index_path, (json.dumps(
                {**json.loads(index_path.read_text()), **{n: index[n] for n in found}},
                ensure_ascii=False, indent=2) + '\n').encode())
            atomic_write(routes_path, routes.encode())
        except BaseException:
            for p in (index_path, routes_path):
                atomic_write(p, (backup / p.relative_to(root)).read_bytes())
            for p in created:
                p.unlink(missing_ok=True)
            raise
        print('Installed', len(found), 'resources; hotfix 8.1.' + str(new_version), 'backup', backup)
        print('Restart stzb-mock to load the updated index, then verify client downloads.')


if __name__ == '__main__':
    main()
