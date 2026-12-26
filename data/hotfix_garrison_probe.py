# -*- coding: utf-8 -*-
# 临时只读探针 v9：仅在忆意汉中戍城客户端触发一次，读 model/city 配置表和设施/中心创建代码路径
import threading as _gz_threading

_SEQ = [0]
_LOCK = _gz_threading.Lock()
_DONE = [False]

def _send(msg):
    try:
        with _LOCK:
            _SEQ[0] += 1
            seq = _SEQ[0]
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

def _code_info(co, nmax=32, cmax=22):
    try:
        import dis
        names, consts = [], []
        for ins in dis.get_instructions(co):
            if ins.opname in ('LOAD_GLOBAL', 'LOAD_ATTR', 'LOAD_METHOD', 'STORE_ATTR', 'LOAD_NAME', 'IMPORT_NAME') and ins.argval:
                s = str(ins.argval)
                if s not in names and len(names) < nmax:
                    names.append(s)
            elif ins.opname == 'LOAD_CONST' and isinstance(ins.argval, (int, str)):
                if ins.argval not in consts and len(consts) < cmax:
                    consts.append(ins.argval)
        return 'N=[%s] C=[%s]' % (','.join(names), ','.join(str(c)[:30] for c in consts))
    except Exception as e:
        return 'err %r' % (e,)

def _short(v, limit=280):
    s = repr(v)
    return s[:limit]

def _run():
    import gc, sys
    # Gate: must have MapPlayerCityBase belongWid=4350159 in current scene
    target_city = None
    fac = None
    for o in gc.get_objects():
        try:
            tn = type(o).__name__
            if tn == 'MapPlayerCityBase' and getattr(o, 'belongWid', None) == 4350159:
                target_city = o
            elif tn == 'PlayerCityFacility' and getattr(o, 'city', None) is not None:
                cb = getattr(o.city, 'belongWid', None)
                if cb == 4350159:
                    fac = o
        except Exception:
            pass
    if target_city is None:
        return
    if _DONE[0]:
        return
    _DONE[0] = True

    cls_f = type(fac) if fac is not None else None
    cls_b = type(target_city)

    # CityTypeDefine values
    if cls_f is not None:
        g = cls_f.createFacility.__globals__ if hasattr(cls_f, 'createFacility') else {}
        ctd = g.get('CityTypeDefine')
        mpc = g.get('MapPlayerCityPublic')
        if ctd is not None:
            vals = {k: v for k, v in vars(ctd).items() if isinstance(v, int) and not k.startswith('_')}
            interesting = {k: v for k, v in vals.items() if v in (1, 3, 4, 5, 29, 57, 75, 76) or 'CITY' in k}
            _send('CTD ' + _short(interesting, 900))
        if mpc is not None:
            mnames = [k for k, v in vars(mpc).items() if callable(v) and not k.startswith('_')]
            _send('MPC public funcs: ' + ','.join(mnames)[:1000])
            for fn in ('processFacilityPlaceDictByBuildData', 'getFacilityMatrix', 'getFacilityPlaceDict'):
                f = getattr(mpc, fn, None)
                if f is not None and getattr(f, '__code__', None):
                    _send('MPC.%s %s' % (fn, _code_info(f.__code__)[:1200]))

    # PlayerCityFacility methods touching cityType / custom / buildData / placeDict
    if cls_f is not None:
        hits = []
        for mn in dir(cls_f):
            if mn.startswith('__'): continue
            try:
                f = getattr(cls_f, mn)
                co = getattr(f, '__code__', None)
                if co is None: continue
                raw = str(co.co_names) + str(co.co_consts)
                if any(t in raw for t in ('getMapCityCustomData', 'getMapCityBuildData', 'cityType', 'facilityPlaceDict', 'model_config', 'ComponentConfig')):
                    hits.append((mn, co))
            except Exception:
                pass
        _send('FAC methods matched: %s' % ','.join(m for m, _ in hits)[:600])
        for mn, co in hits[:5]:
            _send('F.%s %s' % (mn, _code_info(co)[:1350]))

    # MapPlayerCityBase center methods
    bhits = []
    for mn in dir(cls_b):
        if mn.startswith('__'): continue
        try:
            f = getattr(cls_b, mn)
            co = getattr(f, '__code__', None)
            if co is None: continue
            raw = str(co.co_names)
            if any(t in raw for t in ('centerGrid', '_centerX', 'zeroIdx', 'centerPos')):
                bhits.append((mn, co))
        except Exception:
            pass
    _send('CB center methods: %s' % ','.join(m for m, _ in bhits)[:400])
    for mn, co in bhits[:3]:
        _send('B.%s %s' % (mn, _code_info(co)[:1300]))

    # Exact config modules
    for mname in ('map3d_2.config.model.map3d_model_branch_city_config',
                  'map3d_2.config.model.map3d_model_city_component_config',
                  'map3d_2.config.map3d_model_city_component_config',
                  'map3d_2.config.map3d_terrain_building_config'):
        m = sys.modules.get(mname)
        if m is None:
            continue
        d = getattr(m, '__dict__', {})
        dicts = [(k, v) for k, v in d.items() if isinstance(v, dict) and not k.startswith('_')]
        _send('MOD %s dicts=%s' % (mname.split('.')[-1], [(k, len(v)) for k, v in dicts][:12]))
        for k, v in dicts[:5]:
            picks = {pk: v[pk] for pk in (29, 108, 109, 110, 111, 112, 64, 1, 3) if pk in v}
            spicks = {pk: v[pk] for pk in ('29', '108', '112') if pk in v}
            sample = dict(list(v.items())[:3])
            _send('MCD %s.%s pick=%s spick=%s sample=%s' % (
                mname.split('.')[-1], k, _short(picks, 700), _short(spicks, 400), _short(sample, 400)))

try:
    _gz_threading.Timer(15.0, _run).start()
    _gz_threading.Timer(35.0, _run).start()
    _gz_threading.Timer(60.0, _run).start()
    _gz_threading.Timer(90.0, _run).start()
except Exception as _e:
    _send('v9 boot err %r' % (_e,))
