# -*- coding: utf-8 -*-
"""客户端异常兜底合集（2026-12-26）。

处理客户端日志里的几类高频异常，均只在原逻辑抛异常时兜底，不影响正常路径：
1. SkillRecommendData：GET_ARMY_RECOMMEND_SKILL_LIST 返回空列表导致
   requestEarlyRecommendData 回调/ getHeroData 下标越界；
2. CardOperateActivityTransferJianglingView._contineCheck：回包为空时 packet[0] 越界；
3. ExerciseData / ResBaseHelper：Tb_user_exercise 未下发时按 userID 取行 KeyError；
4. ArmyGuardModule：守军 army_id 不在客户端 tb_cfg_army 时 _get_soldier_type 返回 None，
   create_army 随后 len(None) 崩；
5. ReportDetailBoard._setHeroExpInfo：战报武将配置缺失时访问 None.exp。
"""
import builtins
import sys

_STZB_CE_SEEN = set()


def _stzb_ce_log(key, msg):
    try:
        if key in _STZB_CE_SEEN:
            return
        _STZB_CE_SEEN.add(key)
        print('[STZB] ' + msg)
    except Exception:
        pass


def _stzb_ce_wrap_fallback(cls, name, fallback):
    if cls is None:
        return False
    flag = '_stzb_ce_wrapped_' + name
    if getattr(cls, flag, False):
        return True
    orig = getattr(cls, name, None)
    if orig is None:
        return False

    def wrapped(self, *args, **kwargs):
        try:
            return orig(self, *args, **kwargs)
        except Exception as exc:
            _stzb_ce_log(cls.__name__ + '.' + name,
                         '%s.%s fallback: %r' % (cls.__name__, name, exc))
            try:
                return fallback() if callable(fallback) else fallback
            except Exception:
                return None

    setattr(cls, name, wrapped)
    setattr(cls, flag, True)
    return True


def _stzb_ce_patch_skill(mod):
    cls = getattr(mod, 'SkillRecommendData', None)
    if cls is None or getattr(cls, '_stzb_ce_skill_done', False):
        return False
    _stzb_ce_wrap_fallback(cls, 'getHeroData', list)

    def requestEarlyRecommendData(self, heroId, heroIdList, onReturnCb=None):
        strKey = str(heroId) + '_' + '_'.join(str(x) for x in heroIdList)

        def __onReturnCb(package):
            try:
                if not isinstance(package, list) or not package or not isinstance(package[0], dict):
                    package = [[{'rec': []}]]
                elif 'rec' not in package[0]:
                    package[0]['rec'] = []
                self.m_earlyRecommendDataDict[strKey] = package
            except Exception as exc:
                _stzb_ce_log('skill.early_cb', 'SkillRecommendData early cb store: %r' % (exc,))
            try:
                print('>>>requestEarlyRecommendData  strKey: ' + strKey +
                      'result:' + str(package[0]['rec']))
            except Exception:
                pass
            try:
                if onReturnCb:
                    onReturnCb()
            except Exception as exc:
                _stzb_ce_log('skill.early_user_cb', 'SkillRecommendData early user cb: %r' % (exc,))

        try:
            from core_framework.network.net_mgr import NetMgr
            from network.net_command_def import NetCommandDef
            NetMgr.getInstance().send(NetCommandDef.GET_ARMY_RECOMMEND_SKILL_LIST,
                                      [heroId, heroIdList, 2], __onReturnCb)
        except Exception as exc:
            _stzb_ce_log('skill.early_req', 'SkillRecommendData early request: %r' % (exc,))
            __onReturnCb([[{'rec': []}]])

    cls.requestEarlyRecommendData = requestEarlyRecommendData
    cls._stzb_ce_skill_done = True
    return True


def _stzb_ce_patch_transfer(mod):
    cls = getattr(mod, 'CardOperateActivityTransferJianglingView', None)
    if cls is None or getattr(cls, '_stzb_ce_transfer_done', False):
        return False
    g = getattr(mod, '__dict__', {})

    def _contineCheck(self, heroUid, callbackWhenSuccess):
        def _callback():
            try:
                super(cls, self)._contineCheck(heroUid, callbackWhenSuccess)
            except Exception as exc:
                _stzb_ce_log('transfer.super', 'TransferJiangling super contineCheck: %r' % (exc,))

        def _call_back(packet):
            try:
                if not isinstance(packet, (list, tuple)) or len(packet) < 2:
                    _stzb_ce_log('transfer.empty', 'TransferJiangling empty packet: %r' % (packet,))
                    return
                self.m_heroUidToJiangLingNum[heroUid] = packet[1]
                if packet[0]:
                    tips = g.get('ErrorTipsUI')
                    if tips is not None:
                        tips.showErrorTip(3592, callback=_callback)
                        return
                _callback()
            except Exception as exc:
                _stzb_ce_log('transfer.cb', 'TransferJiangling callback: %r' % (exc,))

        try:
            cmd = g.get('NetCommandDef')
            self.send(cmd.ADVANCE_JIANGLING_HERO_CONTAIN_NORMAL_COST, [heroUid], _call_back)
        except Exception as exc:
            _stzb_ce_log('transfer.req', 'TransferJiangling request: %r' % (exc,))

    cls._contineCheck = _contineCheck
    cls._stzb_ce_transfer_done = True
    return True


