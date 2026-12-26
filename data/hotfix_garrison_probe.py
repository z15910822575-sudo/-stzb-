# -*- coding: utf-8 -*-
# 临时只读探针 v11：追 city_param 在客户端的消费点与 wallId 初始化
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

def _code_seq(co, maxtok=150):
    try:
        import dis
        toks = []
        for ins in dis.get_instructions(co):
            op = ins.opname
            av = ins.argval
            if op in ('LOAD_GLOBAL', 'LOAD_NAME'):
                toks.append('G:' + str(av))
            elif op == 'LOAD_METHOD':
                toks.append('M:' + str(av))
            elif op == 'LOAD_ATTR':
                toks.append('.' + str(av))
            elif op == 'STORE_ATTR':
                toks.append('S:' + str(av))
            elif op == 'LOAD_CONST' and isinstance(av, (int, str, tuple)) and av is not None:
                s = str(av)[:22]
                if s.startswith("b'"): s = 'bytes'
                toks.append('C:' + s)
            elif op in ('CALL_FUNCTION', 'CALL_FUNCTION_EX', 'CALL_METHOD'):
                toks.append('()')
            elif op == 'COMPARE_OP':
                toks.append('==' + str(av))
            elif op.startswith('POP_JUMP'):
                toks.append('J')
            if len(toks) >= maxtok:
                break
        return ' '.join(toks)
    except Exception as e:
        return 'err %r' % (e,)

def _run():
    import gc, sys, types
    target = None
    for o in gc.get_objects():
        try:
            if type(o).__name__ == 'MapPlayerCityBase' and getattr(o, 'belongWid', None) == 4350159:
                target = o
                break
        except Exception:
            pass
    if target is None or _DONE[0]:
        return
    _DONE[0] = True

    # 1. MapPlayerCityBase.__init__ ordered tokens
    co_init = getattr(getattr(type(target), '__init__', None), '__code__', None)
    if co_init:
        _send('B.__init__ ' + _code_seq(co_init, 170)[:1600])

    # 2. Scan modules (city/map/scene related + all Tb_ / config modules) for functions using city_param
    cp_hits = []
    wall_set_hits = []
    seen_cls = set()
    for mn, m in list(sys.modules.items()):
        if m is None: continue
        mlow = mn.lower()
        is_city_mod = any(t in mlow for t in ('city', 'map3d', 'world_map', 'map_data', 'mapdata', 'garrison', 'army_city', 'wall'))
        if not is_city_mod: continue
        try:
            items = list(vars(m).items())
        except Exception:
            continue
        for k, v in items:
            try:
                if isinstance(v, types.FunctionType):
                    co = v.__code__
                    if co and 'city_param' in co.co_names and len(cp_hits) < 40:
                        cp_hits.append(('%s.%s' % (mn.split('.')[-1], k), co))
                elif isinstance(v, type):
                    if id(v) in seen_cls: continue
                    seen_cls.add(id(v))
                    for sk, sv in vars(v).items():
                        if isinstance(sv, types.FunctionType) and sv.__code__:
                            co = sv.__code__
                            if 'city_param' in co.co_names and len(cp_hits) < 40:
                                cp_hits.append(('%s.%s' % (v.__name__, sk), co))
            except Exception:
                pass
    _send('city_param readers (%d): %s' % (len(cp_hits), [n for n, _ in cp_hits][:20]))
    for n, co in cp_hits[:8]:
        _send('CP %s %s' % (n, _code_seq(co, 120)[:1450]))

    # 3. PlayerCityWall createWall ordered seq + wallId source
    for cls in list({type(o) for o in gc.get_objects() if type(o).__name__ == 'PlayerCityWall'}):
        for mn in ('createWall', '__init__'):
            f = getattr(cls, mn, None)
            if f is not None and getattr(f, '__code__', None):
                _send('WALL.%s %s' % (mn, _code_seq(f.__code__, 150)[:1500]))
        # find methods on Wall class referencing wallId
        for sk, sv in vars(cls).items():
            if isinstance(sv, types.FunctionType) and sv.__code__ and 'wallId' in sv.__code__.co_names:
                _send('WALLM %s %s' % (sk, _code_seq(sv.__code__, 100)[:1300]))

    # 4. Client config dicts containing 112 and 64 (model/city mapping)
    found = 0
    for mn, m in list(sys.modules.items()):
        if m is None: continue
        mlow = mn.lower()
        if not any(t in mlow for t in ('config', 'tb_', 'model', 'city')): continue
        try:
            for k, v in list(vars(m).items()):
                if isinstance(v, dict) and len(v) >= 20 and (112 in v or '112' in v) and (64 in v or '64' in v):
                    val = v.get(112, v.get('112'))
                    val64 = v.get(64, v.get('64'))
                    if found < 12 and isinstance(val, (dict, tuple, list, str)):
                        found += 1
                        _send('TBL %s.%s len=%d k112=%s k64=%s' % (mn.split('.')[-1], k, len(v), repr(val)[:500], repr(val64)[:200]))
        except Exception:
            pass

try:
    for _t in (10.0, 25.0, 45.0, 70.0):
        _gz_threading.Timer(_t, _run).start()
except Exception as _e:
    _send('v11 boot err %r' % (_e,))
