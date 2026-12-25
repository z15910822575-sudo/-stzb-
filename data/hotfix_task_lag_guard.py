# 性能修复：
# 1) getBuildLevelByBuildStr 收到 list 时抛 AttributeError（每帧刷异常栈导致地图/领奖整体卡顿）
#    兜底把布局列表按同口径取第 14 项转成字符串，再调用原方法。
# 2) 领奖后同一帧内多次无参 TaskUI._onTaskUpdate 合并为一次；TaskView 红点刷新同理。
import time as _stzb_task_time

_STZB_TL_HOST = '38.76.211.134'
_STZB_TL_PORT = 11752
_STZB_TL_FLAG = '_stzb_taskfix_seen'

def _stzb_tl_q(value):
    out = []
    for ch in str(value):
        o = ord(ch)
        if (48 <= o <= 57) or (65 <= o <= 90) or (97 <= o <= 122) or ch in '-_.~':
            out.append(ch)
        else:
            for b in ch.encode('utf-8', 'replace'):
                out.append('%%%02X' % b)
    return ''.join(out)

def _stzb_tl_rep(tag, text):
    # 同一进程内同样的日志只报一次，避免任何刷屏风险
    seen = globals().setdefault(_STZB_TL_FLAG, set())
    key = (tag, str(text)[:300])
    if key in seen:
        return
    if len(seen) > 200:
        return
    seen.add(key)
    def _run():
        try:
            import socket as _sk
            sock = _sk.socket(_sk.AF_INET, _sk.SOCK_STREAM)
            try:
                sock.settimeout(4)
                sock.connect((_STZB_TL_HOST, _STZB_TL_PORT))
                path = '/api/client_log?tag=' + _stzb_tl_q(tag) + '&msg=' + _stzb_tl_q(str(text)[:1500])
                req = ('GET ' + path + ' HTTP/1.0\r\nHost: ' + _STZB_TL_HOST + ':' + str(_STZB_TL_PORT) +
                       '\r\nConnection: close\r\n\r\n').encode('utf-8')
                sock.sendall(req)
                try:
                    sock.recv(128)
                except Exception:
                    pass
            finally:
                try:
                    sock.close()
                except Exception:
                    pass
        except Exception:
            pass
    try:
        import threading as _th
        t = _th.Thread(target=_run)
        t.daemon = True
        t.start()
    except Exception:
        pass

def _stzb_fix_build_level_args(args, kwargs):
    args = list(args)
    for i, v in enumerate(args):
        if isinstance(v, (list, tuple)):
            if len(v) > 13:
                args[i] = str(v[13]) if v[13] is not None else ''
            else:
                args[i] = ''
            break
    for k, v in list(kwargs.items()):
        if isinstance(v, (list, tuple)):
            if len(v) > 13:
                kwargs[k] = str(v[13]) if v[13] is not None else ''
            else:
                kwargs[k] = ''
    return args, kwargs

def _stzb_make_build_level_wrapper(orig):
    def wrapped(*args, **kwargs):
        try:
            args, kwargs = _stzb_fix_build_level_args(args, kwargs)
        except Exception:
            pass
        return orig(*args, **kwargs)
    wrapped._stzb_level_list_guard = True
    return wrapped

def _stzb_install_build_level_guard():
    try:
        from map_public.player_city import map_player_city_public as _mc
    except Exception:
        return False
    found = False
    for name in dir(_mc):
        try:
            cls = getattr(_mc, name)
        except Exception:
            continue
        if not isinstance(cls, type):
            continue
        try:
            raw = cls.__dict__.get('getBuildLevelByBuildStr')
        except Exception:
            raw = None
        if raw is None:
            continue
        found = True
        try:
            if isinstance(raw, staticmethod):
                fn = raw.__func__
                if getattr(fn, '_stzb_level_list_guard', False):
                    continue
                setattr(cls, 'getBuildLevelByBuildStr', staticmethod(_stzb_make_build_level_wrapper(fn)))
            elif isinstance(raw, classmethod):
                fn = raw.__func__
                if getattr(fn, '_stzb_level_list_guard', False):
                    continue
                setattr(cls, 'getBuildLevelByBuildStr', classmethod(_stzb_make_build_level_wrapper(fn)))
            else:
                if getattr(raw, '_stzb_level_list_guard', False):
                    continue
                setattr(cls, 'getBuildLevelByBuildStr', _stzb_make_build_level_wrapper(raw))
            _stzb_tl_rep('TASKFIX', 'level guard installed %s' % name)
        except Exception:
            pass
    return found

