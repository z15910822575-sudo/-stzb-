# -*- coding: utf-8 -*-
# 临时只读诊断（专属文件名，不与其它智能体探针共用）：戍城 4350159 渲染器来源
import threading as _army29_threading

_ARMY29_SEQ = [0]
_ARMY29_LOCK = _army29_threading.Lock()
_ARMY29_DONE = [False]

def _army29_send(msg):
    try:
        with _ARMY29_LOCK:
            _ARMY29_SEQ[0] += 1
            seq = _ARMY29_SEQ[0]
        body = ('%03d %s' % (seq, str(msg)))[:1750]
        path = '/api/client_log?tag=' + _cp_q('ARMY29') + '&msg=' + _cp_q(body)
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

def _army29_toks(co):
    import dis
    toks = []
    for ins in dis.get_instructions(co):
        op, av = ins.opname, ins.argval
        if op in ('LOAD_GLOBAL', 'LOAD_NAME'):
            toks.append(str(av))
        elif op == 'LOAD_METHOD':
            toks.append('.' + str(av) + '()')
        elif op == 'LOAD_ATTR':
            toks.append('.' + str(av))
        elif op == 'STORE_ATTR':
            toks.append('=>' + str(av))
        elif op == 'LOAD_CONST' and isinstance(av, (int, str, tuple, type(None))):
            s = repr(av)
            if len(s) > 26: s = s[:26] + '~'
            toks.append(s)
        elif op == 'COMPARE_OP':
            toks.append('==' + str(av))
        elif op.startswith('POP_JUMP_IF_FALSE') or op == 'JUMP_IF_FALSE_OR_POP':
            toks.append('?F')
        elif op.startswith('POP_JUMP_IF_TRUE'):
            toks.append('?T')
    return ' '.join(toks)

def _army29_send_long(tag, s):
    for i in range(0, min(len(s), 4500), 1150):
        _army29_send('%s[%d] %s' % (tag, i // 1150, s[i:i+1150]))

def _army29_run():
    import gc, sys, types
    target = None
    fac = None
    for o in gc.get_objects():
        try:
            tn = type(o).__name__
            if tn == 'MapPlayerCityBase' and getattr(o, 'belongWid', None) == 4350159:
                target = o
            elif tn == 'PlayerCityFacility' and getattr(getattr(o, 'city', None), 'belongWid', None) == 4350159:
                fac = o
        except Exception:
            pass
    if target is None or _ARMY29_DONE[0]:
        return
    _ARMY29_DONE[0] = True

    # 1. Nearby city-like renderers/objects within 2500 units of target center or wid match
    cx, cz = getattr(target, '_centerX', 0), getattr(target, '_centerZ', 0)
    near_types = {}
    other_map_city = []
    for o in gc.get_objects():
        try:
            t = type(o).__name__
            if t in ('MapPlayerCityBase', 'Map3dBuilding', 'PlayerCityWall', 'PlayerCityFacility', 'MapNpcCityBase', 'MapCityBase'):
                wid = getattr(o, 'belongWid', getattr(o, 'wid', None))
                if wid == 4350159:
                    near_types[t] = near_types.get(t, 0) + 1
                px = getattr(o, '_centerX', None)
                pz = getattr(o, '_centerZ', None)
                if px is not None and pz is not None and abs(px - 139040) < 2500 and abs(pz - 51040) < 2500:
                    other_map_city.append((t, wid, getattr(o, 'cityType', None), round(px), round(pz)))
            # Building/facade objects with belong_city or wid
            if 'Building' in t and 'BuildingUI' not in t:
                inst = getattr(o, 'instance_data', None)
                if inst is not None and getattr(inst, 'wid', None) == 4350159:
                    near_types['Inst:' + t] = near_types.get('Inst:' + t, 0) + 1
        except Exception:
            pass
    _army29_send('near city renderers by wid: %r' % (near_types,))
    _army29_send('nearby Map*City objs (type,wid,ct,x,z): %r' % (other_map_city[:20],))

    # 2. MapPlayerCityController / creator logic
    seen_cls = set()
    for mn, m in list(sys.modules.items()):
        if m is None or not any(k in mn.lower() for k in ('city', 'player_city')): continue
        try:
            vals = list(vars(m).items())
        except Exception:
            continue
        for k, v in vals:
            if isinstance(v, type) and id(v) not in seen_cls:
                seen_cls.add(id(v))
                for sk, sv in vars(v).items():
                    if isinstance(sv, types.FunctionType) and sv.__code__:
                        co = sv.__code__
                        if 'MapPlayerCityBase' in co.co_names or ('cityObjects' in co.co_names and 'city_type' in co.co_names):
                            if any(t in co.co_names for t in ('CityTypeDefine', 'MapPlayerCityBase', 'addCity', 'createCity', 'cityType', 'city_type')):
                                _army29_send_long('CTRL %s.%s' % (v.__name__, sk), _army29_toks(co))

    # 3. createFacility branch tokens
    if fac is not None:
        cls_f = type(fac)
        for fn in ('createFacility', 'createFilledFacility', '_createCustomFacility'):
            f = getattr(cls_f, fn, None)
            if f and getattr(f, '__code__', None):
                _army29_send_long('F.' + fn, _army29_toks(f.__code__))

    ea = getattr(target, '_expandArray', None) or []
    lea = getattr(target, '_localExpandArray', None) or []
    _army29_send('expand: _expandInfo=%r lea=%dx%s ea=%dx%s NORMAL_WALL_ID_1 check' % (
        getattr(target, '_expandInfo', None), len(lea), len(lea[0]) if lea and hasattr(lea[0], '__len__') else -1,
        len(ea), len(ea[0]) if ea and hasattr(ea[0], '__len__') else -1))

try:
    for _t in (12.0, 30.0, 55.0):
        _army29_threading.Timer(_t, _army29_run).start()
except Exception:
    pass
