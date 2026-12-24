# -*- coding: utf-8 -*-
# Remove the lifetime recruitment cap from Hongyan packs and their children.
# Keep the native currency id (98) so the client can render and activate its
# recruitment controls. The server independently charges Fourtong Yufu.
_STZB_HONGYAN_PACKS = frozenset((518, 519, 520, 527, 701, 708, 709, 711, 715, 716, 725, 728))


def _stzb_hongyan_unlimit(row):
    if row is None:
        return row
    try:
        if isinstance(row, dict):
            pack_id = int(row.get('refresh_way_id', 0) or 0)
        else:
            pack_id = int(getattr(row, 'refresh_way_id', 0) or 0)
        if pack_id in _STZB_HONGYAN_PACKS:
            # CardSummonData treats total_count <= 0 as unlimited.
            if isinstance(row, dict):
                row['total_count'] = 0
            else:
                row.total_count = 0
    except Exception as exc:
        print('[HONGYAN] config update failed', repr(exc))
    return row


def _stzb_hongyan_install(attempt=0):
    import sys
    mod = sys.modules.get('db_data.cfg_data')
    cfg = getattr(mod, 'CfgData', None) if mod else None
    getter = getattr(cfg, 'getTbCfgCardExtract', None) if cfg else None
    if cfg is None or not callable(getter):
        if attempt < 240:
            import threading
            threading.Timer(.25, _stzb_hongyan_install, args=(attempt + 1,)).start()
        return
    if getattr(cfg, '_stzb_hongyan_unlimited', False):
        return

    def get_card_extract(*args, **kwargs):
        return _stzb_hongyan_unlimit(getter(*args, **kwargs))

    # The native getter is already bound. Keep the same calling convention
    # for both class and instance access.
    cfg.getTbCfgCardExtract = staticmethod(get_card_extract)
    cfg._stzb_hongyan_unlimited = True
    print('[HONGYAN] recruitment cap removed; native display currency preserved')


try:
    _stzb_hongyan_install()
except Exception as exc:
    print('[HONGYAN] install failed', repr(exc))
