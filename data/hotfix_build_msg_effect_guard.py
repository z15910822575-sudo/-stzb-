# -*- coding: utf-8 -*-
"""建筑消息面板「效果列表」空值兜底（2026-12-26）。

客户端报错：
  animation_mgr_new.py:_onLastFrameCallFunc
  -> build_scene/build_msg_ui.py:reloadData
  -> _showBuildingEffect
  -> _getEffectList: AttributeError: 'NoneType' object has no attribute 'effect'

原因：建筑升级成功动画结束回调 reloadData 时，若建筑已满级，reloadData 的
「越级重置 m_selectedAddLevel = 1」条件带 not m_isFullGraded，不会把之前
选择的连续升级档位（2/3）清掉；_getEffectList 又按 range(m_selectedAddLevel)
从 m_showBuildLevelID 逐级取 CfgData.getTbCfgBuildCostInfo，满级后+1/+2 的
消耗配置不存在，返回 None，随后访问 None.effect 崩溃。

本补丁仅在原 _getEffectList 抛异常时兜底：按同样规则重建效果列表，遇到缺失
等级立即截断返回已有效果；原逻辑正常时不改变任何行为。
"""
import builtins
import sys


def _stzb_bmsg_log(msg):
    try:
        print('[STZB] ' + msg)
    except Exception:
        pass


def _stzb_bmsg_make_guard(orig, globals_dict):
    _fn = getattr(orig, '__func__', orig)
    _g = getattr(_fn, '__globals__', None) or globals_dict or {}

    def _stzb_bmsg_safe_get_effect_list(self, *args, **kwargs):
        try:
            return orig(self, *args, **kwargs)
        except Exception as exc:
            try:
                _stzb_bmsg_log(
                    'build_msg_ui._getEffectList fallback wid=%r build=%r show=%r sel=%r err=%r'
                    % (getattr(self, 'm_wid', None), getattr(self, 'm_buildID', None),
                       getattr(self, 'm_showBuildLevelID', None),
                       getattr(self, 'm_selectedAddLevel', None), exc))
            except Exception:
                pass
            try:
                LandData = _g.get('LandData')
                CfgData = _g.get('CfgData')
                cityType = LandData.getLandType(self.m_wid)
                nowLevel = self.m_showBuildLevelID
                effectMap = {}
                for _indx in range(self.m_selectedAddLevel):
                    costInfo = CfgData.getTbCfgBuildCostInfo(nowLevel, cityType)
                    if not costInfo:
                        break
                    for v in costInfo.effect:
                        effectMap[v[1]] = v[0]
                    nowLevel += 1
                return [[key, effectMap[key]] for key in effectMap]
            except Exception as exc2:
                _stzb_bmsg_log('build_msg_ui._getEffectList fallback failed: %r' % (exc2,))
                return []

    return _stzb_bmsg_safe_get_effect_list


# Capture the failing lookup without changing the rendering path.
def _stzb_bmsg_install_diagnostic(cls):
    original = getattr(cls, '_showBuildingEffect', None)
    if not callable(original) or getattr(original, '_stzb_bmsg_diag', False):
        return
    code = getattr(original, '__code__', None)
    if code is None:
        return
    import time
    import json
    seen = {}

    def show_effect(self, *args, **kwargs):
        try:
            return original(self, *args, **kwargs)
        except AttributeError as exc:
            try:
                tb = exc.__traceback__
                while tb is not None and tb.tb_frame.f_code is not code:
                    tb = tb.tb_next
                if (tb is not None and tb.tb_lineno == 2065 and
                        str(exc) == "'NoneType' object has no attribute 'name'"):
                    local = tb.tb_frame.f_locals
                    v = local.get('v')
                    key = v[0] if isinstance(v, (tuple, list)) and v else None
                    current = getattr(self, 'm_currentLevel', None)
                    selected = getattr(self, 'm_selectedAddLevel', None)
                    show_key = getattr(self, 'm_showBuildLevelID', None)
                    full = getattr(self, 'm_isFullGraded', None)
                    target = (current + selected if isinstance(current, int) and
                              isinstance(selected, int) else None)
                    data = {
                        'line': tb.tb_lineno,
                        'missing': 'CfgData.getTbCfgBuildEffect(key)',
                        'build_id': getattr(self, 'm_buildID', None),
                        'current_level': current,
                        'selected_add_level': selected,
                        'requested_target_level': target,
                        'full_graded': full,
                        'show_cost_key': show_key,
                        'city_type': local.get('cityType'),
                        'effect_query_key': key,
                        'effect_index': local.get('k'),
                    }
                    body = json.dumps(data, ensure_ascii=True, separators=(',', ':'))
                    fingerprint = body
                    now = time.monotonic()
                    if now - seen.get(fingerprint, -1000) >= 30:
                        sender = globals().get('_cp_send')
                        if callable(sender):
                            sent = sender('BUILD_DIAG', body)
                        else:
                            report = globals().get('_stzb_report')
                            sent = callable(report)
                            if sent:
                                report('BUILD_DIAG', body)
                        if sent:
                            if len(seen) >= 32 and fingerprint not in seen:
                                del seen[next(iter(seen))]
                            seen[fingerprint] = now
            except Exception:
                pass
            raise

    show_effect._stzb_bmsg_diag = True
    cls._showBuildingEffect = show_effect


def _stzb_bmsg_wrap(mod):
    try:
        cls = getattr(mod, 'BuildMsgUI', None)
        if cls is not None:
            _stzb_bmsg_install_diagnostic(cls)
        if cls is None or getattr(cls, '_stzb_bmsg_effect_guard', False):
            return False
        orig = getattr(cls, '_getEffectList', None)
        if orig is None:
            return False
        cls._getEffectList = _stzb_bmsg_make_guard(orig, getattr(mod, '__dict__', {}))
        cls._stzb_bmsg_effect_guard = True
        _stzb_bmsg_log('build_msg_ui effect guard installed')
        return True
    except Exception as exc:
        _stzb_bmsg_log('build_msg_ui effect guard wrap failed: %r' % (exc,))
        return False


def _stzb_bmsg_install_import_hook():
    try:
        if getattr(_stzb_bmsg_install_import_hook, '_installed', False):
            return
        _stzb_bmsg_install_import_hook._installed = True
        _orig_import = builtins.__import__

        def _stzb_bmsg_import(name, globals=None, locals=None, fromlist=(), level=0):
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
                if full == 'build_scene.build_msg_ui' or full.endswith('.build_scene.build_msg_ui'):
                    _stzb_bmsg_wrap(sys.modules.get('build_scene.build_msg_ui') or mod)
            except Exception:
                pass
            return mod

        builtins.__import__ = _stzb_bmsg_import
    except Exception as exc:
        _stzb_bmsg_log('build_msg_ui effect guard import hook failed: %r' % (exc,))


def _stzb_bmsg_install(attempt=0):
    try:
        mod = sys.modules.get('build_scene.build_msg_ui')
        if mod is not None and _stzb_bmsg_wrap(mod):
            return
        if mod is not None and getattr(getattr(mod, 'BuildMsgUI', None), '_stzb_bmsg_effect_guard', False):
            return
    except Exception:
        pass
    if attempt < 43200:
        try:
            import threading
            timer = threading.Timer(2.0, _stzb_bmsg_install, (attempt + 1,))
            timer.daemon = True
            timer.start()
        except Exception:
            pass


try:
    _stzb_bmsg_install_import_hook()
    _stzb_bmsg_install()
except Exception:
    pass