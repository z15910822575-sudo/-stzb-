# 野外要塞和军营使用地图建筑类型，容量由己方据点效果行提供。
def _stzb_install_wild_fort_capacity(attempt=0):
    try:
        from army.army_data import ArmyData
        from map_public.map_data import MapData
        from map_public.map_frequent_table_data import MapFrequentTableData
        from db_data.user_city_data import UserCityData
        if getattr(ArmyData, '_stzb_wild_capacity_v1', False):
            return
        original = ArmyData.getLeftNumInFort
        def left_num(cls, wid):
            try:
                tile = MapData.getInstance().getMapWidData(wid)
                if (tile and int(tile.city_type or 0) == 9 and
                        int(tile.city_param or 0) in (71001, 72002)):
                    uid = int(MapFrequentTableData.getInstance().user_id or 0)
                    if uid and int(tile.user_id or 0) == uid:
                        effect = UserCityData.getCityBuildEffectData(wid)
                        if effect:
                            return max(0, int(effect.remain_reside or 0))
            except Exception:
                pass
            return original(wid)
        ArmyData.getLeftNumInFort = classmethod(left_num)
        ArmyData._stzb_wild_capacity_v1 = True
    except Exception as exc:
        if attempt == 60:
            print('[STZB] wild fort capacity hook failed: %r' % (exc,))
        if attempt < 120:
            import threading
            timer = threading.Timer(2.0, _stzb_install_wild_fort_capacity, (attempt + 1,))
            timer.daemon = True
            timer.start()

try:
    import threading
    _stzb_wild_capacity_timer = threading.Timer(2.0, _stzb_install_wild_fort_capacity)
    _stzb_wild_capacity_timer.daemon = True
    _stzb_wild_capacity_timer.start()
except Exception:
    pass
