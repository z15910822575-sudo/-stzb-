# -*- coding: utf-8 -*-
# 临时只读探针 v13：确认 createFacility 分支、_expandInfo 实际值与 expandStr/customView 来源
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

def _toks(co):
    import dis
    toks = []
    for ins in dis.get_instructions(co):
        op = ins.opname
        av = ins.argval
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
            if len(s) > 28: s = s[:28] + '~'
            toks.append(s)
        elif op == 'COMPARE_OP':
            toks.append('==' + str(av))
        elif op.startswith('POP_JUMP_IF_FALSE') or op == 'JUMP_IF_FALSE_OR_POP':
            toks.append('?F')
        elif op.startswith('POP_JUMP_IF_TRUE'):
            toks.append('?T')
    return toks

def _send_long(tag, toks, chunk=1150):
    s = ' '.join(toks)
    for i in range(0, min(len(s), 5000), chunk):
        _send('%s[%d] %s' % (tag, i // chunk, s[i:i+chunk]))

def _run():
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
    if target is None or _DONE[0]:
        return
    _DONE[0] = True

    ea = getattr(target, '_expandArray', None) or []
    lea = getattr(target, '_localExpandArray', None) or []
    _send('B expand state: _expandInfo=%r outsideConnect=%r ea_len=%s lea_len=%s _centerIdx=%r _centerGrid=%r wallId=%r' % (
        getattr(target, '_expandInfo', None), getattr(target, 'outsideConnect', None),
        len(ea), len(lea), getattr(target, '_centerIdx', None), getattr(target, '_centerGrid', None),
        getattr(getattr(target, '_city_wall', None), 'wallId', None)))
    # count nonzero/inside cells in lea
    try:
        from collections import Counter
        flat = []
        for row in lea:
            flat.extend(row if isinstance(row, (list, tuple)) else [row])
        _send('lea cell counter: %s' % repr(Counter(flat))[:500])
    except Exception as e:
        _send('lea err %r' % (e,))

    # isNewBranch for 29 / 3
    for m in list(sys.modules.values()):
        if m is not None and hasattr(m, 'MapCityData'):
            mcd = getattr(m, 'MapCityData')
            try:
                _send('MapCityData.isNewBranch 29=%r 3=%r' % (mcd.isNewBranch(29), mcd.isNewBranch(3)))
            except Exception as e:
                _send('isNewBranch err %r' % (e,))
            break

    if fac is not None:
        cls_f = type(fac)
        for mn in ('createFacility', 'createFilledFacility', '_createCustomFacility'):
            f = getattr(cls_f, mn, None)
            if f and getattr(f, '__code__', None):
                _send_long('F.' + mn, _toks(f.__code__))

    # MPC expand status functions
    mpc = None
    mcc = None
    for m in list(sys.modules.values()):
        if m is None: continue
        if mpc is None and hasattr(m, 'MapPlayerCityPublic'): mpc = getattr(m, 'MapPlayerCityPublic')
        if mcc is None and hasattr(m, 'MapPlayerCityCustomConfig'): mcc = getattr(m, 'MapPlayerCityCustomConfig')
    if mpc is not None:
        for fn in ('getExpandStatus', 'getExpandStatusByExpandInfo', 'getExpandInfoByExpandStatus'):
            f = getattr(mpc, fn, None)
            if f and getattr(f, '__code__', None):
                _send_long('MPC.' + fn, _toks(f.__code__))
    if mcc is not None:
        _send('NORMAL_WALL_ID_1=%r CITY_WALL_DICT keys sample=%s' % (
            getattr(mcc, 'NORMAL_WALL_ID_1', None), str(list(getattr(mcc, 'CITY_WALL_DICT', {}).keys())[:20])))

    # Who sets customView / calls parseCity
    writers = []
    for mn, m in list(sys.modules.items()):
        if m is None or 'city' not in mn.lower(): continue
        try:
            vals = list(vars(m).items())
        except Exception:
            continue
        for k, v in vals:
            try:
                if isinstance(v, type):
                    for sk, sv in vars(v).items():
                        if isinstance(sv, types.FunctionType) and sv.__code__:
                            names = sv.__code__.co_names
                            if 'customView' in names and ('parseCity' in names or sv.__code__.co_argcount >= 2):
                                writers.append((v.__name__ + '.' + sk, sv.__code__))
            except Exception:
                pass
    _send('customView writers: %s' % [n for n, _ in writers][:10])
    for n, co in writers[:3]:
        _send_long('W.' + n, _toks(co))

try:
    for _t in (10.0, 28.0, 50.0, 75.0):
        _gz_threading.Timer(_t, _run).start()
except Exception as _e:
    _send('v13 boot err %r' % (_e,))
