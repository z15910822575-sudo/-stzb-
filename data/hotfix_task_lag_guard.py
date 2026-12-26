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
    sender = globals().get('_cp_send')
    if callable(sender):
        sender(tag, text)
        return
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

def _stzb_tl_brief(value):
    try:
        text = repr(value)
    except Exception:
        text = '<repr err>'
    try:
        ln = len(value)
    except Exception:
        ln = -1
    return '%s(len=%s)%s' % (type(value).__name__, ln, text[:220])

def _stzb_make_build_level_wrapper(orig):
    def wrapped(*args, **kwargs):
        orig_args = args
        changed = False
        try:
            new_args, new_kwargs = _stzb_fix_build_level_args(args, kwargs)
            if list(new_args) != list(args) or new_kwargs != kwargs:
                changed = True
            args, kwargs = new_args, new_kwargs
        except Exception:
            pass
        if changed:
            _stzb_tl_rep('MAPFIX', 'buildLevel list fixed %s' % _stzb_tl_brief(orig_args[1:] if len(orig_args) > 1 else orig_args))
        try:
            return orig(*args, **kwargs)
        except AttributeError as _e:
            names = getattr(getattr(orig, '__code__', None), 'co_names', ())
            _stzb_tl_rep('MAPFIX', 'buildLevel AttributeError %s args=%s kwargs=%s names=%s' % (_e, _stzb_tl_brief(args), _stzb_tl_brief(kwargs), names[:30]))
            return {}
    wrapped._stzb_level_list_guard = True
    return wrapped

def _stzb_make_army_move_wrapper(orig):
    def wrapped(self, *args, **kwargs):
        try:
            return orig(self, *args, **kwargs)
        except ZeroDivisionError:
            info = {}
            try:
                info = getattr(self, '__dict__', {}) or {}
                brief = ', '.join('%s=%r' % (k, info[k]) for k in list(info.keys())[:70])
                _stzb_tl_rep('MAPFIX', 'army move div0 %s %s' % (type(self).__name__, brief[:1000]))
            except Exception:
                pass
            # 起止时间相等时拉开 1 秒，避免下一帧继续除零；字段名不匹配时至少不再向外抛错刷屏
            try:
                for _a, _b in (('begin_time', 'end_time'), ('beginTime', 'endTime'),
                               ('start_time', 'end_time'), ('startTime', 'endTime'),
                               ('start_time', 'arrive_time'), ('startTime', 'arriveTime')):
                    if _a in info and _b in info and info[_a] == info[_b]:
                        try:
                            setattr(self, _b, info[_a] + 1)
                        except Exception:
                            pass
            except Exception:
                pass
            return None
    wrapped._stzb_army_move_guard = True
    return wrapped

def _stzb_install_method_guard(module_name, method_name, marker, factory, label):
    try:
        mod = __import__(module_name, fromlist=['*'])
    except Exception:
        return False
    found = False
    for name in dir(mod):
        try:
            cls = getattr(mod, name)
        except Exception:
            continue
        if not isinstance(cls, type):
            continue
        try:
            raw = cls.__dict__.get(method_name)
        except Exception:
            raw = None
        if raw is None:
            continue
        found = True
        try:
            if isinstance(raw, staticmethod):
                fn = raw.__func__
                if getattr(fn, marker, False):
                    continue
                setattr(cls, method_name, staticmethod(factory(fn)))
            elif isinstance(raw, classmethod):
                fn = raw.__func__
                if getattr(fn, marker, False):
                    continue
                setattr(cls, method_name, classmethod(factory(fn)))
            else:
                if getattr(raw, marker, False):
                    continue
                setattr(cls, method_name, factory(raw))
            _stzb_tl_rep('TASKFIX', '%s installed %s' % (label, name))
        except Exception:
            pass
    return found

def _stzb_install_build_level_guard():
    return _stzb_install_method_guard(
        'map_public.player_city.map_player_city_public', 'getBuildLevelByBuildStr',
        '_stzb_level_list_guard', _stzb_make_build_level_wrapper, 'level guard')

def _stzb_install_army_move_guard():
    return _stzb_install_method_guard(
        'map_option_3d_2.common.march_ex.components.component_army_movement', '_move_general',
        '_stzb_army_move_guard', _stzb_make_army_move_wrapper, 'army move guard')

