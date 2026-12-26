# -*- coding: utf-8 -*-
# 临时只读探针 v10：仅在汉中戍城客户端跑一次，追 wallId/cityParam/customConfig/army city config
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

def _code_info(co, nmax=40, cmax=26):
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

def _find_global(name):
    import sys
    for mn, m in list(sys.modules.items()):
        try:
            if m is not None and hasattr(m, name):
                return getattr(m, name)
        except Exception:
            pass
    return None

def _run():
    import gc, sys
    target_city = None
    for o in gc.get_objects():
        try:
            if type(o).__name__ == 'MapPlayerCityBase' and getattr(o, 'belongWid', None) == 4350159:
                target_city = o
                break
        except Exception:
            pass
    if target_city is None or _DONE[0]:
        return
    _DONE[0] = True

    cls_b = type(target_city)
    # live values on MapPlayerCityBase
    attrs = ['cityParam', 'city_param', 'param', 'wallId', 'modelId', 'modelIdx', 'mansionId', 'cityType', 'terrainType', 'expandInfo', 'wall_lv', 'wallLv']
    live = {a: getattr(target_city, a, '<na>') for a in attrs}
    _send('CB live ' + _short(live, 900))

    # methods on cls_b touching wallId / cityParam / param / army
    bhits = []
    for mn in dir(cls_b):
        if mn.startswith('__'): continue
        try:
            f = getattr(cls_b, mn)
            co = getattr(f, '__code__', None)
            if co is None: continue
            raw = (str(co.co_names) + mn).lower()
            if any(t in raw for t in ('wallid', 'cityparam', 'army_city', 'armycity', 'facade')):
                bhits.append((mn, co))
        except Exception:
            pass
    _send('CB wall/param methods: ' + ','.join(m for m, _ in bhits)[:500])
    for mn, co in bhits[:6]:
        _send('B.%s %s' % (mn, _code_info(co)[:1300]))

    # Wall object itself
    for o in gc.get_objects():
        try:
            if type(o).__name__ == 'PlayerCityWall' and getattr(o, 'wallId', None):
                _send('Wall attrs ' + _short({k: getattr(o, k, None) for k in ('wallId','wallType','cityType','modelId','cityParam')}, 400))
                wcls = type(o)
                wms = [m for m in dir(wcls) if not m.startswith('__') and getattr(getattr(wcls, m, None), '__code__', None) is not None and any(t in m.lower() for t in ('init','refresh','create','model','update'))]
                _send('Wall methods ' + ','.join(wms)[:500])
                for m in wms[:3]:
                    _send('W.%s %s' % (m, _code_info(getattr(wcls, m).__code__)[:1100]))
                break
        except Exception:
            pass

    # MapPlayerCityCustomConfig & MapPlayerCityPublic
    for cname in ('MapPlayerCityCustomConfig', 'MapPlayerCityPublic'):
        obj = _find_global(cname)
        if obj is None:
            _send('MISSING ' + cname)
            continue
        _send('FOUND %s type=%s file=%s' % (cname, type(obj).__name__, getattr(sys.modules.get(getattr(obj, '__module__', '')), '__file__', None)))
        mnames = [k for k in dir(obj) if not k.startswith('_') and getattr(getattr(obj, k, None), '__code__', None) is not None]
        _send('%s methods (%d): %s' % (cname, len(mnames), ','.join(mnames)[:900]))
        targets = [m for m in mnames if any(t in m.lower() for t in ('fixedfilled', 'mansionfacilitycfgid', 'getfacilitymatrix', 'getcityexpandarray', 'army', 'processfacility'))]
        _send('%s targets: %s' % (cname, ','.join(targets)[:400]))
        for m in targets[:5]:
            f = getattr(obj, m)
            _send('%s.%s %s' % (cname, m, _code_info(f.__code__)[:1350]))
            # dump pure config dicts in function globals used by these funcs
            g = getattr(f, '__globals__', {})
            for gk, gv in list(g.items()):
                if isinstance(gv, dict) and gv and len(gv) < 500 and any(kk in gk.lower() for kk in ('fixed', 'mansion', 'matrix', 'expand', 'army', 'place')):
                    _send('GDICT %s.%s(%d) sample=%s k29=%s k1=%s' % (m, gk, len(gv), _short(dict(list(gv.items())[:4]), 350), _short(gv.get(29), 350), _short(gv.get(1), 350)))

    # branch city config module full attr types
    m = sys.modules.get('map3d_2.config.model.map3d_model_branch_city_config')
    if m is not None:
        _send('branch_mod attrs: ' + _short([(k, type(v).__name__) for k, v in vars(m).items() if not k.startswith('__')], 900))

try:
    for _t in (12.0, 28.0, 50.0, 80.0):
        _gz_threading.Timer(_t, _run).start()
except Exception as _e:
    _send('v10 boot err %r' % (_e,))
