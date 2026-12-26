# -*- coding: utf-8 -*-
# 临时只读探针 v5：进图后自动重试定位 4350159 重复模型（最多12次，采到即停）
import threading as _gz_threading

_GZ_WIDS = (4350159, 4340159, 4350160, 4340160)
_GZ_SEQ = [0]
_GZ_LOCK = _gz_threading.Lock()
_GZ_DONE = [False]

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
            s.settimeout(5)
            s.connect((_CP_HOST, _CP_PORT))
            s.sendall(('GET ' + path + ' HTTP/1.0\r\nHost: ' + _CP_HOST + ':' + str(_CP_PORT) + '\r\nConnection: close\r\n\r\n').encode('utf-8'))
            s.recv(64)
        finally:
            s.close()
    except Exception:
        pass

def _gz_vec_str(p):
    try:
        return '(%.0f,%.0f,%.0f)' % (float(p.x), float(p.y), float(getattr(p, 'z', 0)))
    except Exception:
        return ''

def _gz_pos(o, depth=0):
    try:
        if o is None:
            return 'None'
        if depth > 2:
            return ''
        for pn in ('position', 'm_position', '_position', 'pos', 'm_pos', '_pos', 'local_position'):
            p = getattr(o, pn, None)
            if p is not None:
                s = _gz_vec_str(p)
                if s:
                    return s
        for fn in ('getPosition', 'get_position', 'getWorldPosition'):
            f = getattr(o, fn, None)
            if callable(f):
                try:
                    s = _gz_vec_str(f())
                    if s:
                        return fn + ':' + s
                except Exception:
                    pass
        d = getattr(o, '__dict__', {})
        if isinstance(d, dict):
            for k, v in list(d.items())[:30]:
                kl = str(k).lower()
                if any(t in kl for t in ('pos', 'loc', 'trans', 'node', 'obj', 'model', 'proxy', 'root', 'item')):
                    s = _gz_pos(v, depth + 1)
                    if s:
                        return '%s=%s' % (k, s)
        return ''
    except Exception:
        return ''

def _gz_s(v):
    try:
        if v is None or isinstance(v, (int, float, bool)):
            return repr(v)
        if isinstance(v, str):
            return repr(v[:100])
        if isinstance(v, (list, tuple)):
            return 'L[%d](%s)' % (len(v), ','.join(_gz_s(x) for x in list(v)[:3]))
        if isinstance(v, dict):
            return 'D[%d]{%s}' % (len(v), ','.join('%s:%s' % (_gz_s(k), _gz_s(val)) for k, val in list(v.items())[:5]))
        tn = type(v).__name__
        ps = _gz_pos(v)
        d = getattr(v, '__dict__', {})
        extra = ''
        if isinstance(d, dict):
            for kk in ('modelId', 'model_id', 'resId', 'res_id', 'm_id', '_id', 'id', 'buildId', 'type', 'facilityId', 'cfgId'):
                if kk in d and isinstance(d[kk], (int, str)):
                    extra += ' %s=%s' % (kk, d[kk])
                    break
        return '<%s%s%s>' % (tn, (' ' + ps) if ps else '', extra)
    except Exception:
        return '?'

