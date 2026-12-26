# -*- coding: utf-8 -*-
# 临时只读探针 v12：完整顺序反汇编 parseCity / getCityExpandArray / analyzeCustomCityStr / getFixedFilledFacilityDict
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
            if len(s) > 24: s = s[:24] + '~'
            toks.append(s)
        elif op in ('CALL_FUNCTION', 'CALL_FUNCTION_EX', 'CALL_METHOD'):
            pass
        elif op == 'COMPARE_OP':
            toks.append('==' + str(av))
        elif op.startswith('POP_JUMP_IF_FALSE') or op == 'JUMP_IF_FALSE_OR_POP':
            toks.append('?F')
        elif op.startswith('POP_JUMP_IF_TRUE'):
            toks.append('?T')
    return toks

def _send_long(tag, toks, chunk=1100):
    s = ' '.join(toks)
    for i in range(0, min(len(s), 6000), chunk):
        _send('%s[%d] %s' % (tag, i // chunk, s[i:i+chunk]))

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

    cls_b = type(target)
    _send('B fields: customView=%r expandStr=%r skin=%r buildData=%r' % (
        getattr(target, 'customView', '<na>'), getattr(target, 'expandStr', '<na>'),
        getattr(target, 'skin', '<na>'), getattr(target, 'buildData', '<na>')))
    # instance dict keys (may have __dict__ on MapPlayerCityBase!)
    try:
        _send('B __dict__ keys: %s' % str(list(vars(target).keys()))[:900])
    except Exception as e:
        _send('B no __dict__ %r' % (e,))

    _send_long('parseCity', _toks(cls_b.parseCity.__code__))
    for mn in ('_getCityWallComponent', '_getCityFacilityComponent'):
        f = getattr(cls_b, mn, None)
        if f and getattr(f, '__code__', None):
            _send_long(mn, _toks(f.__code__), 1100)

    # MapPlayerCityPublic from PlayerCityFacility globals or module import
    mpc = None
    for mn, m in list(sys.modules.items()):
        if m is not None and hasattr(m, 'MapPlayerCityPublic'):
            mpc = getattr(m, 'MapPlayerCityPublic')
            break
    if mpc is not None:
        for fn in ('getCityExpandArray', 'processFacilityDictByExpand', 'analyzeCustomCityStr', 'calcLocalExpandArrayAndCenterGrid'):
            f = getattr(mpc, fn, None)
            if f and getattr(f, '__code__', None):
                _send_long('MPC.' + fn, _toks(f.__code__))

    # MapPlayerCityCustomConfig.getFixedFilledFacilityDict
    mcc = None
    for m in list(sys.modules.values()):
        if m is not None and hasattr(m, 'MapPlayerCityCustomConfig'):
            mcc = getattr(m, 'MapPlayerCityCustomConfig')
            break
    if mcc is not None:
        for fn in ('getFixedFilledFacilityDict', 'getCityWallInfo'):
            f = getattr(mcc, fn, None)
            if f and getattr(f, '__code__', None):
                _send_long('MCC.' + fn, _toks(f.__code__))

try:
    for _t in (10.0, 30.0, 55.0, 80.0):
        _gz_threading.Timer(_t, _run).start()
except Exception as _e:
    _send('v12 boot err %r' % (_e,))
