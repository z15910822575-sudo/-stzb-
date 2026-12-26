# -*- coding: utf-8 -*-
# 临时只读探针 v7：getattr 直读 MapWidData 与 CityBuildData/CustomData 及全部32设施参数
import threading as _gz_threading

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

def _v2s(p):
    try:
        return '(%.0f,%.0f,%.0f)' % (float(p.x), float(p.y), float(getattr(p, 'z', 0)))
    except Exception:
        return str(p)

def _model_pos(m):
    try:
        so = getattr(m, '_spaceobj', None)
        for obj in (so, m):
            if obj is None: continue
            for pn in ('position', 'pos', '_position'):
                p = getattr(obj, pn, None)
                if p is not None and hasattr(p, 'x'):
                    return _v2s(p)
            for fn in ('getPosition',):
                f = getattr(obj, fn, None)
                if callable(f):
                    return _v2s(f())
    except Exception:
        pass
    return '?'

def _gz_run(attempt):
    try:
        import gc
        mds = []
        fmi = None
        target_city = None
        for o in gc.get_objects():
            try:
                tn = type(o).__name__
                if tn == 'MapDataCommon': mds.append(o)
                elif tn == 'PlayerCityFacility' and getattr(o, 'facilityModelInfos', None):
                    if len(o.facilityModelInfos) >= 20:
                        fmi = o.facilityModelInfos
                elif tn == 'MapPlayerCityBase' and getattr(o, 'belongWid', None) == 4350159:
                    target_city = o
            except Exception:
                pass

        active_md = None
        for md in mds:
            mw = getattr(md, 'm_mapWidData', None)
            if isinstance(mw, dict) and (4350159 in mw or str(4350159) in mw):
                active_md = md
                break
        if active_md is None or target_city is None:
            return

        _GZ_DONE[0] = True
        attrs = ('wid', 'city_type', 'param', 'facade', 'facade3d', 'buildStr', 'build_str', 'build',
                 'name', 'level', 'user_id', 'belong_city', 'city_level', 'type', 'city_param')
        for w in (4350159, 4340159, 4350160, 4380177, 4370172):
            wd = None
            for k in (w, str(w)):
                try:
                    wd = active_md.m_mapWidData.get(k)
                except Exception:
                    pass
                if wd is not None:
                    break
            if wd is None:
                try:
                    wd = active_md.getMapWidData(w)
                except Exception:
                    pass
            if wd is None:
                _gz_send('GWD %s None' % w)
                continue
            got = []
            for a in attrs:
                try:
                    v = getattr(wd, a, '<na>')
                    if v is not None and v != '<na>' and v != 0 and v != '':
                        s = str(v)
                        got.append('%s=%s' % (a, s[:90]))
                    elif a in ('param', 'facade3d', 'buildStr'):
                        got.append('%s=%r' % (a, v))
                except Exception as e:
                    got.append('%s!err' % a)
            _gz_send('WD %s: %s' % (w, ' '.join(got)[:1650]))

        for fn_name in ('getMapCityBuildData', 'getMapCityCustomData'):
            fn = getattr(active_md, fn_name, None)
            if callable(fn):
                for w in (4350159, 4370172, 4380177):
                    try:
                        r = fn(w)
                        _gz_send('%s(%s)=%s' % (fn_name, w, repr(r)[:600]))
                    except Exception as e:
                        _gz_send('%s(%s) ERR %r' % (fn_name, w, e))

        # All 32 facilityId + positions
        if fmi:
            entries = []
            for k in sorted(fmi.keys(), key=lambda x: int(x) if str(x).isdigit() else 999):
                fi = fmi[k]
                fid = getattr(fi, 'facilityId', '?')
                ft = getattr(fi, 'facilityType', '?')
                m = getattr(fi, 'model', None)
                p = _model_pos(m) if m is not None else 'noModel'
                entries.append('%s:f%s:%s@%s' % (k, fid, ft, p))
            for i in range(0, len(entries), 4):
                _gz_send('ALLFI %s' % ' | '.join(entries[i:i+4]))

        # MapPlayerCityBase method names related to center/param
        meths = [m for m in dir(target_city) if any(t in m.lower() for t in ('center', 'param', 'grid', 'size', 'type', 'init', 'build'))]
        _gz_send('CB methods %s' % ','.join(meths[:40]))
        # Print slots of target_city if any
        sl = getattr(type(target_city), '__slots__', ())
        _gz_send('CB slots %s' % (str(sl)[:800],))
    except Exception as e:
        _gz_send('v7 ERR %r' % (e,))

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
    _gz_send('v7 probe loaded')
    _gz_loop(15)
except Exception as _e:
    _gz_send('v7 boot err %r' % (_e,))
