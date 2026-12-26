# -*- coding: utf-8 -*-
# 临时只读探针 v2：精准读取 4350159 及 3 个城区的客户端解析字段、类型常量与模型对象。
import sys as _gz_sys
import threading as _gz_threading

_GZ_WIDS = (4350159, 4340159, 4350160, 4340160, 4380177)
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
            return repr(v[:120])
        if type(v).__name__ == 'vector':
            return 'vec(%s,%s,%s)' % (getattr(v,'x','?'), getattr(v,'y','?'), getattr(v,'z','?'))
        if isinstance(v, (list, tuple)):
            return '%s[%d](%s)' % (type(v).__name__, len(v), ','.join(_gz_s(x, depth+1) for x in list(v)[:8]))
        if isinstance(v, dict):
            items = list(v.items())[:14]
            return 'dict[%d]{%s}' % (len(v), ','.join('%s:%s' % (_gz_s(k), _gz_s(val)) for k, val in items))
        return '<%s>' % type(v).__name__
    except Exception:
        return '?'

def _gz_wid_hit(o, depth=0):
    if depth > 2:
        return None
    d = getattr(o, '__dict__', None)
    if not isinstance(d, dict):
        return None
    for k, v in d.items():
        if isinstance(v, int) and v in _GZ_WIDS and ('wid' in k.lower() or 'city' in k.lower() or k == 'id'):
            return (k, v)
        if isinstance(v, dict) and len(v) < 500:
            for kk in _GZ_WIDS:
                if kk in v or str(kk) in v:
                    return ('dict:' + k, kk)
    return None

def _gz_run(rn):
    try:
        # 1. MapWidData
        mc = _gz_sys.modules.get('map_public.map_data_common')
        recv = getattr(getattr(mc, 'MapDataCommon', None), '_stzb_receiver', None) if mc else None
        mw = getattr(recv, 'm_mapWidData', None) if recv is not None else None
        for w in _GZ_WIDS:
            wd = mw.get(w) if hasattr(mw, 'get') else None
            if wd is None and hasattr(mw, 'get'):
                wd = mw.get(str(w))
            if wd is None:
                _gz_send('MW %s = None' % w)
            else:
                info = {}
                try:
                    dd = getattr(wd, '__dict__', None)
                    if isinstance(dd, dict):
                        for k, v in dd.items():
                            if not k.startswith('_stzb'):
                                info[k] = _gz_s(v)
                    else:
                        for k in dir(wd):
                            if k.startswith('_') or callable(getattr(wd, k, None)):
                                continue
                            try:
                                info[k] = _gz_s(getattr(wd, k))
                            except Exception:
                                pass
                except Exception as e:
                    info['ERR'] = repr(e)
                # send in two halves so nothing is truncated
                items = list(info.items())
                _gz_send('MW %s partA %s' % (w, _gz_s(dict(items[:8]))))
                _gz_send('MW %s partB %s' % (w, _gz_s(dict(items[8:16]))))
                _gz_send('MW %s partC %s' % (w, _gz_s(dict(items[16:28]))))

        # 2. map_public constants
        for mn, mod in list(_gz_sys.modules.items()):
            if not mn or not (mn.startswith('map_public') or mn == 'game_config' or 'city_type' in mn):
                continue
            try:
                for attr in dir(mod):
                    if attr.startswith('_'):
                        continue
                    v = getattr(mod, attr, None)
                    if isinstance(v, int) and (attr.endswith('CITY') or 'CITY_TYPE' in attr or attr.startswith('PLAYER_') and 'CITY' in attr):
                        if v in (1,2,3,4,5,19,29,76) or 'CITY' in attr:
                            _gz_send('CONST %s.%s = %s' % (mn.split('.')[-1], attr, v))
                    elif isinstance(v, dict) and attr.isupper() and len(v) < 60 and all(isinstance(k, (int,str)) for k in v.keys()):
                        if any(k in v for k in (1,3,5,29)):
                            _gz_send('DICT %s.%s %s' % (mn.split('.')[-1], attr, _gz_s(v)))
            except Exception:
                pass

        # 3. config modules dicts
        for modname in ('map3d_2.config.map3d_terrain_config', 'map3d_2.config.model.map3d_model_branch_city_config',
                        'map3d_2.config.model.map3d_model_npc_city_config', 'map3d_2.config.map3d_terrain_building_config'):
            mod = _gz_sys.modules.get(modname)
            if not mod:
                continue
            for attr in dir(mod):
                if attr.startswith('_'):
                    continue
                v = getattr(mod, attr, None)
                if isinstance(v, dict) and v and len(v) < 300:
                    sub = {k: _gz_s(v[k]) for k in list(v.keys())[:6]}
                    _gz_send('CFG %s.%s len=%d sample=%s' % (modname.split('.')[-1], attr, len(v), _gz_s(sub)))

        # 4. objects bound to target wids (skip GridOrigin / minimap / animal)
        import gc
        matched = 0
        for o in gc.get_objects():
            if matched >= 40:
                break
            try:
                tp = type(o)
                cn = tp.__name__
                if cn in ('GridOrigin',) or cn.startswith(('Animal', 'TerrainAnimal')) or 'minimap' in (tp.__module__ or ''):
                    continue
                d = getattr(o, '__dict__', None)
                if not isinstance(d, dict):
                    continue
                hit = _gz_wid_hit(o)
                if not hit:
                    continue
                mod = (tp.__module__ or '').split('.')[-1]
                attrs = {}
                for k, val in d.items():
                    if k.startswith('_stzb'):
                        continue
                    kl = k.lower()
                    if any(t in kl for t in ('wid', 'type', 'param', 'pos', 'model', 'facade', 'city', 'belong', 'res', 'key', 'id', 'build', 'name')) and len(attrs) < 18:
                        attrs[k] = _gz_s(val)
                _gz_send('HIT %s.%s id=%x via=%s attrs=%s' % (mod, cn, id(o), _gz_s(hit), _gz_s(attrs)))
                matched += 1
            except Exception:
                continue
        _gz_send('v2 round %d done matched=%d' % (rn, matched))
    except Exception as e:
        _gz_send('v2 ERR %r' % (e,))

def _gz_sched(delays):
    if not delays:
        return
    def _go():
        _gz_run(len(delays))
        _gz_sched(delays[1:])
    _gz_threading.Timer(delays[0], _go).start()

try:
    _gz_send('v2 probe loaded')
    _gz_sched([6, 25, 30])
except Exception as _e:
    _gz_send('v2 boot err %r' % (_e,))