def _gz_run(attempt):
    try:
        import gc
        target_city = None
        walls, facils, creators, mds = [], [], [], []
        for o in gc.get_objects():
            try:
                tn = type(o).__name__
                if tn == 'MapPlayerCityBase' and getattr(o, 'belongWid', None) == 4350159:
                    target_city = o
                elif tn == 'PlayerCityWall':
                    walls.append(o)
                elif tn == 'PlayerCityFacility':
                    facils.append(o)
                elif tn == 'PlayerCityObjectCreator':
                    creators.append(o)
                elif tn == 'MapDataCommon':
                    mds.append(o)
            except Exception:
                pass

        if target_city is None:
            _gz_send('v5 wait#%d target city not in map' % attempt)
            return

        _gz_send('v5 FOUND#%d city@%x' % (attempt, id(target_city)))
        if _GZ_DONE[0]:
            return
        _GZ_DONE[0] = True

        # 1. MapWidData attrs
        for md in mds:
            mw = getattr(md, 'm_mapWidData', None)
            if isinstance(mw, dict) and (4350159 in mw or str(4350159) in mw):
                for w in _GZ_WIDS:
                    wd = mw.get(w) if w in mw else mw.get(str(w))
                    d = getattr(wd, '__dict__', {})
                    keys = ('wid', 'city_type', 'param', 'facade', 'facade3d', 'buildStr', 'name', 'level', 'user_id', 'belong_city')
                    info = {k: d[k] for k in keys if k in d}
                    _gz_send('MW %s %s' % (w, _gz_s(info)))

        # 2. City base main fields & positions
        cd = getattr(target_city, '__dict__', {})
        _gz_send('CB fields %s' % _gz_s({k: cd[k] for k in cd.keys() if k not in ('m_eventMap', 'm_dataBus')}))

        # 3. Wall models positions
        for wl in walls:
            wd = getattr(wl, '__dict__', {})
            city = wd.get('city')
            bw = getattr(city, 'belongWid', None) if city is not None else None
            if bw != 4350159 and len(walls) > 1:
                # still print summary of others' wall count
                _gz_send('OTHER_WALL cityBw=%s wallId=%s nwall=%s' % (bw, wd.get('wallId'), len(wd.get('wallModels') or [])))
                continue
            wm = wd.get('wallModels') or []
            _gz_send('TARGET_WALL wallId=%s nwall=%d ntower=%d ngate=%s zidx=%s' % (
                wd.get('wallId'), len(wm), len(wd.get('towerModels') or []), len(wd.get('gateModels') or []), cd.get('zeroIdxX')))
            if wm:
                d0 = getattr(wm[0], '__dict__', {})
                _gz_send('WM0 keys=%s sample=%s' % (','.join(list(d0.keys())[:25]), _gz_s(wm[0])))
                p0 = []
                for m in list(wm)[:12]:
                    p0.append(_gz_pos(m))
                _gz_send('WM pos0..11: %s' % ' '.join(p0))

        # 4. Facility models
        for fc in facils:
            fd = getattr(fc, '__dict__', {})
            city = fd.get('city')
            bw = getattr(city, 'belongWid', None) if city is not None else None
            fmi = fd.get('facilityModelInfos') or {}
            fpd = fd.get('facilityPlaceDict') or {}
            _gz_send('FAC cityBw=%s modelIdx=%s nFMI=%d nFPD=%d' % (bw, fd.get('modelIdx'), len(fmi), len(fpd)))
            if bw == 4350159 and fmi:
                vals = list(fmi.items())[:4]
                for i in range(0, len(vals), 2):
                    chunk = vals[i:i+2]
                    out = []
                    for k, v in chunk:
                        dv = getattr(v, '__dict__', {})
                        out.append('k=%s keys=%s val=%s' % (k, ','.join(list(dv.keys())[:12]), _gz_s(v)))
                    _gz_send('FMI %d %s' % (i, ' || '.join(out)[:1650]))

        # 5. PlayerCityObjectCreator
        for cr in creators:
            crd = getattr(cr, '__dict__', {})
            _gz_send('CR keys=%s vals=%s' % (','.join(list(crd.keys())[:30]), _gz_s({k: crd[k] for k in list(crd.keys())[:14]})))

        _gz_send('v5 DONE')
    except Exception as e:
        _gz_send('v5 ERR %r' % (e,))

def _gz_loop(n):
    if n <= 0 or _GZ_DONE[0]:
        return
    def _go():
        try:
            _gz_run(n)
        except Exception:
            pass
        _gz_loop(n - 1)
    _gz_threading.Timer(12.0, _go).start()

try:
    _gz_send('v5 probe loaded')
    _gz_loop(12)
except Exception as _e:
    _gz_send('v5 boot err %r' % (_e,))
