# -*- coding: utf-8 -*-
# The native input gate blocks world zoom while the official newbie tasks are
# unfinished. Private-server characters may never complete those tasks.
def _stzb_install_world_map_gate(attempt=0):
    import sys
    import threading
    try:
        module = sys.modules.get('game_scene3d.map_scene.component.component_map_input')
        cls = getattr(module, 'ComponentMapInput', None) if module else None
        original = getattr(cls, '_user_data_zoomable', None) if cls else None
        if original is not None:
            if getattr(original, '_stzb_world_map_gate', False):
                return
            seen = [False]
            def zoomable(self, *args, **kwargs):
                result = original(self, *args, **kwargs)
                if not result:
                    self.m_cache_user_zoomable = True
                    if not seen[0]:
                        seen[0] = True
                        print('[WORLD_MAP] unlocked native newbie zoom gate')
                    return True
                return result
            zoomable._stzb_world_map_gate = True
            cls._user_data_zoomable = zoomable
            return
    except Exception as error:
        print('[WORLD_MAP] gate install error', repr(error))
    if attempt < 120:
        timer = threading.Timer(1.0, _stzb_install_world_map_gate, (attempt + 1,))
        timer.daemon = True
        timer.start()
try:
    import threading
    _stzb_map_gate_timer = threading.Timer(1.0, _stzb_install_world_map_gate)
    _stzb_map_gate_timer.daemon = True
    _stzb_map_gate_timer.start()
except Exception:
    pass
