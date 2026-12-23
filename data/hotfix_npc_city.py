# -*- coding: utf-8 -*-
# Select the legacy NPC city renderer on clients without the complete new city pack.
def _stzb_npc_city_renderer():
    try:
        from map_public.map_packet_res_checker import MapPacketResChecker
        MapPacketResChecker.check_new_npc_city_3d = classmethod(lambda cls: False)
        print('[NPC_CITY] legacy renderer selected')
        return True
    except Exception as exc:
        print('[NPC_CITY] renderer selection failed: %r' % (exc,))
        return False

if not _stzb_npc_city_renderer():
    import threading
    threading.Timer(0.5, _stzb_npc_city_renderer).start()
