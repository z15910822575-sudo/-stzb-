# -*- coding: utf-8 -*-
# 出征选择部队时，不显示正在驻守的部队（客户端 Tb_army.state=6）。
# 驻守中的部队服务端已禁止直接出征（需先撤回），列表里隐藏可避免点了才报错。
# 只做输出侧过滤，解析不到部队状态时原样保留，避免误伤其他界面。
def _stzb_mhg_field(obj, name):
    if obj is None:
        return None
    v = getattr(obj, name, None)
    if v is None and isinstance(obj, dict):
        v = obj.get(name)
    return v


def _stzb_mhg_state(item):
    st = _stzb_mhg_field(item, 'state')
    if st is not None:
        try:
            return int(st)
        except Exception:
            pass
    tid = _stzb_mhg_field(item, 'team_id')
    if not tid:
        return None
    try:
        from army.army_data import ArmyData
        row = ArmyData.getTeamMsg(tid)
        if row is not None:
            st = _stzb_mhg_field(row, 'state')
            if st is not None:
                return int(st)
    except Exception:
        pass
    try:
        from db_data.db_data_change import AllTableData
        tbl = getattr(AllTableData, 'army', None)
        row = None
        if tbl is not None:
            for key in (tid, str(tid), int(tid)):
                try:
                    row = tbl.get(key) if hasattr(tbl, 'get') else tbl[key]
                    if row is not None:
                        break
                except Exception:
                    continue
        if row is not None:
            st = _stzb_mhg_field(row, 'state')
            if st is not None:
                return int(st)
    except Exception:
        pass
    return None


def _stzb_mhg_install(attempt=0):
    try:
        from army.army_move import army_move_define as _amd
        if getattr(_amd, '_stzb_hide_garrison_installed', False):
            return
        _orig = _amd.getCityArmyShowList

        def _wrapped(*args, **kwargs):
            result = _orig(*args, **kwargs)
            if not result:
                return result
            try:
                from army.army_data import ArmyData
                legion_type = getattr(ArmyData, 'ARMY_TYPE_LEGION', 1)
            except Exception:
                legion_type = 1
            kept = []
            dropped = 0
            for item in result:
                try:
                    if int(_stzb_mhg_field(item, 'army_type') or 0) == int(legion_type):
                        kept.append(item)
                        continue
                    if _stzb_mhg_state(item) == 6:
                        dropped += 1
                        continue
                except Exception:
                    pass
                kept.append(item)
            if dropped:
                print('CP MARCH HIDE GARRISON dropped=%d' % dropped)
            return kept

        _wrapped.__name__ = getattr(_orig, '__name__', 'getCityArmyShowList')
        _amd.getCityArmyShowList = _wrapped
        _amd._stzb_hide_garrison_installed = True
        print('CP MARCH HIDE GARRISON INSTALLED')
    except Exception as error:
        print('CP MARCH HIDE GARRISON install failed %r' % (error,))
        if attempt < 60:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_mhg_install(attempt + 1))
            except Exception:
                pass


try:
    import game3d
    game3d.delay_exec(1.0, _stzb_mhg_install)
except Exception:
    try:
        _stzb_mhg_install()
    except Exception:
        pass
