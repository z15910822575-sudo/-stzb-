# -*- coding: utf-8 -*-
"""城池列表排序容错：Tb_user_city 缺行（如太师营地 city_type=19）时不再抛
AttributeError，避免 DB 推送刷新和「小地图→城池切换」被中断卡死。"""
def _stzb_install_city_sort_guard(attempt=0):
    try:
        from db_data.land_data import LandData
        from db_data.db_data_change import AllTableData
        if getattr(LandData, '_stzb_city_sort_guard_v1', False):
            return
        original = LandData.sortUserCityList

        def sort_user_city_list(itemA, itemB):
            try:
                return original(itemA, itemB)
            except Exception:
                pass
            try:
                table = AllTableData.user_city

                def build_time(item):
                    if not isinstance(item, dict):
                        return 0
                    row = table.get(item.get('wid'))
                    return int(getattr(row, 'build_time', 0) or 0)

                ta, tb = build_time(itemA), build_time(itemB)
                if ta != tb:
                    return -1 if ta < tb else 1
                wa = int((itemA or {}).get('wid', 0) or 0)
                wb = int((itemB or {}).get('wid', 0) or 0)
                if wa != wb:
                    return -1 if wa < wb else 1
            except Exception:
                pass
            return 0

        LandData.sortUserCityList = staticmethod(sort_user_city_list)
        LandData._stzb_city_sort_guard_v1 = True
    except Exception as exc:
        if attempt == 60:
            print('[STZB] city sort guard hook failed: %r' % (exc,))
        if attempt < 120:
            import threading
            timer = threading.Timer(2.0, _stzb_install_city_sort_guard, (attempt + 1,))
            timer.daemon = True
            timer.start()

try:
    import threading
    _stzb_city_sort_guard_timer = threading.Timer(2.0, _stzb_install_city_sort_guard)
    _stzb_city_sort_guard_timer.daemon = True
    _stzb_city_sort_guard_timer.start()
except Exception:
    pass
