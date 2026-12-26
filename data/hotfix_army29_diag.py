# -*- coding: utf-8 -*-
# 临时只读诊断 v2（专属文件 hotfix_army29_diag.py）：_getPlayerCityClassByWid 分支与 LandData 来源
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
            if len(s) > 24: s = s[:24] + '~'
            toks.append(s)
        elif op == 'COMPARE_OP':
            toks.append('==' + str(av))
        elif op.startswith('POP_JUMP_IF_FALSE') or op == 'JUMP_IF_FALSE_OR_POP':
            toks.append('?F->%s' % av)
        elif op.startswith('POP_JUMP_IF_TRUE'):
            toks.append('?T->%s' % av)
        elif op in ('JUMP_FORWARD', 'JUMP_ABSOLUTE'):
            toks.append('->%s' % av)
        elif op == 'RETURN_VALUE':
            toks.append('RET')
    return ' '.join(toks)

def _army29_send_long(tag, s):
    for i in range(0, min(len(s), 6000), 1150):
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

    ctrl = getattr(target, '_ctrl', None)
    if ctrl is not None:
        ccls = type(ctrl)
        _army29_send('ctrl cls=%s' % ccls.__name__)
        f = getattr(ccls, '_getPlayerCityClassByWid', None)
        if f and getattr(f, '__code__', None):
            _army29_send_long('PCLS', _army29_toks(f.__code__))
        for mn in dir(ccls):
            if mn.startswith('__'): continue
            try:
                mf = getattr(ccls, mn)
                co = getattr(mf, '__code__', None)
                if co and '_getPlayerCityClassByWid' in co.co_names:
                    _army29_send_long('CALLER.' + mn, _army29_toks(co))
            except Exception:
                pass

    # LandData.getWorldCityInfo for 4350159
    try:
        wc = None
        if ctrl is not None:
            ld = getattr(ctrl, 'instanceData', None)
            land = getattr(ld, 'LandData', None) if ld is not None else None
            if land is None:
                import LandData as _ldmod
                land = _ldmod
            wci = land.getWorldCityInfo(4350159)
            if wci is not None:
                keys = list(wci.keys()) if isinstance(wci, dict) else [k for k in dir(wci) if not k.startswith('_')]
                _army29_send('getWorldCityInfo type=%s ct=%r param=%r keys=%s' % (
                    type(wci).__name__, wci.get('city_type') if isinstance(wci, dict) else getattr(wci, 'city_type', '?'),
                    wci.get('param') if isinstance(wci, dict) else getattr(wci, 'param', '?'), str(keys)[:500]))
            else:
                _army29_send('getWorldCityInfo(4350159) = None')
    except Exception as e:
        _army29_send('LandData err %r' % (e,))

    # MapCityData.isNewBranch(29)
    for m in list(sys.modules.values()):
        if m is not None and hasattr(m, 'MapCityData'):
            mcd = getattr(m, 'MapCityData')
            try:
                _army29_send('isNewBranch 29=%r 3=%r' % (mcd.isNewBranch(29), mcd.isNewBranch(3)))
            except Exception as e:
                _army29_send('isNewBranch err %r' % (e,))
            break

    # getCityMansionFacilityCfgId + _createFixedFilledFacility
    f = getattr(type(target), 'getCityMansionFacilityCfgId', None)
    if f and getattr(f, '__code__', None):
        _army29_send_long('B.getCityMansionFacilityCfgId', _army29_toks(f.__code__))
    if fac is not None:
        g = getattr(type(fac), '_createFixedFilledFacility', None)
        if g and getattr(g, '__code__', None):
            _army29_send_long('F._createFixedFilledFacility', _army29_toks(g.__code__))

try:
    for _t in (12.0, 28.0, 50.0):
        _army29_threading.Timer(_t, _army29_run).start()
except Exception:
    pass
