# -*- coding: utf-8 -*-
# 立绘诊断 v5v：只读文件字节（os + 纯 python），判断落盘内容与 KTX 头参数
import threading as _t

_V5 = '/storage/emulated/0/Android/data/com.netease.stzb.netease.d35p11753/files/netease/stzb/Documents/mini_client_res'
_KEY = bytes([0x8e,0x50,0x9f,0xe8,0x58,0x67,0x91,0xfb])

def _rep(tag, text):
    try:
        step = 3000
        for i in range(0, len(text), step):
            _stzb_dev_report_result('pdiagv5v-%s-%d' % (tag, i // step), text[i:i+step])
    except Exception:
        pass

def _crc(data):
    try:
        import zlib
        return zlib.crc32(data) & 0xffffffff
    except Exception:
        return sum(data) & 0xffffffff

def _one(rel):
    import os, struct
    p = _V5 + '/' + rel
    if not os.path.exists(p):
        return '%-38s MISS' % rel
    try:
        f = open(p, 'rb')
        head = f.read(96)
        f.seek(0)
        data = f.read()
        f.close()
        sz = len(data)
        crc = _crc(data)
        info = ''
        if rel.endswith('.astc') and len(head) >= 44:
            dec = bytearray(head)
            for i in range(len(dec)):
                dec[i] ^= _KEY[i % 8]
            magic = bytes(dec[:8]).hex()
            fmt = struct.unpack_from('<I', dec, 28)[0]
            w = struct.unpack_from('<I', dec, 36)[0]
            h = struct.unpack_from('<I', dec, 40)[0]
            info = ' magic=%s fmt=%04x w=%d h=%d' % (magic, fmt, w, h)
        return '%-38s sz=%-7d crc=%08x head=%s%s' % (rel, sz, crc, bytes(head[:8]).hex(), info)
    except Exception as e:
        return '%-38s ERR %r' % (rel, e)

def _text():
    rels = [
        'card/card_images/card_100022.astc',
        'card/card_images/card_100005.astc',
        'card/card_images/card_100337.astc',
        'card/card_summon/card_100022.astc',
        'card/card_big/big_card_100022.jpg',
        'card/card_images/card_100022.png',
        'card/card_images/card_100008.astc',
        'card/card_images/card_100020.astc',
        'card/card_images/card_100003.astc',
    ]
    return '\n'.join(_one(r) for r in rels)

def _scan(tag):
    try:
        _rep(tag, _text())
    except Exception:
        pass

for _d, _tag in ((15.0, 't15'), (40.0, 't40')):
    try:
        _t.Timer(_d, _scan, args=(_tag,)).start()
    except Exception:
        pass
