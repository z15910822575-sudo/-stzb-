# -*- coding: utf-8 -*-
# 要塞外观：客户端 3D MODEL2FACE 缺少 101658（瀚漠飞天）映射，并修复同格切换外观时
# 3D 建筑控制器因 m_facade_wids 已有 wid 而不重建模型的问题。

_STZB_FORT_MODEL_101658 = {
    10018: (10600, 5000310), 10019: (10601, 5000311), 10020: (10602, 5000312),
    10015: (10600, 5000310), 10016: (10601, 5000311), 10017: (10602, 5000312),
}
_STZB_2D_101658 = {119: 648, 120: 649, 121: 650}


def _stzb_fort_facade_model_install(attempt=0):
    table = None
    try:
        import sys
        cm = sys.modules.get('map3d_2.config.map3d_terrain_building_config')
        table = getattr(cm, 'MODEL2FACE', None) if cm is not None else None
    except Exception:
        table = None
    if not isinstance(table, dict):
        if attempt < 240:
            import threading
            threading.Timer(0.5, _stzb_fort_facade_model_install, args=(attempt + 1,)).start()
        return
    try:
        if 101658 not in table:
            table[101658] = dict(_STZB_FORT_MODEL_101658)
    except Exception:
        pass
    try:
        import sys
        mm = sys.modules.get('map_option.map_hero_card_facade')
        hc = getattr(mm, 'MapHeroCardFacade', None) if mm is not None else None
        t2 = getattr(hc, 'MODEL2FACE', None) if hc is not None else None
        if isinstance(t2, dict) and 101658 not in t2:
            t2[101658] = dict(_STZB_2D_101658)
    except Exception:
        pass
    _stzb_building_controller_install(0)


def _stzb_building_controller_install(attempt=0):
    try:
        import sys
        m = sys.modules.get('map3d_2.behaviour.behaviour_player_building_controller')
        if m is None:
            if attempt < 1200:
                import threading
                threading.Timer(0.25, _stzb_building_controller_install, args=(attempt + 1,)).start()
            return
        cls = getattr(m, 'BehaviourPlayerBuildingController', None)
        if cls is None or getattr(cls, '_stzb_facade_refresh_v2', False):
            return
        orig_change = cls.onMapFacadeHeroInfoChange

        def _on_change(self, param, _orig=orig_change):
            try:
                getFacadeData = self.instance_data.MapData.getFacadeCardData
                fct = m.FacadeCardType
            except Exception:
                return _orig(self, param)
            for wid in list(param or ()):
                try:
                    fd = (getFacadeData(wid, fct.FORT_FACADE)
                          or getFacadeData(wid, fct.CLAN_FORT_FACADE))
                except Exception:
                    fd = None
                if fd:
                    val = (fd.facade_id, fd.end_time)
                    if self.m_facade_wids.get(wid) != val:
                        self.m_facade_wids[wid] = val
                        try:
                            self.m_terrain_root.add_local_task(wid, False)
                        except Exception:
                            pass
                elif wid in self.m_facade_wids:
                    del self.m_facade_wids[wid]
                    try:
                        self.m_terrain_root.add_local_task(wid, False)
                    except Exception:
                        pass
            try:
                self._checkScheduler()
            except Exception:
                pass

        cls.onMapFacadeHeroInfoChange = _on_change
        orig_proc = cls._process_event_listener

        def _process_event_listener(self, add, *a, **kw):
            res = orig_proc(self, add, *a, **kw)
            if add:
                try:
                    md = getattr(self.instance_data, 'MapData', None)
                    inst = getattr(md, '_s_cur_instance_using', None) or md
                    info = getattr(inst, 'm_facadeHeroInfo', None)
                    if info:
                        _on_change(self, list(info.keys()))
                except Exception:
                    pass
            return res

        cls._process_event_listener = _process_event_listener
        cls._stzb_facade_refresh_v2 = True
        print('[FORT_FACADE] mapping & controller patch applied')
    except Exception as exc:
        if attempt == 0:
            print('[FORT_FACADE] controller patch retry: %r' % (exc,))
        if attempt < 240:
            try:
                import threading
                threading.Timer(1.0, _stzb_building_controller_install, args=(attempt + 1,)).start()
            except Exception:
                pass


try:
    _stzb_fort_facade_model_install(0)
except Exception as _e:
    print('[FORT_FACADE] immediate install failed: %r' % (_e,))