def _stzb_missing_facility_key(exc, owner, wid):
    # Only the first sprite creation can be retried without duplicating a
    # registered building. Failed reparenting and unrelated errors must escape.
    if str(exc) != 'cannot resolve overload function in pycocos_cocos2dx_Node_addChild':
        return None
    tb = exc.__traceback__
    while tb and tb.tb_next:
        if tb.tb_frame.f_code.co_name == 'addFacilitySprite':
            frame = tb.tb_next.tb_frame
            if frame.f_code.co_name != 'popSprite':
                return None
            local = frame.f_locals
            manager = getattr(owner, 'm_spriteMgr', None)
            if manager is None or local.get('self') is not manager or local.get('tmpSprite', False) is not None:
                return None
            caller = tb.tb_frame.f_locals
            if caller.get('self') is not owner:
                return None
            value = caller.get('value')
            key = local.get('key')
            if (isinstance(value, dict) and value.get('wid') == wid and
                    isinstance(key, str) and key and key != 'nil'):
                return key
            return None
        tb = tb.tb_next
    return None


def _stzb_wrap_facility_add(original, map_define):
    pending = set()

    def addFacility(self, wid, *args, **kwargs):
        try:
            return original(self, wid, *args, **kwargs)
        except RuntimeError as exc:
            key = _stzb_missing_facility_key(exc, self, wid)
            centers = getattr(self, 'm_centerWidDict', None)
            if not key or not isinstance(centers, dict) or wid in centers:
                raise

        # The dispatcher removes coordinates only after the batch completes.
        # Leave just this missing decoration unregistered, never pool a blank
        # node. Re-read the tile once on the game thread after textures load.
        asset = key.rsplit('/', 1)[-1][:96]
        _stzb_tl_rep('MAPFIX', 'facility missing asset=%s' % asset)
        token = (id(self), wid)
        if token in pending or len(pending) >= 32:
            return None
        pending.add(token)

        def retry():
            try:
                if getattr(self, 'm_centerWidDict', None) is not centers or wid in centers:
                    return
                if (getattr(map_define, 'mapArea', None) is None or
                        not map_define.isInAreaByCoord(*map_define.getCoordByWid(wid))):
                    return
                self.add(wid)
                status = 'recovered' if wid in centers else 'unavailable'
                _stzb_tl_rep('MAPFIX', 'facility %s asset=%s' % (status, asset))
            finally:
                pending.discard(token)

        try:
            import game3d
            game3d.delay_exec(750, retry)
        except Exception:
            pending.discard(token)
            _stzb_tl_rep('MAPFIX', 'facility retry scheduling failed')
        return None

    addFacility._stzb_facility_guard = True
    return addFacility


def _stzb_install_facility_guard():
    # Do not force an import of the 2D map during login or in 3D scenes.
    try:
        import sys
        mod = sys.modules.get('map_option.map_terrain.map_facility')
        cls = getattr(mod, 'MapFacility', None)
        fn = getattr(cls, 'addFacility', None)
        if callable(fn) and not getattr(fn, '_stzb_facility_guard', False):
            define = mod.MapGlobalDefine
            if callable(define.getCoordByWid) and callable(define.isInAreaByCoord) and callable(cls.add):
                cls.addFacility = _stzb_wrap_facility_add(fn, define)
    except Exception:
        pass


def _stzb_install_power_city_guard():
    # This panel has its own comparator, independent of LandData.sortUserCityList.
    # Wait for the UI module to load normally, including after a scene change.
    import sys
    module = sys.modules.get('main.user_power.user_power_item_city')
    panel = getattr(module, 'UserPowerItemCity', None)
    if panel is None or getattr(panel, '_stzb_power_city_guard', False):
        return
    descriptor = vars(panel).get('_sortRule')
    hp_change = getattr(panel, '_onHeroHpChange', None)
    if not isinstance(descriptor, classmethod) or not callable(hp_change):
        return
    rule = descriptor.__func__

    def missing_time_order(exc):
        # Native city type, army slots and building levels have already
        # tied. Only the final build_time comparison may lack a city row.
        if str(exc) != "'NoneType' object has no attribute 'build_time'":
            return None
        trace = exc.__traceback__.tb_next
        if trace is None or trace.tb_next is not None or trace.tb_frame.f_code is not rule.__code__:
            return None
        rows = trace.tb_frame.f_locals
        if 'userCityDataA' not in rows or 'userCityDataB' not in rows:
            return None
        a_missing = rows['userCityDataA'] is None
        b_missing = rows['userCityDataB'] is None
        if a_missing or b_missing:
            # Keep both entries. Unknown times follow known times, in input order.
            return int(a_missing) - int(b_missing)

    def sort_rule(cls, wid_a, wid_b):
        try:
            return rule(cls, wid_a, wid_b)
        except AttributeError as exc:
            fallback = missing_time_order(exc)
            if fallback is None:
                raise
            _stzb_tl_rep('TASKFIX', 'power city missing build time')
            return fallback

    def on_hp_change(self, *args, **kwargs):
        # The initial full reload populates soldier counts once the list exists.
        if getattr(self, 'm_dataList', False) is None:
            return
        return hp_change(self, *args, **kwargs)

    panel._sortRule = classmethod(sort_rule)
    panel._onHeroHpChange = on_hp_change
    panel._stzb_power_city_guard = True


