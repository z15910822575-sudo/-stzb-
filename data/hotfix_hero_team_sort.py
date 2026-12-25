# -*- coding: utf-8 -*-
"""武将列表「部队中」按队伍分组排序：部队一→部队五，驻守/守军等其他状态置后。
CardOverviewUI._resetHerosData 把 部队中 的英雄 uid 统一写入 m_dataList/m_heroUidList，
只按当前排序字段排一次，同一部队的武将分散在各处；本补丁在模块首次 import 完成时
立即包装该方法，仅在「部队中」分组区块内按 armyid % 10（客户端部队编号口径，见
CardSizeComponentMiddle.setHeroState）稳定排序；副将按主将部队归组，同队伍保持原有
排序与副将跟随关系，其余分组完全不变。"""
def _stzb_army_id_for_uid(uid):
    # m_dataList / m_heroUidList 存的是 hero uid（整数），armyid 需从 AllTableData.hero 取
    try:
        uid = int(uid or 0)
    except Exception:
        return None
    if uid <= 0:
        return None
    try:
        from db_data.db_data_change import AllTableData
        table = AllTableData.hero
        row = table.get(uid)
        if row is None:
            row = table.get(str(uid))
        if row is None:
            return None
        if isinstance(row, dict):
            aid = row.get('armyid', 0)
        else:
            aid = getattr(row, 'armyid', 0)
        aid = int(aid or 0)
        if aid != 0:
            return aid
        # 副将自身 armyid 可能为 0，按主将所在部队归组（对应 sortSubHeroFllowWithMainHero）
        from db_data.hero_data import HeroData
        main_uid = HeroData.getMainHeroUid(uid)
        if main_uid and main_uid != uid:
            mrow = table.get(main_uid)
            if mrow is None:
                mrow = table.get(str(main_uid))
            if mrow is not None:
                if isinstance(mrow, dict):
                    maid = mrow.get('armyid', 0)
                else:
                    maid = getattr(mrow, 'armyid', 0)
                return int(maid or 0)
        return 0
    except Exception:
        return None

def _stzb_sort_in_army_block(ui):
    try:
        data = getattr(ui, 'm_dataList', None)
        if not data:
            return
        titles = getattr(ui, 'm_cellTitles', None) or {}
        try:
            from db_data.cfg.client_cfg.language import Language
            in_army_title = getattr(Language, 'SKILL_TIPS_INARMY', None)
        except Exception:
            in_army_title = None
        if not in_army_title or in_army_title not in titles:
            return
        try:
            start_row = float(titles.get(in_army_title))
        except Exception:
            return
        if start_row != 0.0:
            return
        per_line = int(getattr(ui, 'm_itemsPerLine', 0) or 0)
        end = len(data)
        if per_line > 0:
            next_rows = []
            for v in titles.values():
                try:
                    fv = float(v)
                except Exception:
                    continue
                if fv > start_row:
                    next_rows.append(fv)
            if next_rows:
                end = int(round(min(next_rows) * per_line))
                if end <= 0 or end > len(data):
                    end = len(data)
        block = data[:end]
        items = [x for x in block if x]
        # 正常分组应为「uid… + 行末补 0」；若条目中间夹 0 或为空，保持原样不动
        if len(items) < 2 or block[:len(items)] != items:
            return
        uids = getattr(ui, 'm_heroUidList', None)
        if not isinstance(uids, list) or uids[:len(items)] != items:
            return  # 两份列表不一致时保守不动，避免卡片与 uid 对不上
        keys = []
        for uid in items:
            aid = _stzb_army_id_for_uid(uid)
            if aid is None or aid == 0:
                return  # 有无法归组的条目（如副将主将解析失败）时保持原样
            if aid > 0:
                team = aid % 10
                if 0 < team <= 5:
                    keys.append((0, team))
                    continue
            keys.append((1, 0))
        n = len(items)
        order = sorted(range(n), key=lambda i: keys[i])
        ordered = [items[i] for i in order]
        if ordered == items:
            return
        data[:n] = ordered
        uids[:n] = ordered
    except Exception as exc:
        print('[STZB] hero team sort failed: %r' % (exc,))

def _stzb_wrap_card_overview_ui(mod):
    try:
        cls = getattr(mod, 'CardOverviewUI', None)
        if cls is None or getattr(cls, '_stzb_hero_team_sort_v2', False):
            return False
        original = cls._resetHerosData
        def _reset_heros_data_sorted(self, *args, **kwargs):
            result = original(self, *args, **kwargs)
            _stzb_sort_in_army_block(self)
            return result
        cls._resetHerosData = _reset_heros_data_sorted
        cls._stzb_hero_team_sort_v2 = True
        print('[STZB] hero team sort installed v2')
        return True
    except Exception as exc:
        print('[STZB] hero team sort wrap failed: %r' % (exc,))
        return False

def _stzb_install_import_hook():
    try:
        if getattr(_stzb_install_import_hook, '_installed', False):
            return
        _stzb_install_import_hook._installed = True
        import builtins
        _orig_import = builtins.__import__
        def _stzb_import(name, globals=None, locals=None, fromlist=(), level=0):
            mod = _orig_import(name, globals, locals, fromlist, level)
            try:
                if (name == 'card_display.card_overview_ui'
                        or name.endswith('.card_display.card_overview_ui')
                        or (name == 'card_display' and fromlist and 'card_overview_ui' in fromlist)):
                    import sys
                    target = sys.modules.get('card_display.card_overview_ui') or mod
                    _stzb_wrap_card_overview_ui(target)
            except Exception:
                pass
            return mod
        builtins.__import__ = _stzb_import
    except Exception as exc:
        print('[STZB] hero team sort import hook failed: %r' % (exc,))

def _stzb_install_hero_team_sort(attempt=0):
    try:
        import sys
        mod = sys.modules.get('card_display.card_overview_ui')
        if mod is not None and _stzb_wrap_card_overview_ui(mod):
            return
        cls = getattr(mod, 'CardOverviewUI', None) if mod is not None else None
        if cls is not None and getattr(cls, '_stzb_hero_team_sort_v2', False):
            return
    except Exception:
        pass
    if attempt < 43200:
        try:
            import threading
            timer = threading.Timer(2.0, _stzb_install_hero_team_sort, (attempt + 1,))
            timer.daemon = True
            timer.start()
        except Exception:
            pass

try:
    print('[STZB] hero team sort watcher started v2')
    _stzb_install_import_hook()
    _stzb_install_hero_team_sort()
except Exception:
    pass