def _stzb_ce_patch_exercise(mod):
    cls = getattr(mod, 'ExerciseData', None)
    if cls is None or getattr(cls, '_stzb_ce_exercise_done', False):
        return False
    _stzb_ce_wrap_fallback(cls, 'getExerciseId', 0)
    _stzb_ce_wrap_fallback(cls, 'getExerciseInfo', None)
    _stzb_ce_wrap_fallback(cls, 'getExerciseName', '')
    cls._stzb_ce_exercise_done = True
    return True


def _stzb_ce_patch_res_tips(mod):
    cls = getattr(mod, 'ResBaseHelper', None)
    if cls is None or getattr(cls, '_stzb_ce_res_tips_done', False):
        return False
    _stzb_ce_wrap_fallback(cls, 'getExerciseCount', 0)
    cls._stzb_ce_res_tips_done = True
    return True


def _stzb_ce_patch_army_guard(mod):
    cls = getattr(mod, 'ArmyGuardModule', None)
    if cls is None or getattr(cls, '_stzb_ce_army_done', False):
        return False
    orig_type = getattr(cls, '_get_soldier_type', None)
    if orig_type is not None:
        def _get_soldier_type(self, army_id, *args, **kwargs):
            try:
                result = orig_type(self, army_id, *args, **kwargs)
                if result is None:
                    return [1]
                return result
            except Exception as exc:
                _stzb_ce_log('army_guard.type', 'ArmyGuardModule._get_soldier_type fallback: %r' % (exc,))
                return [1]

        cls._get_soldier_type = _get_soldier_type
    orig_create = getattr(cls, 'create_army', None)
    if orig_create is not None:
        def create_army(self, army_list_str, *args, **kwargs):
            try:
                return orig_create(self, army_list_str, *args, **kwargs)
            except Exception as exc:
                _stzb_ce_log('army_guard.create', 'ArmyGuardModule.create_army fallback: %r' % (exc,))
                try:
                    if not getattr(self, 'stype_list', None):
                        self.stype_list = [[1]]
                    if not getattr(self, 'level', None):
                        self.level = 1
                except Exception:
                    pass
                return None

        cls.create_army = create_army
    cls._stzb_ce_army_done = True
    return True


def _stzb_ce_patch_report_board(mod):
    cls = getattr(mod, 'ReportDetailBoard', None)
    if cls is None or getattr(cls, '_stzb_ce_report_exp_done', False):
        return False
    orig = getattr(cls, '_setHeroExpInfo', None)
    if orig is not None:
        def _setHeroExpInfo(self, panel, pos, *args, **kwargs):
            try:
                return orig(self, panel, pos, *args, **kwargs)
            except Exception as exc:
                _stzb_ce_log('report.exp', 'ReportDetailBoard._setHeroExpInfo fallback: %r' % (exc,))
                try:
                    panel['panel_level'].setVisible(False)
                except Exception:
                    pass
                return None

        cls._setHeroExpInfo = _setHeroExpInfo
    cls._stzb_ce_report_exp_done = True
    return True


_STZB_CE_TARGETS = (
    ('skill.skill_recommend_data', _stzb_ce_patch_skill),
    ('card_operate_new.card_operate_activity_transfer_jiangling_view', _stzb_ce_patch_transfer),
    ('exercise.exercise_data', _stzb_ce_patch_exercise),
    ('ui.res_introduction_tips_ui', _stzb_ce_patch_res_tips),
    ('map_public.map_guard_ex.army_guard_module', _stzb_ce_patch_army_guard),
    ('map_public.map_guard.army_guard_module', _stzb_ce_patch_army_guard),
    ('report.report_detail_board', _stzb_ce_patch_report_board),
)


def _stzb_ce_wrap_module(full_name, mod=None):
    try:
        for suffix, fn in _STZB_CE_TARGETS:
            if full_name == suffix or full_name.endswith('.' + suffix):
                target = mod or sys.modules.get(full_name)
                if target is not None:
                    fn(target)
                break
    except Exception as exc:
        _stzb_ce_log('ce.wrap', 'client exception guard wrap failed: %r' % (exc,))


def _stzb_ce_scan():
    try:
        for suffix, _fn in _STZB_CE_TARGETS:
            mod = sys.modules.get(suffix)
            if mod is not None:
                _stzb_ce_wrap_module(suffix, mod)
    except Exception:
        pass


def _stzb_ce_install_import_hook():
    try:
        if getattr(_stzb_ce_install_import_hook, '_installed', False):
            return
        _stzb_ce_install_import_hook._installed = True
        _orig_import = builtins.__import__

        def _stzb_ce_import(name, globals=None, locals=None, fromlist=(), level=0):
            mod = _orig_import(name, globals, locals, fromlist, level)
            try:
                full = name
                if level and globals:
                    pkg = globals.get('__package__') or ''
                    if pkg:
                        bits = pkg.split('.')
                        if level > 1:
                            bits = bits[:-(level - 1)] if level - 1 <= len(bits) else []
                        full = '.'.join(bits + ([name] if name else []))
                if full:
                    _stzb_ce_wrap_module(full, sys.modules.get(full) or mod)
            except Exception:
                pass
            return mod

        builtins.__import__ = _stzb_ce_import
    except Exception as exc:
        _stzb_ce_log('ce.hook', 'client exception guard import hook failed: %r' % (exc,))


def _stzb_ce_retry(attempt=0):
    try:
        _stzb_ce_scan()
    except Exception:
        pass
    if attempt < 30:
        try:
            import threading
            timer = threading.Timer(2.0, _stzb_ce_retry, (attempt + 1,))
            timer.daemon = True
            timer.start()
        except Exception:
            pass


try:
    _stzb_ce_install_import_hook()
    _stzb_ce_scan()
    _stzb_ce_retry()
except Exception:
    pass