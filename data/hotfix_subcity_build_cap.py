# -*- coding: utf-8 -*-
"""分城 校场(40) / 前锋营(42) 等级上限放宽到 5 级（2026-12-26）。

客户端本地配置 tb_cfg_build 里，分城(city_type=3) 的校场(40)、前锋营(42)
max_level 都是 3（官服 2021 分城改版口径：分城最多 3 队有前锋），且
tb_cfg_build_cost 只配了 city_type=3 的 1~3 级消耗行。服务端 data/build_cfg.json
已同步放宽到 5 级，但客户端升建筑界面（BuildMsgUI / BuildTreeItem /
BuildTreeUI / BuildLevelListUI）都通过 CfgData.getTbCfgBuildInfo(...).max_level
与 CfgData.getTbCfgBuildCostInfo(level, city_type) 判定「满级」和下一级消耗，
必须一并覆盖，界面才会显示 3/5 并允许继续升 4、5 级：

  1) getTbCfgBuildInfo：分城 校场/前锋营 行的 max_level 由 3 改为 5。
  2) getTbCfgBuildCostInfo：分城缺 4004/4005/4204/4205（4、5 级目标等级 ID）
     的消耗行时，沿用同表主城(city_type=1)同级配置（与服务端
     data/build_cost.json 的 4/5 级消耗、耗时一致），仅把 city_type 标成 3。

只动这四个等级的查表结果，其他城类型/建筑完全走原生逻辑。
"""
import sys


def _stzb_subcap_log(msg):
    try:
        print('[SUBCAP] ' + msg)
    except Exception:
        pass


_STZB_SUBCAP_CITY = 3
_STZB_SUBCAP_BUILDS = (40, 42)  # 校场、前锋营
_STZB_SUBCAP_COSTS = (4004, 4005, 4204, 4205)
_STZB_SUBCAP_COST_ATTRS = (
    'id', 'build_id_level', 'city_type', 'build_area', 'effect', 'effect_max',
    'time_cost', 'res_cost', 'show_tips', 'old_upgrade_condition',
    'upgrade_condition',
)


class _StzbSubCapCostRow(object):
    """兜底行对象：原生行不可 copy 时按同名字段复制。"""


def _stzb_subcap_clone_cost(src, level_id):
    try:
        import copy
        row = copy.copy(src)
        row.city_type = _STZB_SUBCAP_CITY
        row.id = 900000 + int(level_id)
        return row
    except Exception:
        pass
    row = _StzbSubCapCostRow()
    for attr in _STZB_SUBCAP_COST_ATTRS:
        try:
            if hasattr(src, attr):
                setattr(row, attr, getattr(src, attr))
        except Exception:
            pass
    try:
        row.city_type = _STZB_SUBCAP_CITY
    except Exception:
        pass
    try:
        row.id = 900000 + int(level_id)
    except Exception:
        pass
    return row


def _stzb_subcap_patch_cfg(cfg):
    if getattr(cfg, '_stzb_subcap_patch', False):
        return True
    orig_info = getattr(cfg, 'getTbCfgBuildInfo', None)
    orig_cost = getattr(cfg, 'getTbCfgBuildCostInfo', None)
    if not callable(orig_info) or not callable(orig_cost):
        return False
    cache = {}

    def _apply_max_level(row):
        try:
            if row is None:
                return row
            if isinstance(row, dict):
                if row.get('city_type') == _STZB_SUBCAP_CITY and row.get('build_id') in _STZB_SUBCAP_BUILDS:
                    row['max_level'] = 5
            else:
                if getattr(row, 'city_type', None) == _STZB_SUBCAP_CITY and getattr(row, 'build_id', None) in _STZB_SUBCAP_BUILDS:
                    if getattr(row, 'max_level', None) != 5:
                        row.max_level = 5
        except Exception:
            pass
        return row

    def get_build_info(buildCfgID, cityType=None):
        ct = cityType or 1
        row = orig_info(buildCfgID, ct)
        return _apply_max_level(row)

    def get_build_cost_info(buildLevelID, cityType=None):
        ct = cityType or 1
        row = orig_cost(buildLevelID, ct)
        if row is not None:
            return row
        try:
            lid = int(buildLevelID)
        except Exception:
            return row
        if ct != _STZB_SUBCAP_CITY or lid not in _STZB_SUBCAP_COSTS:
            return row
        hit = cache.get(lid)
        if hit is not None:
            return hit
        src = orig_cost(lid, 1)
        if src is None:
            return None
        try:
            hit = _stzb_subcap_clone_cost(src, lid)
            cache[lid] = hit
        except Exception as exc:
            _stzb_subcap_log('clone cost %s failed: %r' % (lid, exc))
            return None
        return hit

    cfg.getTbCfgBuildInfo = staticmethod(get_build_info)
    cfg.getTbCfgBuildCostInfo = staticmethod(get_build_cost_info)
    cfg._stzb_subcap_patch = True
    _stzb_subcap_log('subcity drill ground(40)/vanguard camp(42) max level -> 5 and lv4/lv5 cost rows installed')
    return True


def _stzb_subcap_install(attempt=0):
    try:
        mod = sys.modules.get('db_data.cfg_data')
        cfg = getattr(mod, 'CfgData', None) if mod else None
        if cfg is not None:
            if _stzb_subcap_patch_cfg(cfg):
                return
            if getattr(cfg, '_stzb_subcap_patch', False):
                return
    except Exception as exc:
        _stzb_subcap_log('install error: %r' % (exc,))
    if attempt < 600:
        try:
            import threading
            timer = threading.Timer(0.25, _stzb_subcap_install, args=(attempt + 1,))
            timer.daemon = True
            timer.start()
        except Exception:
            pass


try:
    _stzb_subcap_install()
except Exception as exc:
    _stzb_subcap_log('bootstrap failed: %r' % (exc,))