# -*- coding: utf-8 -*-
# 临时只读探针：排查戍城（city_type=29）3D 模型重复，只读取 Python 对象与配置字典并回传日志。
import sys as _gz_sys
import threading as _gz_threading

_GZ_SEQ = [0]
_GZ_SEQ_LOCK = _gz_threading.Lock()

def _gz_send(msg):
    try:
        with _GZ_SEQ_LOCK:
            _GZ_SEQ[0] += 1
            seq = _GZ_SEQ[0]
        body = ('%03d %s' % (seq, str(msg)))[:1750]
        path = ('/api/client_log?tag=' + _cp_q('GZP') + '&msg=' + _cp_q(body))
        import socket as _sk
        s = _sk.socket(_sk.AF_INET, _sk.SOCK_STREAM)
        try:
            s.settimeout(6)
            s.connect((_CP_HOST, _CP_PORT))
            req = ('GET ' + path + ' HTTP/1.0\r\nHost: ' + _CP_HOST + ':' + str(_CP_PORT) +
                   '\r\nConnection: close\r\n\r\n').encode('utf-8')
            s.sendall(req)
            s.recv(64)
        finally:
            s.close()
    except Exception:
        pass

def _gz_short(v, depth=0):
    try:
        if v is None or isinstance(v, (int, float, bool)):
            return repr(v)
        if isinstance(v, str):
            return repr(v[:100])
        if isinstance(v, (list, tuple)):
            head = ','.join(_gz_short(x, depth + 1) for x in list(v)[:10])
            return '%s[%d](%s)' % (type(v).__name__, len(v), head)
        if isinstance(v, dict):
            items = list(v.items())[:16]
            body = ','.join('%s:%s' % (_gz_short(k, depth + 1), _gz_short(val, depth + 1)) for k, val in items)
            return 'dict[%d]{%s}' % (len(v), body)
        return '<%s>' % type(v).__name__
    except Exception:
        return '?'

def _gz_near(w):
    try:
        w = int(w)
        x, y = w // 10000, w % 10000
        return 432 <= x <= 438 and 156 <= y <= 162
    except Exception:
        return False

def _gz_probe_run(round_idx):
    try:
        mods = [k for k in list(_gz_sys.modules.keys()) if k and ('map3d_2' in k or 'build_scene' in k)]
        if round_idx == 1:
            for i in range(0, min(len(mods), 90), 15):
                _gz_send('mods: ' + ','.join(mods[i:i+15]))
        cm = _gz_sys.modules.get('map3d_2.config.map3d_terrain_building_config')
        if cm is not None:
            for attr in dir(cm):
                if attr.startswith('_'):
                    continue
                try:
                    v = getattr(cm, attr)
                except Exception:
                    continue
                if isinstance(v, dict) and v:
                    keys = list(v.keys())[:8]
                    interesting = {k: _gz_short(v.get(k)) for k in (1, 3, 5, 29, 63, 64, 108, 112, '1', '29', '108', '112') if k in v}
                    _gz_send('cm.%s len=%d keys=%s pick=%s' % (attr, len(v), _gz_short(keys), _gz_short(interesting)))

        import gc
        classes_seen = {}
        matched = 0
        for o in gc.get_objects():
            try:
                tp = type(o)
                mod = getattr(tp, '__module__', '') or ''
                if not (mod.startswith('map3d_2') or mod.startswith('build_scene')):
                    continue
                cname = tp.__name__
                d = getattr(o, '__dict__', None)
                if not isinstance(d, dict):
                    continue
                classes_seen[mod.split('.')[-1] + '.' + cname] = classes_seen.get(mod.split('.')[-1] + '.' + cname, 0) + 1
                wid = None
                for k in ('m_wid', 'wid', 'm_city_wid', 'city_wid', '_wid'):
                    if isinstance(d.get(k), int):
                        wid = d[k]; break
                if wid is None:
                    for k in ('data', 'm_data', 'instance_data', 'm_instance_data', 'info', 'm_info', 'row'):
                        sd = getattr(d.get(k), '__dict__', None)
                        if isinstance(sd, dict):
                            for sk in ('m_wid', 'wid', 'city_wid', '_wid'):
                                if isinstance(sd.get(sk), int):
                                    wid = sd[sk]; break
                        if wid is not None:
                            break
                if wid is None or not _gz_near(wid) or matched >= 20:
                    continue
                ik = {}
                for k, val in d.items():
                    kl = k.lower()
                    if any(t in kl for t in ('wid', 'type', 'param', 'pos', 'model', 'facade', 'city', 'belong', 'res_id', 'config', 'resid', 'prefab', 'root', 'name', 'key')):
                        if len(ik) < 16:
                            ik[k] = _gz_short(val)
                _gz_send('OBJ %s.%s id=%x wid=%s attrs=%s' % (mod.split('.')[-1], cname, id(o), wid, _gz_short(ik)))
                matched += 1
            except Exception:
                continue
        top = sorted(classes_seen.items(), key=lambda kv: -kv[1])[:40]
        for i in range(0, len(top), 8):
            _gz_send('classes: ' + ', '.join('%s=%s' % (k, v) for k, v in top[i:i+8]))
        _gz_send('round %d done matched=%d' % (round_idx, matched))
    except Exception as e:
        _gz_send('probe ERR %r' % (e,))

def _gz_probe_schedule(delays):
    if not delays:
        return
    delay = delays[0]
    rest = delays[1:]
    def _run():
        _gz_probe_run(len(delays))
        _gz_probe_schedule(rest)
    _gz_threading.Timer(delay, _run).start()

try:
    _gz_send('probe hotfix loaded')
    _gz_probe_schedule([8, 15, 20])
except Exception as _gz_e:
    _gz_send('boot ERR %r' % (_gz_e,))
