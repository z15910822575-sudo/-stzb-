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


# ---- yingzheng skill level description & config repair patch (2026-12-26) ----
def _yzs_num(value):
    text = '%.1f' % float(value)
    if text.endswith('.0'):
        text = text[:-2]
    return text


def _yzs_desc(level):
    try:
        lv = int(level)
    except Exception:
        lv = 1
    if lv < 1:
        lv = 1
    if lv > 10:
        lv = 10
    n = lv - 1
    prob = 35.0 + 1.0 * n
    first = 30.0 + 2.0 * n
    red = 7.0 + 0.5 * n
    dmg = 5.0 + 0.5 * n
    ign = 30.0 + 2.0 * n
    return (
        '定鼎：我军全体主动、追击战法发动率最低%s%%，每名武将首次受伤降低%s%%。'
        '扫六合：回合末按敌军成功发动的主动、追击次数获得伐诛，最多6层；每层使敌军主动、追击伤害降低%s%%，我军所有伤害提高%s%%。'
        '帝诏：满6层时，敌军非指挥战法发动率减半，我军伤害与恢复忽略%s%%的对应减免，嬴政获得不可驱散洞察。'
        '嬴政阵亡立即移除伐诛、帝诏和秦律。保底效果不叠加，不能解除控制。'
    ) % (_yzs_num(prob), _yzs_num(first), _yzs_num(red), _yzs_num(dmg), _yzs_num(ign))


def _yzs_schedule(fn, attempt, max_attempt=180, delay=2.0):
    if attempt >= max_attempt:
        try:
            globals()['_yz_log']('YZX-DESC-TIMEOUT', fn.__name__)
        except Exception:
            pass
        return
    try:
        import game3d
        game3d.delay_exec(delay, lambda: fn(attempt + 1))
    except Exception:
        try:
            import threading
            t = threading.Timer(delay, lambda: fn(attempt + 1))
            t.daemon = True
            t.start()
        except Exception:
            pass


def _yzs_patch_desc(attempt=0):
    try:
        import sys as _s
        for mod in list(_s.modules.values()):
            cls = getattr(mod, 'SkillUtil', None)
            if cls is None or not hasattr(cls, 'getSkillDescByLv'):
                continue
            if getattr(cls, '_stzb_yz_level_desc', False):
                return
            orig = getattr(cls, 'getSkillDescByLv')

            def _wrapped(iSid, iSlv, *args, **kwargs):
                brief = kwargs.get('isBriefMode')
                if brief is None and len(args) >= 4:
                    brief = args[3]
                try:
                    if int(iSid or 0) == 599999 and not brief:
                        return _yzs_desc(iSlv)
                except Exception:
                    pass
                return orig(iSid, iSlv, *args, **kwargs)

            cls.getSkillDescByLv = staticmethod(_wrapped)
            cls._stzb_yz_level_desc = True
            try:
                globals()['_yz_log']('YZX-DESC', 'skill level desc patch installed')
            except Exception:
                pass
            return
    except Exception as exc:
        try:
            globals()['_yz_log']('YZX-DESC-ERR', repr(exc))
        except Exception:
            pass
    _yzs_schedule(_yzs_patch_desc, attempt)


def _yzs_repair_cfg(attempt=0):
    try:
        import sys as _s
        import importlib
        mod = _s.modules.get('db_data.cfg_data')
        CfgData = getattr(mod, 'CfgData', None)
        if CfgData is None or CfgData.getTbCfgHero(100999) is None:
            _yzs_schedule(_yzs_repair_cfg, attempt)
            return
        sm = _s.modules.get('db_data.cfg.tb_cfg_skill')
        if sm is None:
            sm = importlib.import_module('db_data.cfg.tb_cfg_skill')
        sd = getattr(sm, 'data', None)
        if not isinstance(sd, dict):
            _yzs_schedule(_yzs_repair_cfg, attempt)
            return
        changed = []
        if 599999 not in sd:
            if CfgData.getTbCfgSkill(200246) is None or 200246 not in sd:
                _yzs_schedule(_yzs_repair_cfg, attempt)
                return
            desc = globals().get('DESCRIPTION') or _yzs_desc(1)
            brief = globals().get('BRIEF') or '建立一统规制，积累伐诛，满层颁布帝诏；嬴政阵亡时动态效果消失'
            base = sd[200246]
            init_code = type(base).__init__.__code__
            names = list(init_code.co_varnames)
            argc = init_code.co_argcount
            if names and names[0] == 'self':
                names = names[1:]
                argc -= 1
            names = names[:argc] if argc > 0 else names
            import copy
            row = copy.copy(base)
            diffs = {0: 599999, 1: u'天下归一', 2: desc}
            for i, val in enumerate([2, 0, 0, 5, 0, 100, 100, 20024601]):
                diffs[5 + i] = val
            for i, val in enumerate([0, '4,', '', 'S', '', brief]):
                diffs[16 + i] = val
            for idx, val in diffs.items():
                setattr(row, names[idx], val)
            sd[599999] = row
            changed.append('skill')
            for mn, pairs in (
                ('sea.multi_string.cn.mlt_cfgs.tb_cfg_skill', {
                    'cfg_skill#name#天下归一': u'天下归一',
                    'cfg_skill#description#%s' % desc: desc,
                    'cfg_skill#brief_description#%s' % brief: brief,
                }),
            ):
                try:
                    mm = _s.modules.get(mn) or importlib.import_module(mn)
                    d = getattr(mm, 'G_MLT_STRING_TB', None)
                    if isinstance(d, dict):
                        for k, v in pairs.items():
                            d[k] = v
                except Exception:
                    pass
        rm = _s.modules.get('db_data.cfg.tb_cfg_hero_rect')
        if rm is None:
            rm = importlib.import_module('db_data.cfg.tb_cfg_hero_rect')
        rd = getattr(rm, 'data', None)
        if not isinstance(rd, dict):
            _yzs_schedule(_yzs_repair_cfg, attempt)
            return
        if 100999 not in rd and 100771 not in rd:
            _yzs_schedule(_yzs_repair_cfg, attempt)
            return
        if 100999 not in rd and 100771 in rd:
            rbase = rd[100771]
            rinit = type(rbase).__init__.__code__
            rnames = list(rinit.co_varnames)
            rargc = rinit.co_argcount
            if rnames and rnames[0] == 'self':
                rnames = rnames[1:]
                rargc -= 1
            rnames = rnames[:rargc] if rargc > 0 else rnames
            import copy
            rrow = copy.copy(rbase)
            setattr(rrow, rnames[0], 100999)
            rd[100999] = rrow
            changed.append('rect')
        if changed:
            try:
                globals()['_yz_log']('YZX-REPAIR', 'repaired ' + ','.join(changed))
            except Exception:
                pass
        try:
            s = CfgData.getTbCfgSkill(599999)
            if s is not None:
                globals()['_yz_log']('YZX-DESC-OK', 'skill=%s/%s' % (getattr(s, 'skill_id', None), getattr(s, 'name', None)))
        except Exception:
            pass
    except Exception as exc:
        try:
            globals()['_yz_log']('YZX-REPAIR-ERR', repr(exc))
        except Exception:
            pass
        _yzs_schedule(_yzs_repair_cfg, attempt)


try:
    import game3d as _yzs_game3d
    _yzs_game3d.delay_exec(2.0, lambda: _yzs_repair_cfg(0))
    _yzs_game3d.delay_exec(2.0, lambda: _yzs_patch_desc(0))
except Exception:
    try:
        _yzs_repair_cfg(0)
        _yzs_patch_desc(0)
    except Exception:
        pass