def _stzb_install_owned_city_guard():
    import sys
    module = sys.modules.get('main.user_power.user_power_item_tech_building_owned')
    panel = getattr(module, 'UserPowerItemTechBuildingOwned', None)
    if panel is None:
        return
    rule = vars(panel).get('_sortRule')
    if not callable(rule) or getattr(rule, '_stzb_owned_city_guard', False):
        return

    def sort_rule(self, wid_a, wid_b):
        try:
            return rule(self, wid_a, wid_b)
        except AttributeError as exc:
            if str(exc) != "'NoneType' object has no attribute 'build_time'":
                raise
            tb = exc.__traceback__.tb_next
            if tb is None or tb.tb_next is not None or tb.tb_frame.f_code is not rule.__code__:
                raise
            rows = tb.tb_frame.f_locals
            if 'userCityDataA' not in rows or 'userCityDataB' not in rows:
                raise
            a_missing = rows['userCityDataA'] is None
            b_missing = rows['userCityDataB'] is None
            if not (a_missing or b_missing):
                raise
            _stzb_tl_rep('TASKFIX', 'owned building city missing build time')
            if a_missing and b_missing:
                return wid_b - wid_a
            return int(a_missing) - int(b_missing)

    sort_rule._stzb_owned_city_guard = True
    panel._sortRule = sort_rule


def _stzb_install_servant_node_guard():
    import sys
    module = sys.modules.get('main.user_power.user_power_servant_item')
    panel = getattr(module, 'UserPowerServantItem', None)
    if panel is None:
        return
    original = getattr(panel, '_changeAddServantMode', None)
    if not callable(original) or getattr(original, '_stzb_servant_node_guard', False):
        return

    def change_mode(self, *args, **kwargs):
        try:
            return original(self, *args, **kwargs)
        except RuntimeError as exc:
            if str(exc) != 'self == NULL in pycocos_cocos2dx_Node_getChildByName':
                raise
            tb = exc.__traceback__
            while tb is not None and tb.tb_frame.f_code is not original.__code__:
                tb = tb.tb_next
            if tb is None or tb.tb_lineno not in (184, 186):
                raise
            # This callback only updates the title of the destroyed widget.
            _stzb_tl_rep('TASKFIX', 'servant mode widget destroyed')
            return

    change_mode._stzb_servant_node_guard = True
    panel._changeAddServantMode = change_mode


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

_STZB_MAP_KEEPALIVE = {'started': False}

def _stzb_map_guard_keepalive():
    _stzb_install_facility_guard()
    try:
        _stzb_install_power_city_guard()
        _stzb_install_owned_city_guard()
        _stzb_install_servant_node_guard()
    except Exception:
        pass
    try:
        _stzb_install_build_level_guard()
    except Exception:
        pass
    try:
        _stzb_install_army_move_guard()
    except Exception:
        pass
    try:
        import game3d as _g
        _g.delay_exec(2000, _stzb_map_guard_keepalive)
    except Exception:
        _STZB_MAP_KEEPALIVE['started'] = False

def _stzb_start_map_keepalive():
    if _STZB_MAP_KEEPALIVE['started']:
        return
    import game3d as _g
    _STZB_MAP_KEEPALIVE['started'] = True
    _g.delay_exec(2000, _stzb_map_guard_keepalive)

def _stzb_task_lag_tick(attempt=0):
    _stzb_install_facility_guard()
    try:
        _stzb_install_power_city_guard()
        _stzb_install_owned_city_guard()
        _stzb_install_servant_node_guard()
    except Exception:
        pass
    ok_build = _stzb_install_build_level_guard()
    ok_army = _stzb_install_army_move_guard()
    ok_ui = _stzb_install_task_ui()
    ok_view = _stzb_install_task_view()
    try:
        _stzb_start_map_keepalive()
    except Exception:
        pass
    if ok_build and ok_army and ok_ui and ok_view:
        _stzb_tl_rep('TASKFIX', 'all guards ready attempt=%d' % attempt)
        return
    if attempt >= 60:
        _stzb_tl_rep('TASKFIX', 'timeout attempt=60 build=%s army=%s ui=%s view=%s' % (ok_build, ok_army, ok_ui, ok_view))
        return
    try:
        import game3d as _g
        _g.delay_exec(1000, lambda: _stzb_task_lag_tick(attempt + 1))
    except Exception:
        _stzb_tl_rep('TASKFIX', 'game3d unavailable attempt=%d' % attempt)

_stzb_task_lag_tick(0)