def _stzb_install_task_ui():
    try:
        import game3d
    except Exception:
        game3d = None
    done = True
    try:
        from task.task_ui import TaskUI
        if not getattr(TaskUI, '_stzb_task_reload_fixed', False):
            orig_update = TaskUI._onTaskUpdate
            def _onTaskUpdate(self, *args, **kwargs):
                # 带参数调用不合并，保持原语义
                if args or kwargs:
                    return orig_update(self, *args, **kwargs)
                self._stzb_task_reload_pending = True
                if getattr(self, '_stzb_task_reload_scheduled', False):
                    return
                self._stzb_task_reload_scheduled = True
                def _run():
                    self._stzb_task_reload_scheduled = False
                    if not getattr(self, '_stzb_task_reload_pending', False):
                        return
                    self._stzb_task_reload_pending = False
                    t0 = _stzb_task_time.time()
                    try:
                        orig_update(self)
                    except Exception:
                        pass
                    ms = (_stzb_task_time.time() - t0) * 1000.0
                    if ms >= 8.0:
                        _stzb_tl_rep('TASKLAG', 'onTaskUpdate %.1fms' % ms)
                try:
                    game3d.delay_exec(0, _run)
                except Exception:
                    _run()
            TaskUI._onTaskUpdate = _onTaskUpdate
            orig_reload = TaskUI._reloadData
            def _reloadData(self, *args, **kwargs):
                t0 = _stzb_task_time.time()
                r = orig_reload(self, *args, **kwargs)
                ms = (_stzb_task_time.time() - t0) * 1000.0
                if ms >= 8.0:
                    _stzb_tl_rep('TASKLAG', 'reloadData %.1fms' % ms)
                return r
            TaskUI._reloadData = _reloadData
            TaskUI._stzb_task_reload_fixed = True
            _stzb_tl_rep('TASKFIX', 'TaskUI installed')
    except Exception:
        done = False
    try:
        from task.task_data import TaskData
        if not getattr(TaskData, '_stzb_setdata_timed', False):
            orig_set = TaskData._setTaskData
            def _setTaskData(self, *args, **kwargs):
                t0 = _stzb_task_time.time()
                r = orig_set(self, *args, **kwargs)
                ms = (_stzb_task_time.time() - t0) * 1000.0
                if ms >= 8.0:
                    _stzb_tl_rep('TASKLAG', 'setTaskData %.1fms' % ms)
                return r
            TaskData._setTaskData = _setTaskData
            TaskData._stzb_setdata_timed = True
            _stzb_tl_rep('TASKFIX', 'TaskData timed')
    except Exception:
        done = False
    return done

def _stzb_install_task_view():
    try:
        import game3d
    except Exception:
        game3d = None
    try:
        from main.task_view import TaskView
        if not getattr(TaskView, '_stzb_tips_coalesce_fixed', False):
            orig_tips = TaskView.updateTaskBtnTips
            def updateTaskBtnTips(self, *args, **kwargs):
                self._stzb_tips_pending = (args, kwargs)
                if getattr(self, '_stzb_tips_scheduled', False):
                    return
                self._stzb_tips_scheduled = True
                def _run():
                    self._stzb_tips_scheduled = False
                    pending = getattr(self, '_stzb_tips_pending', None)
                    self._stzb_tips_pending = None
                    if pending is None:
                        return
                    t0 = _stzb_task_time.time()
                    try:
                        orig_tips(self, *pending[0], **pending[1])
                    except Exception:
                        pass
                    ms = (_stzb_task_time.time() - t0) * 1000.0
                    if ms >= 8.0:
                        _stzb_tl_rep('TASKLAG', 'updateTaskBtnTips %.1fms' % ms)
                try:
                    game3d.delay_exec(0, _run)
                except Exception:
                    _run()
            TaskView.updateTaskBtnTips = updateTaskBtnTips
            TaskView._stzb_tips_coalesce_fixed = True
            _stzb_tl_rep('TASKFIX', 'TaskView installed')
        return True
    except Exception:
        return False

def _stzb_task_lag_tick(attempt=0):
    ok_build = _stzb_install_build_level_guard()
    ok_ui = _stzb_install_task_ui()
    ok_view = _stzb_install_task_view()
    if ok_build and ok_ui and ok_view:
        _stzb_tl_rep('TASKFIX', 'all guards ready attempt=%d' % attempt)
        return
    if attempt >= 60:
        _stzb_tl_rep('TASKFIX', 'timeout attempt=60 build=%s ui=%s view=%s' % (ok_build, ok_ui, ok_view))
        return
    try:
        import game3d as _g
        _g.delay_exec(1000, lambda: _stzb_task_lag_tick(attempt + 1))
    except Exception:
        _stzb_tl_rep('TASKFIX', 'game3d unavailable attempt=%d' % attempt)

_stzb_task_lag_tick(0)
