# -*- coding: utf-8 -*-
# 临时只读探针 v8：字节码扫描 modelIdx / centerGrid / city_param 来源 + 模型配置表查 108/112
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

def _code_info(co):
    try:
        import dis
        names = []
        consts = []
        for ins in dis.get_instructions(co):
            if ins.opname in ('LOAD_GLOBAL', 'LOAD_ATTR', 'LOAD_METHOD', 'STORE_ATTR', 'LOAD_NAME') and ins.argval:
                s = str(ins.argval)
                if s not in names and len(names) < 45:
                    names.append(s)
            elif ins.opname == 'LOAD_CONST' and isinstance(ins.argval, (int, str, tuple)):
                v = ins.argval
                if isinstance(v, tuple):
                    continue
                if v not in consts and len(consts) < 30:
                    consts.append(v)
        return 'N=[%s] C=[%s]' % (','.join(names), ','.join(str(c)[:40] for c in consts))
    except Exception as e:
        return 'err %r' % (e,)

def _scan_cls(cls, keywords, label, max_methods=4):
    out = []
    for mn in dir(cls):
        if mn.startswith('__') and mn not in ('__init__',):
            continue
        try:
            f = getattr(cls, mn)
            co = getattr(f, '__code__', None)
            if co is None:
                continue
            raw = repr(co.co_names) + repr(co.co_consts)
            if any(k in raw for k in keywords):
                out.append('%s.%s: %s' % (label, mn, _code_info(co)[:1500]))
        except Exception:
            pass
    return out[:max_methods]

def _run(attempt):
    try:
        import sys
        done_parts = 0
        # 1. PlayerCityFacility & MapPlayerCityBase bytecode
        import gc
        cls_f = None
        cls_b = None
        for o in gc.get_objects():
            try:
                tn = type(o).__name__
                if tn == 'PlayerCityFacility' and cls_f is None:
                    cls_f = type(o)
                elif tn == 'MapPlayerCityBase' and cls_b is None:
                    cls_b = type(o)
            except Exception:
                pass
        if cls_f and not _DONE[0]:
            for s in _scan_cls(cls_f, ('modelIdx', 'facilityPlaceDict', 'city_param'), 'FAC', 3):
                _send(s)
            _DONE[0] = True
        if cls_b and not _DONE[1]:
            for s in _scan_cls(cls_b, ('_centerGrid', '_centerX', 'city_param', 'zeroIdxX'), 'CB', 4):
                _send(s)
            _DONE[1] = True

        # 2. Config modules related to model / city component / branch city / garrison
        mods = []
        for mn, m in list(sys.modules.items()):
            if not mn: continue
            if any(k in mn.lower() for k in ('branch_city_config', 'city_component_config', 'army_city', 'garrison', 'city_config', 'city_model')):
                mods.append((mn, m))
        _send('CFGMODS n=%d %s' % (len(mods), ','.join(m[0].split('.')[-1] for m in mods[:20])))
        for mn, m in mods[:10]:
            d = getattr(m, '__dict__', {})
            for k, v in d.items():
                if k.startswith('_') or not isinstance(v, dict) or len(v) == 0 or len(v) > 5000:
                    continue
                has108 = (108 in v or '108' in v)
                has112 = (112 in v or '112' in v)
                if has108 or has112:
                    e108 = v.get(108, v.get('108'))
                    e112 = v.get(112, v.get('112'))
                    _send('CT %s.%s len=%d 108=%s 112=%s' % (mn.split('.')[-1], k, len(v), str(e108)[:600], str(e112)[:600]))
    except Exception as e:
        _send('v8 ERR %r' % (e,))

def _loop(n):
    if n <= 0:
        return
    def _go():
        try:
            _run(n)
        except Exception:
            pass
        _loop(n - 1)
    _gz_threading.Timer(10.0, _go).start()

try:
    _send('v8 probe loaded')
    _loop(10)
except Exception as _e:
    _send('v8 boot err %r' % (_e,))
