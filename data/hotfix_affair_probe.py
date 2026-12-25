# -*- coding: utf-8 -*-
# 巡察探针 v12：反汇编关键函数 + dump 巡察配表
import sys as _stzb_af_sys
import time as _stzb_af_time
import threading as _stzb_af_threading

_stzb_af_lock = _stzb_af_threading.Lock()
_stzb_af_q = []
_stzb_af_seen = {}
_stzb_af_done = [False]


def _stzb_af_rep(text):
    try:
        _cp_send('AF12', text)
        return
    except Exception:
        pass
    try:
        _stzb_report('AF12', text)
    except Exception:
        pass


def _stzb_af_push(text):
    s = str(text)
    while s:
        with _stzb_af_lock:
            _stzb_af_q.append(s[:190])
        s = s[190:]


def _stzb_af_pushpack(prefix, lines):
    buf = ''
    for ln in lines:
        s = str(ln)
        if len(s) > 170:
            s = s[:170]
        if len(buf) + len(s) + 1 > 180:
            if buf:
                _stzb_af_push(prefix + buf)
            buf = s
        else:
            buf = (buf + ';' + s) if buf else s
    if buf:
        _stzb_af_push(prefix + buf)


def _stzb_af_worker():
    while True:
        try:
            with _stzb_af_lock:
                t = _stzb_af_q.pop(0) if _stzb_af_q else None
            if t is not None:
                _stzb_af_rep(t)
                _stzb_af_time.sleep(0.12)
            else:
                _stzb_af_time.sleep(0.3)
        except Exception:
            _stzb_af_time.sleep(0.5)


def _stzb_af_dis(mn, cls, fn):
    try:
        import dis as _dis
        m = _stzb_af_sys.modules.get(mn)
        if m is None:
            return
        obj = vars(m).get(cls)
        if obj is None:
            return
        v = vars(obj).get(fn)
        code = getattr(getattr(v, '__func__', v), '__code__', None)
        if code is None:
            return
        key = 'D:' + cls + '.' + fn
        if key in _stzb_af_seen:
            return
        _stzb_af_seen[key] = 1
        lines = []
        for i, ins in enumerate(_dis.get_instructions(code)):
            a = ins.argrepr
            if len(a) > 60:
                a = a[:60]
            lines.append('%d %s %s' % (i, ins.opname.replace('LOAD_', 'L').replace('STORE_', 'S'), a))
        _stzb_af_push('D|' + cls + '.' + fn + '|vars=' + ','.join(code.co_varnames)[:120])
        _stzb_af_pushpack('D|' + cls + '.' + fn + '|', lines)
    except Exception as e:
        _stzb_af_push('D|ERR ' + repr(e)[:120])


def _stzb_af_cfg():
    try:
        import json as _json
        m = _stzb_af_sys.modules.get('map_option_3d_2.options.map_patrol')
        CfgData = getattr(m, 'CfgData')
        for fn in ('getTbCfgDailyTaskLevel', 'getTbCfgDailyTask', 'getTbCfgDailyTaskReward'):
            try:
                data = getattr(CfgData, fn)()
                n = 0
                if isinstance(data, dict):
                    for k, v in data.items():
                        _stzb_af_push('C|%s|%s=%s' % (fn.replace('getTbCfgDailyTask', 'T'), k, str(v)[:110]))
                        n += 1
                        if n >= 30:
                            break
                else:
                    _stzb_af_push('C|%s|type=%s len=%s sample=%s' % (fn, type(data).__name__, len(data) if hasattr(data, '__len__') else '?', str(data)[:100]))
            except Exception as e:
                _stzb_af_push('C|%s|ERR %s' % (fn, repr(e)[:90]))
    except Exception as e:
        _stzb_af_push('C|ERR ' + repr(e)[:120])


def _stzb_af_scan():
    if _stzb_af_done[0]:
        return
    _stzb_af_done[0] = True
    _stzb_af_push('S|scan start')
    mn = 'map_option_3d_2.options.map_patrol'
    for cls, fn in (('MapPatrol', '_on_patrol_packet_end'), ('MapPatrol', '_trigger_event'),
                    ('PatrolCamera', '_on_action_1_end'), ('PatrolDataManager', 'onGetReward'),
                    ('PatrolDataManager', 'checkGetRewardCondition'), ('PatrolDataManager', 'getPatrolEventByWid'),
                    ('PatrolDataManager', 'isPatrolEventQTE'), ('MapPatrol', '_add_patrol_model'),
                    ('MapPatrol', '_is_event_or_qte'), ('MapPatrol', '_get_patrol_res_type')):
        _stzb_af_dis(mn, cls, fn)
    _stzb_af_cfg()
    _stzb_af_push('S|scan done')


def _stzb_af_wait(n=0):
    if _stzb_af_sys.modules.get('map_option_3d_2.options.map_patrol') is not None:
        try:
            _stzb_af_scan()
        except Exception as e:
            _stzb_af_push('S|ERR ' + repr(e)[:120])
        return
    if n < 240:
        t = _stzb_af_threading.Timer(4.0, _stzb_af_wait, args=(n + 1,))
        t.daemon = True
        t.start()


try:
    _stzb_af_threading.Thread(target=_stzb_af_worker).start()
    t = _stzb_af_threading.Timer(6.0, _stzb_af_wait)
    t.daemon = True
    t.start()
    _stzb_af_push('S|probe v12 loaded')
except Exception:
    pass
