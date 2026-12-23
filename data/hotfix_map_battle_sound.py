# -*- coding: utf-8 -*-
# Map ownership sounds must distinguish a player from an unaffiliated tile.
def _stzb_install_map_battle_sound(attempt=0):
    try:
        from map_public.sound.map_sound_condition import MapSoundNpcArmyCondition
        from map_public.map_data import MapData
        from map_public.map_frequent_table_data import MapFrequentTableData
        cls = MapSoundNpcArmyCondition
        if getattr(cls, '_stzb_owner_sound_v1', False):
            return
        def ownership(wid):
            data = MapData.getInstance()
            before = data.getPreMapWidData(wid)
            after = data.getMapWidData(wid)
            me = MapFrequentTableData.getInstance()
            uid = int(me.user_id or 0)
            union = int(me.union_id or 0)
            def mine(tile):
                if tile is None:
                    return False
                return ((uid != 0 and int(tile.user_id or 0) == uid) or
                        (union != 0 and int(tile.union_id or 0) == union))
            if before is None or after is None:
                return False, False
            return mine(before), mine(after)
        def lost(_cls, wid):
            try:
                before, after = ownership(wid)
                return before and not after
            except Exception:
                return False
        def occupied(_cls, wid):
            try:
                before, after = ownership(wid)
                return after and not before
            except Exception:
                return False
        cls.is_lost_from_player = classmethod(lost)
        cls.is_occupied_by_player = classmethod(occupied)
        cls._stzb_owner_sound_v1 = True
        print('[STZB SOUND] map ownership sound hook installed')
        return
    except Exception as exc:
        if attempt == 60:
            print('[STZB SOUND] map ownership sound hook failed: %r' % (exc,))
    if attempt < 60:
        try:
            import game3d
            game3d.delay_exec(2.0, lambda: _stzb_install_map_battle_sound(attempt + 1))
        except Exception:
            pass

_stzb_install_map_battle_sound()
