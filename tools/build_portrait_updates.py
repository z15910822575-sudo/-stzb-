#!/usr/bin/env python3
"""Prepare client portrait resources from the official patch replacements.

Source files retain their original encrypted KTX bytes. Detail JPEGs use the
original card crop and, when alignment succeeds, the full resolution character
layer. The thumbnail supplies the background for the square detail crop.
Requires numpy, opencv-python and texture2ddecoder.
"""
import hashlib
import json
import struct
from pathlib import Path

import cv2
import numpy as np
import texture2ddecoder

ROOT = Path(__file__).resolve().parents[1] / 'data/portrait_updates'
SOURCE = ROOT / 'source'
OUTPUT = ROOT / 'files'
KEY = bytes.fromhex('8e509fe8596791fb')
BLOCKS = [(4,4),(5,4),(5,5),(6,5),(6,6),(8,5),(8,6),(8,8),(10,5),(10,6),(10,8),(10,10),(12,10),(12,12)]


def crypt(data):
    # The client XORs complete 8-byte words with KEY and remaining bytes with 0xe1.
    source = np.frombuffer(data, np.uint8)
    result = source.copy()
    aligned = len(data) // 8 * 8
    result[:aligned] ^= np.resize(np.frombuffer(KEY, np.uint8), aligned)
    result[aligned:] ^= 0xe1
    return result.tobytes()


def decode(data):
    b = crypt(data)
    if b[:8] != bytes.fromhex('ab4b5458203131bb'):
        raise ValueError('Invalid KTX')
    v = struct.unpack_from('<13I', b, 12)
    fmt, w, h = v[4], v[6], v[7]
    bw, bh = BLOCKS[fmt - 0x93b0]
    raw = texture2ddecoder.decode_astc(b[68 + v[12]:], w, h, bw, bh)
    return np.frombuffer(raw, np.uint8).reshape(h, w, 4)


def detail_image(thumb, summon=None):
    # Normalize the native card-image crop before placing it on the detail canvas.
    thumb = cv2.resize(thumb, (470, 592), interpolation=cv2.INTER_CUBIC)
    scale = 1008 / 470
    transform = np.array([[scale, 0, 0], [0, scale, -20 * scale]], np.float32)
    canvas = cv2.warpAffine(thumb[:, :, :3], transform, (1008, 1008),
                            flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    aligned = False
    if summon is not None:
        # Match the artwork before overlaying the transparent character layer.
        sift = cv2.SIFT_create(nfeatures=1400)
        a = cv2.cvtColor(thumb[:, :, :3], cv2.COLOR_BGR2GRAY)
        b = cv2.cvtColor(summon[:, :, :3], cv2.COLOR_BGR2GRAY)
        ka, da = sift.detectAndCompute(a, None)
        kb, db = sift.detectAndCompute(b, summon[:, :, 3])
        if da is not None and db is not None and len(db) >= 2:
            pairs = [(x.queryIdx, x.trainIdx) for x, y in cv2.BFMatcher().knnMatch(da, db, k=2)
                     if x.distance < .72 * y.distance]
            if len(pairs) >= 12:
                m, mask = cv2.estimateAffinePartial2D(
                    np.float32([ka[x].pt for x, y in pairs]),
                    np.float32([kb[y].pt for x, y in pairs]), method=cv2.RANSAC)
                if m is not None and mask is not None and int(mask.sum()) >= 12:
                    scale = float(np.hypot(m[0, 0], m[1, 0]))
                    if 1.35 < scale < 1.65 and abs(m[0, 1]) < .04:
                        a3 = np.vstack([m, [0, 0, 1]])
                        t3 = np.vstack([transform, [0, 0, 1]])
                        to_canvas = (t3 @ np.linalg.inv(a3))[:2].astype(np.float32)
                        alpha = summon[:, :, 3:4].astype(np.float32) / 255
                        premult = summon[:, :, :3].astype(np.float32) * alpha
                        fg = cv2.warpAffine(premult, to_canvas, (1008, 1008), flags=cv2.INTER_LINEAR)
                        opacity = cv2.warpAffine(alpha[:, :, 0], to_canvas, (1008, 1008),
                                                 flags=cv2.INTER_LINEAR)[:, :, None]
                        canvas = np.clip(fg + canvas * (1 - opacity), 0, 255).astype(np.uint8)
                        aligned = True
    return canvas, aligned


def main():
    cv2.setNumThreads(1)
    metadata = json.loads((SOURCE / 'index.json').read_text())
    result = {}
    aligned_count = 0
    for name, info in metadata.items():
        source = SOURCE / name
        raw = source.read_bytes()
        if hashlib.sha256(raw).hexdigest() != info['sha256']:
            raise ValueError('Source checksum mismatch: ' + name)
        dest = OUTPUT / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(raw)
        result[name] = {'version': info['version'], 'size': len(raw), 'file': name}
    for name, info in metadata.items():
        if not name.startswith('card/card_images/'):
            continue
        hero = Path(name).stem.removeprefix('card_')
        summon_name = f'card/card_summon/card_{hero}.astc'
        summon = decode((SOURCE / summon_name).read_bytes()) if summon_name in metadata else None
        thumb = decode((SOURCE / name).read_bytes())
        canvas, aligned = detail_image(thumb, summon)
        aligned_count += int(aligned)
        ok, jpg = cv2.imencode('.jpg', canvas, [cv2.IMWRITE_JPEG_QUALITY, 94])
        if not ok:
            raise ValueError('JPEG encode failed')
        target = f'card/card_big/big_card_{hero}.jpg'
        raw = crypt(jpg.tobytes())
        dest = OUTPUT / target
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(raw)
        version = max(info['version'], metadata.get(summon_name, {}).get('version', 0))
        result[target] = {'version': version, 'size': len(raw), 'file': target}
    (ROOT / 'index.json').write_text(json.dumps(result, sort_keys=True, separators=(',', ':')))
    print(f'{len(result)} resources, {aligned_count} aligned character layers')


if __name__ == '__main__':
    main()
