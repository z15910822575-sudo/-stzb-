# -*- coding: utf-8 -*-
"""武将列表「部队中」按队伍分组排序：部队一→部队五，驻守/守军等其他状态置后。
客户端 CardOverviewUI._resetHerosData 只按当前排序字段统一排序，同一部队的武将
会分散在列表各处；本补丁仅在原始组装完成后，对「部队中」分组区块按
armyid % 10（客户端部队编号口径，见 CardSizeComponentMiddle.setHeroState）稳定
排序，同队伍内保持原有排序与副将跟随关系，其余分组（5星/4星/臣等）完全不变。"""
def _stzb_army_id_for_item(item):
    try:
        aid = int(item[2] or 0)
    except Exception:
        aid = 0
    if aid > 0:
        return aid
    # 副将条目自身 armyid 可能为 0，按主将所在部队归组（对应 sortSubHeroFllowWithMainHero）
    try:
        uid = item[0]
        from db_data.hero_data import HeroData
        main_uid = HeroData.getMainHeroUid(uid)
        if main_uid and main_uid != uid:
            from db_data.db_data_change import AllTableData
            row = AllTableData.hero.get(main_uid)
            if row is not None:
                if isinstance(row, dict):
                    maid = row.get('armyid', 0)
                else:
                    maid = getattr(row, 'armyid', 0)
                return int(maid or 0)
    except Exception:
        pass
    return aid

def _stzb_in_army_team_key(item):
    aid = _stzb_army_id_for_item(item)
    if aid > 0:
        team = aid % 10
        if 0 < team <= 5:
            return (0, team)
    return (1, 0)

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
        # 正常分组应为「条目… + 行末补 0」；若条目中间夹 0 或为空，保持原样不动
        if len(items) < 2 or block[:len(items)] != items:
            return
        n = len(items)
        ordered = sorted(items, key=_stzb_in_army_team_key)
        if ordered == items:
            return
        data[:n] = ordered
        uids = getattr(ui, 'm_heroUidList', None)
        if isinstance(uids, list) and len(uids) >= n:
            uids[:n] = [item[0] for item in ordered]
    except Exception as exc:
        print('[STZB] hero team sort failed: %r' % (exc,))

def _stzb_install_hero_team_sort(attempt=0):
    try:
        import sys
        mod = sys.modules.get('card_display.card_overview_ui')
        cls = getattr(mod, 'CardOverviewUI', None) if mod is not None else None
        if cls is None:
            raise LookupError('card_overview_ui not loaded')
        if getattr(cls, '_stzb_hero_team_sort_v1', False):
            return
        original = cls._resetHerosData
        def _reset_heros_data_sorted(self, *args, **kwargs):
            result = original(self, *args, **kwargs)
            _stzb_sort_in_army_block(self)
            return result
        cls._resetHerosData = _reset_heros_data_sorted
        cls._stzb_hero_team_sort_v1 = True
    except Exception as exc:
        if attempt == 120:
            print('[STZB] hero team sort waiting: %r' % (exc,))
        if attempt < 43200:
            try:
                import threading
                timer = threading.Timer(2.0, _stzb_install_hero_team_sort, (attempt + 1,))
                timer.daemon = True
                timer.start()
            except Exception:
                pass

try:
    _stzb_install_hero_team_sort()
except Exception:
    pass
