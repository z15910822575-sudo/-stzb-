#!/usr/bin/env python3
"""Add PNG variants for detail textures requested by some client platforms."""
import hashlib
import json
from pathlib import Path
import subprocess

import cv2
from build_portrait_updates import crypt, decode

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'data/portrait_detail_refresh'
HEROES = (100814, 100032, 100424, 100005, 100337, 100619, 100687, 100033)


def main():
    index = json.loads((OUT / 'index.json').read_text())
    for hero in HEROES:
        names = [f'card/card_images/card_{hero}.astc',
                 f'card/card_summon/card_{hero}.astc',
                 f'card/card_picture/pic_card_{hero}.astc',
                 f'card/card_long_icon/card_{hero}.astc',
                 f'card/card_report/card_{hero}.astc',
                 f'card/card_icon/card_icon_{hero}01.astc',
                 f'card/card_icon/card_icon_{hero}02.astc']
        for name in names:
            if name in index:
                raw = (OUT / 'files' / name).read_bytes()
            else:
                code = "require('./lib/portrait-assets').getPortrait(process.argv[1]).then(b=>process.stdout.write(b)).catch(()=>process.exit(1))"
                try:
                    raw = subprocess.check_output(['node', '-e', code, name], cwd=ROOT)
                except subprocess.CalledProcessError:
                    if '/card_report/' not in name:
                        raise
                    fallback = f'card/card_images/card_{hero}.astc'
                    raw = subprocess.check_output(['node', '-e', code, fallback], cwd=ROOT)
            image = decode(raw)
            if '/card_report/' in name and image.shape[1] == 470:
                image = image[:, 57:413]
            ok, png = cv2.imencode('.png', image, [cv2.IMWRITE_PNG_COMPRESSION, 5])
            if not ok:
                raise ValueError(name)
            target = name.removesuffix('.astc') + '.png'
            data = crypt(png.tobytes())
            dest = OUT / 'files' / target
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
            index[target] = {'file': target, 'layer': 'detail', 'size': len(data),
                             'version': 65000000 + hero % 1000,
                             'sha256': hashlib.sha256(data).hexdigest()}
    (OUT / 'index.json').write_text(json.dumps(index, sort_keys=True, separators=(',', ':')))
    print('Prepared', len(index), 'detail resources')


if __name__ == '__main__':
    main()
