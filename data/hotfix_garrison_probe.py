# -*- coding: utf-8 -*-
# 临时只读探针 v4：精确定位 4350159 的重复模型来源（模型位置与配置值）
import threading as _gz_threading

_GZ_WIDS = (4350159, 4340159, 4350160, 4340160, 4380177, 4370172)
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

def _gz_pos(o, depth=0):
    try:
        if o is None:
            return 'None'
        if isinstance(o, (int, float)):
            return str(o)
        for pn in ('position', 'm_position', 'pos', 'm_pos'):
            p = getattr(o, pn, None)
            if p is not None and hasattr(p, 'x') and hasattr(p, 'y'):
                z = getattr(p, 'z', 0)
                return '(%.0f,%.0f,%.0f)' % (p.x, p.y, z)
        if hasattr(o, 'getPosition'):
            p = o.getPosition()
            return 'getPos(%.0f,%.0f,%.0f)' % (p.x, p.y, getattr(p, 'z', 0))
        # try model_id / res / config
        info = []
        d = getattr(o, '__dict__', {})
        for k in ('model_id', 'modelId', 'res_id', 'resId', 'cfg_id', 'id', '_model_id', 'm_model_id', 'model_config_id'):
            if k in d:
                info.append('%s=%s' % (k, d[k]))
        for k in ('_model', 'model', '_proxy', 'm_model'):
            if k in d and depth < 1:
                info.append('%s->%s' % (k, _gz_pos(d[k], depth+1)))
        return '<%s@%x%s>' % (type(o).__name__, id(o), (' ' + ','.join(info)) if info else '')
    except Exception as e:
        return '<err %r>' % (e,)

def _gz_s(v):
    try:
        if v is None or isinstance(v, (int, float, bool)):
            return repr(v)
        if isinstance(v, str):
            return repr(v[:120])
        if isinstance(v, (list, tuple)):
            return 'L[%d](%s)' % (len(v), ','.join(_gz_s(x) for x in list(v)[:4]))
        if isinstance(v, dict):
            return 'D[%d]{%s}' % (len(v), ','.join('%s:%s' % (_gz_s(k), _gz_s(val)) for k, val in list(v.items())[:6]))
        return _gz_pos(v)
    except Exception:
        return '?'

