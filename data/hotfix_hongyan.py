# -*- coding: utf-8 -*-
# Remove the lifetime recruitment cap from Hongyan packs and their children.
_STZB_HONGYAN_PACKS = frozenset((518, 519, 520, 527, 701, 708, 709, 711, 715, 716, 725, 728))
_STZB_HONGYAN_CURRENCY_LOGGED = set()


def _stzb_hongyan_rewrite_price(value, key=''):
    key = str(key).lower()
    if isinstance(value, list):
        if (len(value) == 2 and isinstance(value[0], int) and value[0] == 98 and
                isinstance(value[1], int) and value[1] > 0):
            return [96, value[1]], True
        changed = False
        for index, item in enumerate(value):
            replacement, item_changed = _stzb_hongyan_rewrite_price(item, key)
            if item_changed:
                value[index] = replacement
                changed = True
        return value, changed
    if isinstance(value, tuple):
        if (len(value) == 2 and isinstance(value[0], int) and value[0] == 98 and
                isinstance(value[1], int) and value[1] > 0):
            return (96, value[1]), True
        result = []
        changed = False
        for item in value:
            replacement, item_changed = _stzb_hongyan_rewrite_price(item, key)
            result.append(replacement)
            changed = changed or item_changed
        return tuple(result), changed
    if isinstance(value, dict):
        changed = False
        for name in list(value.keys()):
            replacement, item_changed = _stzb_hongyan_rewrite_price(value[name], name)
            if item_changed:
                value[name] = replacement
                changed = True
        return value, changed
    if isinstance(value, str) and any(token in key for token in
            ('cost', 'price', 'consume', 'currency', 'hufu', 'yufu')):
        replacement = value.replace('98,', '96,')
        return replacement, replacement != value
    if isinstance(value, int) and value == 98 and any(token in key for token in
            ('cost', 'price', 'consume', 'currency', 'hufu', 'yufu')):
        return 96, True
    return value, False


def _stzb_hongyan_set_price_currency(row, pack_id):
    changed = False
    if isinstance(row, dict):
        fields = list(row.items())
    else:
        fields = []
        for name in dir(row):
            if name.startswith('_'):
                continue
            try:
                value = getattr(row, name)
            except Exception:
                continue
            if not callable(value):
                fields.append((name, value))
    for name, value in fields:
        field_name = str(name).lower()
        # CfgData field names differ between client builds. Rewrite the exact
        # [[98, amount]] currency pair anywhere on the red-pack row instead of
        # depending on a particular generated field name.
        replacement, item_changed = _stzb_hongyan_rewrite_price(value, field_name)
        if not item_changed:
            continue
        changed = True
        if replacement is value:
            continue
        try:
            if isinstance(row, dict):
                row[name] = replacement
            else:
                setattr(row, name, replacement)
        except Exception:
            pass
    if changed and pack_id not in _STZB_HONGYAN_CURRENCY_LOGGED:
        _STZB_HONGYAN_CURRENCY_LOGGED.add(pack_id)
        print('[HONGYAN] pack %s now charges Fourtong Yufu' % pack_id)
    return changed


def _stzb_hongyan_unlimit(row):
    if row is None:
        return row
    try:
        if isinstance(row, dict):
            pack_id = int(row.get('refresh_way_id', 0) or 0)
        else:
            pack_id = int(getattr(row, 'refresh_way_id', 0) or 0)
        if pack_id in _STZB_HONGYAN_PACKS:
            _stzb_hongyan_set_price_currency(row, pack_id)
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
    print('[HONGYAN] recruitment cap removed')


try:
    _stzb_hongyan_install()
except Exception as exc:
    print('[HONGYAN] install failed', repr(exc))
