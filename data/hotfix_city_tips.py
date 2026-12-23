# -*- coding: utf-8 -*-
"""Restore city tile lookups from the current map packet when the client cache is empty."""
_stzb_city_tip_cache = {}


def _stzb_city_tip_row(receiver, wid):
    try:
        from map_public.map_data_common import MapDataCommon
        store = getattr(receiver, '_stzb_lands', None)
        if not isinstance(store, dict):
            store = getattr(MapDataCommon, '_stzb_lands_all', None)
        if not isinstance(store, dict):
            return None
        land = store.get(wid)
        if land is None:
            land = store.get(int(wid))
        if land is None:
            land = store.get(str(wid))
        if not isinstance(land, dict):
            return None
        row = land.get(0) or land.get('0')
        if not isinstance(row, (list, tuple)) or len(row) < 8 or row[0] not in (1, 3, 4, 5, 8, 9):
            return None
        return land, row
    except Exception:
        return None


def _stzb_install_city_tips(attempt=0):
    try:
        from map_public.map_data_common import MapDataCommon
        from map_public.map_data_structure import MapWidData
        if getattr(MapDataCommon, '_stzb_city_tip_lookup', False):
            return
        original = MapDataCommon.getMapWidData

        def get_city_wid(self, wid, *args, **kwargs):
            result = original(self, wid, *args, **kwargs)
            kind = getattr(result, 'city_type', 0) if result is not None else 0
            if kind not in (0, 2, 1, 3, 4, 8, 9):
                return result
            if kind in (1, 3, 4) and getattr(result, 'name', '') and getattr(result, 'user_id', 0):
                return result
            if kind in (8, 9) and getattr(result, 'name', ''):
                return result
            data = _stzb_city_tip_row(self, wid)
            if data is None:
                return result
            land, row = data
            if result is not None and kind == row[0] and (row[0] == 5 or not row[6]):
                return result
            key = int(wid)
            cached = _stzb_city_tip_cache.get(key)
            if cached is not None and cached[0] is land:
                return cached[1]
            try:
                dur = land.get(21) or land.get('21') or []
                params = dict(cityType=row[0], userID=row[2], force=row[3],
                              name=row[6], belongCity=row[7], protectEndTime=row[4],
                              cityParam=row[1])
                if len(dur) >= 3:
                    params.update(city_durability_cur=dur[1], city_durability_max=dur[2])
                if len(dur) >= 4:
                    params['city_durability_time'] = dur[3]
                # Preserve relationship fields already supplied by the native lookup.
                for name, key_name in (('unionID', 'union_id'), ('clanId', 'clan_id'),
                                       ('is_ai', 'is_ai'), ('affiliatedUnionID', 'affiliated_union_id')):
                    value = getattr(result, key_name, None) if result is not None else None
                    if value is not None:
                        params[name] = value
                restored = MapWidData(key, **params)
                if len(_stzb_city_tip_cache) > 8192:
                    _stzb_city_tip_cache.clear()
                _stzb_city_tip_cache[key] = (land, restored)
                return restored
            except Exception as exc:
                if not getattr(get_city_wid, '_warned', False):
                    print('[CITYTIP] restore unavailable: %r' % (exc,))
                    get_city_wid._warned = True
                return result

        MapDataCommon.getMapWidData = get_city_wid
        MapDataCommon._stzb_city_tip_lookup = True
        print('[CITYTIP] city lookup recovery installed')
    except Exception:
        if attempt < 30:
            try:
                import threading
                threading.Timer(2.0, _stzb_install_city_tips, args=(attempt + 1,)).start()
            except Exception:
                pass


# The map module may not have been imported at hotfix startup.
try:
    import threading
    threading.Timer(1.0, _stzb_install_city_tips).start()
except Exception:
    pass