def _gz_run(rn):
    try:
        import gc
        objs = gc.get_objects()
        mds = []
        creators = []
        walls = []
        facils = []
        cities = []
        for o in objs:
            try:
                tn = type(o).__name__
                if tn == 'MapDataCommon': mds.append(o)
                elif tn == 'PlayerCityObjectCreator': creators.append(o)
                elif tn == 'PlayerCityWall': walls.append(o)
                elif tn == 'PlayerCityFacility': facils.append(o)
                elif tn == 'MapPlayerCityBase': cities.append(o)
            except Exception:
                pass
        # 1. MapWidData from active MapDataCommon (the one with 4350159)
        for md in mds:
            mw = getattr(md, 'm_mapWidData', None)
            if isinstance(mw, dict) and (4350159 in mw or str(4350159) in mw):
                for w in _GZ_WIDS:
                    wd = mw.get(w) or mw.get(str(w))
                    if wd is None:
                        _gz_send('MW %s = None' % w)
                    else:
                        d = getattr(wd, '__dict__', {})
                        keys = ('wid','city_type','param','facade','facade3d','buildStr','name','level','user_id','belong_city','m_wid','m_param')
                        info = {k: d[k] for k in keys if k in d}
                        if not info:
                            info = {k: d[k] for k in list(d.keys())[:20]}
                        _gz_send('MW %s d[%d] %s' % (w, len(d), _gz_s(info)))
                        # also list all non-m_ keys
                        other = {k: d[k] for k in d.keys() if k in ('city_type','param','facade3d','buildStr') or 'build' in str(k).lower() or 'param' in str(k).lower() or 'facade' in str(k).lower()}
                        _gz_send('MWK %s %s' % (w, _gz_s(other)))

        # 2. AllTableData.world_city rows
        try:
            from db_data.db_data_change import AllTableData
            wc = getattr(AllTableData, 'world_city', None)
            _gz_send('WC type=%s len=%s' % (type(wc).__name__, len(wc) if hasattr(wc,'__len__') else '?'))
            getter = wc.get if hasattr(wc, 'get') else None
            for w in _GZ_WIDS[:3]:
                row = getter(w) if getter else None
                if row is None and getter: row = getter(str(w))
                if row is None and isinstance(wc, list) and len(wc) and isinstance(wc[0], (list, tuple)):
                    for r in wc:
                        if r and r[0] == w:
                            row = r
                            break
                d = dict(row) if isinstance(row, dict) else (getattr(row, '__dict__', {}) if row is not None else {})
                info = {k: d.get(k) for k in ('wid','city_type','param','facade','facade3d','name','belong_city') if k in d}
                _gz_send('WC %s %s' % (w, _gz_s(info)))
        except Exception as e:
            _gz_send('WC ERR %r' % (e,))

        # 3. PlayerCityObjectCreator fields
        for cr in creators:
            d = getattr(cr, '__dict__', {})
            _gz_send('CR id=%x fields=%s' % (id(cr), _gz_s({k: d[k] for k in list(d.keys())[:25]})))

        # 4. PlayerCityWall positions
        for wl in walls:
            d = getattr(wl, '__dict__', {})
            city = d.get('city')
            bw = getattr(city, 'belongWid', None) if city is not None else None
            wm = d.get('wallModels') or []
            # sample positions of wall models
            pos_list = []
            for m in list(wm)[:8]:
                pos_list.append(_gz_pos(m))
            _gz_send('WALL id=%x cityBw=%s wallId=%s nwall=%d wm_pos=%s' % (id(wl), bw, d.get('wallId'), len(wm), _gz_s(pos_list)))
            # inspect first wall model __dict__ keys if pos missing
            if wm:
                m0 = wm[0]
                d0 = getattr(m0, '__dict__', {})
                _gz_send('WM0 keys=%s vals=%s' % (type(m0).__name__, _gz_s({k: d0[k] for k in list(d0.keys())[:18]})))

        # 5. PlayerCityFacility positions
        for fc in facils:
            d = getattr(fc, '__dict__', {})
            city = d.get('city')
            bw = getattr(city, 'belongWid', None) if city is not None else None
            fmi = d.get('facilityModelInfos') or {}
            fpd = d.get('facilityPlaceDict') or {}
            _gz_send('FAC id=%x cityBw=%s modelIdx=%s nFMI=%s nFPD=%s' % (id(fc), bw, d.get('modelIdx'), len(fmi), len(fpd)))
            if bw == 4350159 or (bw is None and len(fmi) > 0):
                sample = []
                for k in sorted(fmi.keys(), key=lambda x: str(x))[:6]:
                    v = fmi[k]
                    dv = getattr(v, '__dict__', {})
                    sample.append('k=%s->%s fields=%s' % (k, type(v).__name__, _gz_s({kk: dv[kk] for kk in list(dv.keys())[:10]})))
                _gz_send('FACINFO %s' % ' | '.join(sample[:3])[:1650])
                if len(sample) > 3:
                    _gz_send('FACINFO2 %s' % ' | '.join(sample[3:6])[:1650])
    except Exception as e:
        _gz_send('v4 ERR %r' % (e,))

def _gz_sched(delays):
    if not delays:
        return
    def _go():
        _gz_run(len(delays))
        _gz_sched(delays[1:])
    _gz_threading.Timer(delays[0], _go).start()

try:
    _gz_send('v4 probe loaded')
    _gz_sched([10, 25])
except Exception as _e:
    _gz_send('v4 boot err %r' % (_e,))
