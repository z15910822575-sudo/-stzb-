# -*- coding: utf-8 -*-
"""Display private-server Taishi camp details using the native defender panel."""
def _stzb_taishi_install_native_profiles():
    from db_data.cfg_data import CfgData
    if getattr(CfgData, '_stzb_taishi_profiles', False):
        return
    import copy
    data = _STZB_TAISHI_DETAIL
    source_ids = set(int(v) for pool in data['p'].values() for v in pool)
    growth = data['t']
    old_army, old_hero = CfgData.getTbCfgArmy, CfgData.getTbCfgHeroU

    def decode(key):
        try:
            value = int(key) - 600000000
            gid, source = divmod(value, 1000000)
            if str(gid) in growth and source in source_ids:
                return gid, source
        except (ValueError, TypeError):
            pass
        return None

    def army(key, *args, **kwargs):
        pair = decode(key)
        if not pair:
            return old_army(key, *args, **kwargs)
        original = old_army(pair[1])
        if original is None:
            return None
        result = copy.copy(original)
        result.armyid = int(key)
        first = 1000000000 + (int(key) - 600000000) * 3
        result.base_heroid_u = first
        result.middle_heroid_u = first + 1
        result.front_heroid_u = first + 2
        return result

    def hero(key, *args, **kwargs):
        try:
            value = int(key) - 1000000000
            army_offset, slot = divmod(value, 3)
            pair = decode(600000000 + army_offset)
        except (ValueError, TypeError):
            pair = None
        if not pair:
            return old_hero(key, *args, **kwargs)
        original_army = old_army(pair[1])
        if original_army is None:
            return None
        ref = (original_army.base_heroid_u, original_army.middle_heroid_u,
               original_army.front_heroid_u)[slot]
        original = old_hero(ref)
        if original is None:
            return None
        result = copy.copy(original)
        level, hp, skill_level = growth[str(pair[0])]
        result.heroid_u, result.level, result.hp = int(key), level, hp
        slots = 3 if level >= 20 else 2 if level >= 5 else 1
        skills = [part for part in original.skill.split(';') if part][:slots]
        result.skill = ''.join('%s,%s;' % (part.split(',')[0], skill_level) for part in skills)
        result.hero_type = int(original.hero_type) % 10
        result.hero_feature = 0
        result.hero_type_feature = ''
        result.gearid_u = 0
        return result

    CfgData.getTbCfgArmy = staticmethod(army)
    CfgData.getTbCfgHeroU = staticmethod(hero)
    CfgData._stzb_taishi_profiles = True


