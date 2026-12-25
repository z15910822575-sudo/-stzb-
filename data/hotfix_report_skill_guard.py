# -*- coding: utf-8 -*-
"""战报详情「统计」页错位修复（2026-12-25）。

现象：战报详情点「战法统计」，两方武将表格与战法统计面板叠在一起、行错位。
根因（客户端日志 CP:EXC，18:0x 复现两次）：
  report/report_result_view.py:_showPanel_2 新建 ReportResultSkillItem 时，
  ReportResultSkillItem._setItemContent -> skill/skill_util.py:setReportResultSkillBg
  -> ui_single_images_new.getResource(report_skill_quality_lv_icon, skill_quality_level)
  返回 None（该战法的 skill_quality_level 不在图标表里），
  -> img_skill.loadTexture(None) 抛 RuntimeError: cannot convert argument 1 to std::string。
  异常发生在 __init__ 中，_showPanel_2 后续的 show()/m_hero_result_item.hide() 都没执行，
  于是「武将统计」面板和半成品「战法统计」面板同时显示 -> 就是截图里的错位。

本补丁（不改变正常战法的渲染结果）：
  1) SkillUtil.setReportResultSkillBg 兜底：异常时打印 skillId / real_cfg_id / 品质，
     并回退到默认品质底图，战法统计页可以完整构建；
  2) ReportResultSkillItem._setItemContent 兜底：单个战法行渲染异常不再中断整页；
  3) ReportResultView._showPanel_2 兜底：万一建面板仍失败，保持「武将统计」可见，
     绝不出现两层叠加。
"""
import builtins
import sys


def _stzb_log(msg):
    try:
        print('[STZB] ' + msg)
    except Exception:
        pass


def _stzb_wrap_skill_util(mod):
    try:
        cls = getattr(mod, 'SkillUtil', None)
        if cls is None or getattr(cls, '_stzb_rpt_skill_bg_guard', False):
            return False
        orig = getattr(cls, 'setReportResultSkillBg', None)
        if orig is None:
            return False
        # 原函数是 classmethod，取它所在模块的全局，避免猜 import 路径
        _fn = getattr(orig, '__func__', orig)
        _g = getattr(_fn, '__globals__', {}) or {}

        def _guarded(skillId, skillBg, reportCustomSkillInfo=None):
            try:
                return orig(skillId, skillBg, reportCustomSkillInfo)
            except Exception as exc:
                real = None
                qlv = None
                try:
                    SkillData = _g.get('SkillData')
                    CfgData = _g.get('CfgData')
                    real = SkillData.getSkillRealCfgId(skillId)
                    info = CfgData.getTbCfgSkill(real)
                    qlv = getattr(info, 'skill_quality_level', None)
                except Exception:
                    pass
                _stzb_log('report skill bg fail skill=%r real=%r quality=%r(%s) err=%r'
                          % (skillId, real, qlv, type(qlv).__name__, exc))
                try:
                    from ui import ui_single_images_new as _usi
                    _res = _usi.getResource(_usi.report_skill_quality_lv_icon, 0)
                    if skillBg is not None and _res:
                        skillBg.loadTexture(_res)
                except Exception:
                    pass
                return None

        cls.setReportResultSkillBg = staticmethod(_guarded)
        cls._stzb_rpt_skill_bg_guard = True
        _stzb_log('report skill bg guard installed')
        return True
    except Exception as exc:
        _stzb_log('report skill bg guard wrap failed: %r' % (exc,))
        return False


def _stzb_wrap_skill_item(mod):
    try:
        cls = getattr(mod, 'ReportResultSkillItem', None)
        if cls is None or getattr(cls, '_stzb_rpt_skill_item_guard', False):
            return False
        orig = cls._setItemContent

        def _guarded(self, *args, **kwargs):
            try:
                return orig(self, *args, **kwargs)
            except Exception as exc:
                _stzb_log('report skill item content fail args=%r err=%r' % (args[:3], exc))
                return None

        cls._setItemContent = _guarded
        cls._stzb_rpt_skill_item_guard = True
        _stzb_log('report skill item guard installed')
        return True
    except Exception as exc:
        _stzb_log('report skill item guard wrap failed: %r' % (exc,))
        return False


def _stzb_wrap_result_view(mod):
    try:
        cls = getattr(mod, 'ReportResultView', None)
        if cls is None or getattr(cls, '_stzb_rpt_panel_guard', False):
            return False
        orig = cls._showPanel_2

        def _guarded(self, *args, **kwargs):
            try:
                return orig(self, *args, **kwargs)
            except Exception as exc:
                _stzb_log('show panel2 fail err=%r' % (exc,))
                # 建面板失败时保持「武将统计」可见，避免两个面板叠加
                try:
                    if getattr(self, 'm_skill_result_item', None) is None:
                        hero = getattr(self, 'm_hero_result_item', None)
                        if hero is not None:
                            hero.show()
                except Exception:
                    pass
                return None

        cls._showPanel_2 = _guarded
        cls._stzb_rpt_panel_guard = True
        _stzb_log('report result panel guard installed')
        return True
    except Exception as exc:
        _stzb_log('report result panel guard wrap failed: %r' % (exc,))
        return False


def _stzb_install_import_hook():
    try:
        if getattr(_stzb_install_import_hook, '_installed', False):
            return
        _stzb_install_import_hook._installed = True
        _orig_import = builtins.__import__

        def _stzb_import(name, globals=None, locals=None, fromlist=(), level=0):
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
                if full == 'skill.skill_util' or full.endswith('.skill.skill_util'):
                    _stzb_wrap_skill_util(sys.modules.get('skill.skill_util') or mod)
                elif full == 'report.report_result_skill_item' or full.endswith('.report.report_result_skill_item'):
                    _stzb_wrap_skill_item(sys.modules.get('report.report_result_skill_item') or mod)
                elif full == 'report.report_result_view' or full.endswith('.report.report_result_view'):
                    _stzb_wrap_result_view(sys.modules.get('report.report_result_view') or mod)
            except Exception:
                pass
            return mod

        builtins.__import__ = _stzb_import
    except Exception as exc:
        _stzb_log('report skill guard import hook failed: %r' % (exc,))


def _stzb_install_report_skill_guard(attempt=0):
    try:
        m1 = sys.modules.get('skill.skill_util')
        if m1 is not None:
            _stzb_wrap_skill_util(m1)
        m2 = sys.modules.get('report.report_result_skill_item')
        if m2 is not None:
            _stzb_wrap_skill_item(m2)
        m3 = sys.modules.get('report.report_result_view')
        if m3 is not None:
            _stzb_wrap_result_view(m3)
        done = (getattr(getattr(m1, 'SkillUtil', None), '_stzb_rpt_skill_bg_guard', False)
                and getattr(getattr(m2, 'ReportResultSkillItem', None), '_stzb_rpt_skill_item_guard', False)
                and getattr(getattr(m3, 'ReportResultView', None), '_stzb_rpt_panel_guard', False))
        if done:
            return
    except Exception:
        pass
    if attempt < 43200:
        try:
            import threading
            timer = threading.Timer(2.0, _stzb_install_report_skill_guard, (attempt + 1,))
            timer.daemon = True
            timer.start()
        except Exception:
            pass


try:
    _stzb_log('report skill guard watcher started')
    _stzb_install_import_hook()
    _stzb_install_report_skill_guard()
except Exception:
    pass
