# -*- coding: utf-8 -*-
"""定位/城池列表隐藏敌方太师营地。

太师营地（lib/taishi-camp.js）沿用地图形状 city_type=19（客户端 PLAYER_CAMP），
客户端 isMainCityEffectType 把 19 当主城类，UserCityData.getEffectCityList 遍历
Tb_world_city 时不做归属过滤，于是「定位-建筑/个人」里会列出董·飞熊军等敌方营地。
这里在唯一的取列表入口按归属剔除太师 NPC 阵营的营地；玩家自己占领后 uid 变成
玩家 uid，会自动重新出现在列表里。不改服务端表结构、不改地图渲染。
"""

TAISHI_CAMP_TYPE = 19
TAISHI_MAIN_UID = 1900000001
TAISHI_CAMP_UID_START = 1901000000
TAISHI_CAMP_UID_END = 1901001800


def _stzb_locate_hide_taishi_camp(attempt=0):
    try:
        from db_data.user_city_data import UserCityData
        from map_public.map_data import MapData
        if getattr(UserCityData, '_stzb_hide_taishi_camp', False):
            return

        def is_taishi_camp(wid):
            try:
                tile = MapData.getInstance().getMapWidData(int(wid))
                if tile is None or int(tile.city_type) != TAISHI_CAMP_TYPE:
                    return False
                uid = int(tile.user_id)
                return uid == TAISHI_MAIN_UID or (
                    TAISHI_CAMP_UID_START <= uid < TAISHI_CAMP_UID_END)
            except Exception:
                return False

        raw = UserCityData.__dict__.get('getEffectCityList')
        func = getattr(raw, '__func__', raw)
        if func is None:
            raise RuntimeError('getEffectCityList missing')

        def get_effect_city_list(cls, *args, **kwargs):
            result = func(cls, *args, **kwargs)
            try:
                return [wid for wid in result if not is_taishi_camp(wid)]
            except Exception:
                return result

        UserCityData.getEffectCityList = classmethod(get_effect_city_list)
        UserCityData._stzb_hide_taishi_camp = True
        print('[LOCATE] taishi camps hidden from city/effect lists')
    except Exception as exc:
        if attempt == 60:
            print('[LOCATE] hide taishi camp hook failed: %r' % (exc,))
        if attempt < 120:
            import threading
            timer = threading.Timer(2.0, _stzb_locate_hide_taishi_camp, (attempt + 1,))
            timer.daemon = True
            timer.start()


try:
    import threading
    _stzb_locate_timer = threading.Timer(2.0, _stzb_locate_hide_taishi_camp)
    _stzb_locate_timer.daemon = True
    _stzb_locate_timer.start()
except Exception:
    pass