def _stzb_taishi_camp_detail_install(attempt=0):
    try:
        from map_public.map_data import MapData
        from db_data.land_data import LandData
        from land_detail_info.land_detail_helper import LandDetailHelper
        from land_tips_com.land_tips_item.land_tips_item_defender import LandTipsItemDefender
        from db_data.db_data_change import AllTableData
        _stzb_taishi_install_native_profiles()
        if getattr(LandTipsItemDefender, '_stzb_taishi_detail', False):
            return

        def camp_at(wid):
            try:
                tile = MapData.getInstance().getMapWidData(int(wid))
                uid = int(tile.user_id)
                if int(tile.city_type) != 19 or not (uid == 1900000001 or 1901000000 <= uid < 1901001800):
                    return None
                return tile
            except Exception:
                return None

        def army_ids(wid):
            try:
                table = AllTableData.user_npc_army
                for row in table.values():
                    if int(row.wid) == int(wid):
                        return [int(v) for v in row.army.split(',') if v]
            except Exception:
                pass
            return None

        def default_ids(wid, tile):
            try:
                data = _STZB_TAISHI_DETAIL
                ai = data['c'][str(int(wid))]
                gid = int(data['g']['%s:%s' % (ai, max(1, int(tile.city_param or 1)))])
                pool = data['p'][str(ai)]
                seed = ((int(wid) * 2654435761) & 0xffffffff) % len(pool)
                return [600000000 + gid * 1000000 + pool[(seed + i * 7) % len(pool)]
                        for i in range(5)]
            except Exception:
                return []

        def virtual_growth(army_id):
            try:
                gid, source = divmod(int(army_id) - 600000000, 1000000)
                data = _STZB_TAISHI_DETAIL
                if str(gid) in data['t'] and any(source in p for p in data['p'].values()):
                    return data['t'][str(gid)]
            except (ValueError, TypeError):
                pass
            return None

        def current_ids(wid, tile):
            ids = army_ids(wid)
            hp = _STZB_TAISHI_DETAIL['h']
            if ids and all(str(i) in hp or virtual_growth(i) for i in ids):
                return ids
            left = int(getattr(tile, 'npc_army_count', 5))
            return default_ids(wid, tile)[:max(0, min(5, left))]

        def counts(wid, tile):
            ids = current_ids(wid, tile)
            return ids, len(ids), int(getattr(tile, 'npc_army_count_max', 0) or 5)

        def soldier_total(wid, tile):
            hp = _STZB_TAISHI_DETAIL['h']
            total = 0
            for i in current_ids(wid, tile):
                v = virtual_growth(i)
                total += 3 * int(v[1]) if v else int(hp.get(str(i), 0))
            return total

        old_detail = LandDetailHelper.getDetailInfo
        def detail(cls, x, y):
            info = old_detail(x, y)
            tile = camp_at(int(x) * 10000 + int(y))
            if tile is not None:
                _, left, total = counts(info.land_id, tile)
                info.is_defender_visible = True
                info.is_defender_lv_visible = True
                info.land_defender_lv = max(1, int(tile.city_param or 1))
                info.npc_army_left = left
                info.npc_army_total = total
                info.is_durability_visible = True
                cur = int(getattr(tile, 'city_durability_cur', 0) or 0)
                mx = int(getattr(tile, 'city_durability_max', 0) or 0)
                if mx > 0:
                    info.durability_cur = cur
                    info.durability_max = mx
                    info.durability_rate = int(100.0 * cur / mx)
            return info
        LandDetailHelper.getDetailInfo = classmethod(detail)

        old_visible = getattr(LandDetailHelper, '_getLandDurabilityVisible', None)
        if old_visible is not None:
            def land_durability_visible(cls, detailInfo):
                try:
                    result = old_visible(detailInfo)
                except Exception:
                    result = None
                try:
                    if camp_at(detailInfo.land_id) is not None:
                        detailInfo.is_durability_visible = True
                except Exception:
                    pass
                return result
            LandDetailHelper._getLandDurabilityVisible = classmethod(land_durability_visible)

        old_count = LandData.getLandCfgDefenderArmyCount
        def army_count(cls, wid):
            tile = camp_at(wid)
            return counts(wid, tile)[1] if tile is not None else old_count(wid)
        LandData.getLandCfgDefenderArmyCount = classmethod(army_count)

        old_soldiers = LandData.getLandCfgDefenderSoldierCount
        def soldiers(cls, wid):
            tile = camp_at(wid)
            if tile is None:
                return old_soldiers(wid)
            return soldier_total(wid, tile)
        LandData.getLandCfgDefenderSoldierCount = classmethod(soldiers)

        old_refresh = LandTipsItemDefender.refreshDefenderInfo
        def refresh(self, *args, **kwargs):
            info = self.m_detailInfo
            tile = camp_at(info.land_id)
            if tile is None:
                return old_refresh(self, *args, **kwargs)
            # The native NPC city branch renders the remaining/total army count.
            was_city = info.is_npc_city
            try:
                info.is_npc_city = True
                result = old_refresh(self, *args, **kwargs)
            finally:
                info.is_npc_city = was_city
            try:
                troops = self.m_widgets['land_type_b_shoujun_troops']
                troops.setVisible(True)
                troops.getChildByName('lb_content_2').setString(str(soldier_total(info.land_id, tile)))
                panel = self.m_widgets['land_type_b_shoujun']
                panel.setVisible(True)
                icon = panel.getChildByName('img_icon_3')
                label = panel.getChildByName('lb_content_2')
                if icon:
                    icon.setVisible(False)
                if label:
                    label.setVisible(True)
                    if getattr(self, '_stzb_taishi_label', None) is not label:
                        label.setTouchEnabled(True)
                        def on_touch(sender, event):
                            if event == 2 and camp_at(self.m_detailInfo.land_id) is not None:
                                self.showArmyDetail()
                        label.addTouchEventListener(on_touch)
                        self._stzb_taishi_label = label
            except Exception as error:
                print('[TAISHI_DETAIL] button: %r' % (error,))
            return result
        LandTipsItemDefender.refreshDefenderInfo = refresh

        def per_army_soldiers(wid, tile):
            ids = current_ids(wid, tile)
            if not ids:
                return 0
            hp = _STZB_TAISHI_DETAIL['h']
            v = virtual_growth(ids[0])
            return 3 * int(v[1]) if v else int(hp.get(str(ids[0]), 0))

        old_army_refresh = LandTipsItemDefender.refreshDefenderArmyInfo
        def refresh_army(self, *args, **kwargs):
            result = old_army_refresh(self, *args, **kwargs)
            try:
                info = self.m_detailInfo
                tile = camp_at(info.land_id)
                if tile is not None:
                    ids = current_ids(info.land_id, tile)
                    count = len(ids)
                    per = per_army_soldiers(info.land_id, tile)
                    panel = self.m_widgets['land_type_b_shoujun_info']
                    panel.setVisible(count > 0)
                    label = panel.getChildByName('lb_content_2')
                    if label:
                        label.setString('%dX%d' % (per, count) if count > 1 else str(per))
            except Exception as error:
                print('[TAISHI_DETAIL] army: %r' % (error,))
            return result
        LandTipsItemDefender.refreshDefenderArmyInfo = refresh_army
        LandTipsItemDefender._stzb_taishi_detail = True
        print('[TAISHI_DETAIL] installed')
    except Exception:
        if attempt < 120:
            import threading
            timer = threading.Timer(2.0, _stzb_taishi_camp_detail_install, (attempt + 1,))
            timer.daemon = True
            timer.start()

try:
    import threading
    _stzb_taishi_detail_timer = threading.Timer(2.0, _stzb_taishi_camp_detail_install)
    _stzb_taishi_detail_timer.daemon = True
    _stzb_taishi_detail_timer.start()
except Exception:
    pass
