# -*- coding: utf-8 -*-
# 临时只读探针 v3：只拆 4350159 对应的 MapPlayerCityBase / PlayerCityWall / PlayerCityFacility 及对应 MapDataCommon。
import sys as _gz_sys
import threading as _gz_threading

_GZ_WIDS = (4350159, 4340159, 4350160, 4340160)
_GZ_SEQ = [0]
_GZ_LOCK = _gz_threading.Lock()

def _gz_send(msg):
    try:
        with _GZ_LOCK:
            _GZ_SEQ[0] += 1
            seq = _GZ_SEQ[0]
        body = ('%03d %s' % (seq, str(msg)))[:1750]
        path = '/api/client_log?tag=' + _cp_q('GZP') + '&msg=' + _cp_q(body)
        import socket as _sk
        s = _sk.socket(_sk.AF_INET, _sk.SOCK_STREAM)
        try:
            s.settimeout(6)
            s.connect((_CP_HOST, _CP_PORT))
            s.sendall(('GET ' + path + ' HTTP/1.0\r\nHost: ' + _CP_HOST + ':' + str(_CP_PORT) + '\r\nConnection: close\r\n\r\n').encode('utf-8'))
            s.recv(64)
        finally:
            s.close()
    except Exception:
        pass

def _gz_s(v, depth=0):
    try:
        if v is None or isinstance(v, (int, float, bool)):
            return repr(v)
        if isinstance(v, str):
            return repr(v[:80])
        tn = type(v).__name__
        if tn in ('vector', 'Vec3', 'Vec2'):
            return 'v(%s,%s,%s)' % (getattr(v,'x','?'), getattr(v,'y','?'), getattr(v,'z',''))
        if isinstance(v, (list, tuple)):
            return '%s[%d](%s)' % (tn, len(v), ','.join(_gz_s(x, depth+1) for x in list(v)[:5]))
        if isinstance(v, dict):
            items = list(v.items())[:8]
            return 'd[%d]{%s}' % (len(v), ','.join('%s:%s' % (_gz_s(k), _gz_s(val)) for k, val in items))
        if tn == 'set':
            return 'set[%d]' % len(v)
        return '<%s@%x>' % (tn, id(v))
    except Exception:
        return '?'

def _gz_dump_obj(tag, o, keys=None):
    d = getattr(o, '__dict__', {})
    if not isinstance(d, dict):
        d = {}
    if keys is None:
        keys = list(d.keys())
    info = {}
    for k in keys:
        if k in d:
            info[k] = _gz_s(d[k])
    _gz_send('%s id=%x nkeys=%d %s' % (tag, id(o), len(d), _gz_s(info)))

def _gz_run(rn):
    try:
        import gc
        objs = gc.get_objects()
        by_cls = {}
        for o in objs:
            try:
                tn = type(o).__name__
                if tn in ('MapPlayerCityController', 'MapPlayerCityBase', 'PlayerCityWall', 'PlayerCityFacility',
                          'PlayerCityTerrain', 'PlayerCityObjectCreator', 'MapPlayerCityCustom', 'MapDataCommon', 'NpcCityObject'):
                    by_cls.setdefault(tn, []).append(o)
            except Exception:
                pass
        for cn in ('MapPlayerCityController', 'MapPlayerCityBase', 'PlayerCityWall', 'PlayerCityFacility', 'NpcCityObject'):
            _gz_send('COUNT %s = %d' % (cn, len(by_cls.get(cn, []))))

        # MapDataCommon that actually holds 4350159
        for md in by_cls.get('MapDataCommon', []):
            mw = getattr(md, 'm_mapWidData', None)
            ap = getattr(md, '_assembly_packet_14', None)
            has_mw = isinstance(mw, dict) and (4350159 in mw or str(4350159) in mw)
            has_ap = isinstance(ap, dict) and (4350159 in ap or str(4350159) in ap)
            _gz_send('MDC id=%x mwc=%s apw=%s mw_len=%s' % (id(md), has_mw, has_ap, len(mw) if hasattr(mw,'__len__') else -1))
            src = mw if has_mw else (ap if has_ap else None)
            if src is not None:
                for w in _GZ_WIDS:
                    wd = src.get(w) if isinstance(src, dict) else None
                    if wd is None and isinstance(src, dict):
                        wd = src.get(str(w))
                    _gz_send('WID %s wd=%s' % (w, _gz_s(wd)))

        # Controllers & city bases
        for ctrl in by_cls.get('MapPlayerCityController', []):
            co = getattr(ctrl, '__dict__', {}).get('cityObjects', {})
            near = {}
            if isinstance(co, dict):
                for k, v in co.items():
                    if str(k).startswith('43') and abs(int(k)//10000 - 435) <= 5 and abs(int(k)%10000 - 159) <= 5:
                        near[k] = id(v)
            _gz_send('CTRL id=%x ncity=%s near=%s' % (id(ctrl), len(co) if hasattr(co,'__len__') else '?', _gz_s(near)))

        for b in by_cls.get('MapPlayerCityBase', []):
            d = getattr(b, '__dict__', {})
            bw = d.get('belongWid')
            _gz_send('CITYBASE id=%x keys=%s' % (id(b), _gz_s(list(d.keys()))))
            _gz_send('CITYBASE_SUM id=%x bw=%s ct=%s zidx=%s,%s grid=%s build=%s' % (
                id(b), bw, d.get('_cityType'), d.get('zeroIdxX'), d.get('zeroIdxZ'), _gz_s(d.get('_centerGrid')), _gz_s(d.get('_buildData'))))
            for k in d.keys():
                kl = str(k).lower()
                if any(t in kl for t in ('model', 'node', 'child', 'obj', 'list', 'dict', 'map', 'wall', 'facility', 'floor', 'build', 'root', 'data')):
                    _gz_send('CB_%x .%s = %s' % (id(b), k, _gz_s(d[k])))

        # Walls & facilities: dump all __dict__ fields in chunks
        for cn in ('PlayerCityWall', 'PlayerCityFacility', 'PlayerCityTerrain'):
            for o in by_cls.get(cn, []):
                d = getattr(o, '__dict__', {})
                items = [(k, _gz_s(v)) for k, v in d.items()]
                _gz_send('%s id=%x total_fields=%d' % (cn, id(o), len(d)))
                for i in range(0, min(len(items), 40), 5):
                    part = items[i:i+5]
                    _gz_send('%s_%x f%d %s' % (cn, id(o), i, _gz_s(dict(part))))
    except Exception as e:
        _gz_send('v3 ERR %r' % (e,))

def _gz_sched(delays):
    if not delays:
        return
    def _go():
        _gz_run(len(delays))
        _gz_sched(delays[1:])
    _gz_threading.Timer(delays[0], _go).start()

try:
    _gz_send('v3 probe loaded')
    _gz_sched([10, 20])
except Exception as _e:
    _gz_send('v3 boot err %r' % (_e,))
