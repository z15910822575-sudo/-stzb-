# -*- coding: utf-8 -*-
# 临时只读探针 v6：按空间范围扫描 4350159 附近所有 GPUModel 文件名分组与设施模型位置
import threading as _gz_threading

_GZ_SEQ = [0]
_GZ_LOCK = _gz_threading.Lock()
_GZ_DONE = [False]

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
            s.settimeout(5)
            s.connect((_CP_HOST, _CP_PORT))
            s.sendall(('GET ' + path + ' HTTP/1.0\r\nHost: ' + _CP_HOST + ':' + str(_CP_PORT) + '\r\nConnection: close\r\n\r\n').encode('utf-8'))
            s.recv(64)
        finally:
            s.close()
    except Exception:
        pass

def _get_vec(obj, depth=0):
    if obj is None or depth > 3:
        return None
    for pn in ('position', 'm_position', '_position', 'pos', 'm_pos', '_pos', 'local_position'):
        try:
            p = getattr(obj, pn, None)
            if p is not None and hasattr(p, 'x') and hasattr(p, 'z'):
                return (float(p.x), float(p.y), float(p.z))
        except Exception:
            pass
    for fn in ('getPosition', 'get_position'):
        try:
            f = getattr(obj, fn, None)
            if callable(f):
                p = f()
                if p is not None and hasattr(p, 'x'):
                    return (float(p.x), float(p.y), float(getattr(p, 'z', 0)))
        except Exception:
            pass
    try:
        d = getattr(obj, '__dict__', None)
        if isinstance(d, dict):
            for k, v in list(d.items()):
                kl = str(k).lower()
                if any(t in kl for t in ('space', 'trans', 'node', 'model', 'proxy', 'pos', 'obj')):
                    r = _get_vec(v, depth + 1)
                    if r is not None:
                        return r
    except Exception:
        pass
    return None

def _fn_of(o, depth=0):
    if o is None or depth > 2:
        return ''
    fn = getattr(o, '_filename', None)
    if isinstance(fn, str) and fn:
        return fn
    d = getattr(o, '__dict__', None)
    if isinstance(d, dict):
        for k, v in d.items():
            if isinstance(v, str) and ('.gim' in v or '.mesh' in v or '.model' in v):
                return v
            if k in ('_model', 'model', '_sharedobj', 'm_model') and v is not None:
                r = _fn_of(v, depth + 1)
                if r:
                    return r
    return ''

def _slots_info(o):
    out = []
    try:
        sl = getattr(type(o), '__slots__', ())
        if isinstance(sl, str):
            sl = (sl,)
        for s in sl:
            if s in ('__dict__', '__weakref__'):
                continue
            try:
                v = getattr(o, s)
            except Exception:
                continue
            if isinstance(v, (int, float, str)):
                out.append('%s=%s' % (s, v))
            else:
                p = _get_vec(v)
                fn = _fn_of(v)
                if p or fn:
                    out.append('%s:%s%s' % (s, fn.split('/')[-1][:30], ('@(%.0f,%.0f,%.0f)' % p) if p else ''))
    except Exception:
        pass
    return ' '.join(out[:12])

def _gz_run(attempt):
    try:
        import gc
        # Bounding box around (138880, 50560) ~ +-5 tiles
        X0, X1, Z0, Z1 = 137400.0, 140400.0, 49000.0, 52100.0
        groups = {}
        gpu_total = 0
        matched_gpu = []
        structs = []
        facil_infos = None
        for o in gc.get_objects():
            try:
                tn = type(o).__name__
                if tn == 'GPUModel':
                    gpu_total += 1
                    p = _get_vec(o)
                    if p and X0 <= p[0] <= X1 and Z0 <= p[2] <= Z1:
                        fn = _fn_of(o) or '?'
                        key = fn.split('/')[-1]
                        groups.setdefault(key, []).append((int(p[0]), int(p[1]), int(p[2])))
                elif tn in ('Structure', 'StaticStructure', 'ModelProxy', 'ModelProxyGroup') and tn != 'GPUModel':
                    p = _get_vec(o)
                    if p and X0 <= p[0] <= X1 and Z0 <= p[2] <= Z1:
                        fn = _fn_of(o)
                        structs.append('%s(%s)%s' % (tn, fn.split('/')[-1][:28], '@(%d,%d,%d)' % (int(p[0]), int(p[1]), int(p[2]))))
                elif tn == 'PlayerCityFacility':
                    fmi = getattr(o, 'facilityModelInfos', None)
                    if fmi and len(fmi) >= 20:
                        facil_infos = fmi
            except Exception:
                pass

        _gz_send('v6#%d GPU total=%d inBoxGroups=%d structsInBox=%d facil=%s' % (attempt, gpu_total, len(groups), len(structs), 'Y' if facil_infos else 'N'))
        if len(groups) < 5:
            return

        _GZ_DONE[0] = True
        # Print groups sorted by count desc, 2 groups per message
        items = sorted(groups.items(), key=lambda kv: -len(kv[1]))
        for i in range(0, min(len(items), 36), 3):
            part = []
            for k, poss in items[i:i+3]:
                xs = [p[0] for p in poss]; zs = [p[2] for p in poss]
                part.append('%s x%d pos0=%s bbox=[%d..%d, %d..%d]' % (k[:42], len(poss), poss[0], min(xs), max(xs), min(zs), max(zs)))
            _gz_send('GRP %s' % (' | '.join(part)[:1650]))

        if structs:
            for i in range(0, min(len(structs), 24), 6):
                _gz_send('ST %s' % ' | '.join(structs[i:i+6])[:1650])

        if facil_infos:
            keys = sorted(facil_infos.keys(), key=lambda x: str(x))
            _gz_send('FMI keys sample=%s' % ','.join(str(k) for k in keys[:20]))
            for k in keys[:4]:
                v = facil_infos[k]
                _gz_send('FI %s: %s' % (k, _slots_info(v)[:1650]))
        _gz_send('v6 DONE')
    except Exception as e:
        _gz_send('v6 ERR %r' % (e,))

def _gz_loop(n):
    if n <= 0 or _GZ_DONE[0]:
        return
    def _go():
        try:
            _gz_run(n)
        except Exception:
            pass
        _gz_loop(n - 1)
    _gz_threading.Timer(12.0, _go).start()

try:
    _gz_send('v6 probe loaded')
    _gz_loop(12)
except Exception as _e:
    _gz_send('v6 boot err %r' % (_e,))
