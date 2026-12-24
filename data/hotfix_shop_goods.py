# -*- coding: utf-8 -*-
# 2026-12-24 四通玉符商店档位：6/30/98/198/328/648 元分别到账 600/3000/9800/19800/32800/64800，
# 首次购买双倍（首购额外再送同等数量）。客户端只改展示与首购标记，实际到账由服务端玩家中心订单发货控制。
_STZB_SHOP_TIERS = {
    1: 600,
    2: 3000,
    3: 9800,
    4: 19800,
    5: 32800,
    6: 64800,
}
_STZB_SHOP_NAMES = {
    1: u'600四通玉符',
    2: u'3000四通玉符',
    3: u'9800四通玉符',
    4: u'19800四通玉符',
    5: u'32800四通玉符',
    6: u'64800四通玉符',
}


def _stzb_shop_set(row, name, value):
    try:
        if isinstance(row, dict):
            row[name] = value
        else:
            setattr(row, name, value)
    except Exception:
        pass


def _stzb_shop_apply_rows():
    import sys
    mod = sys.modules.get('db_data.cfg_data')
    cfg = getattr(mod, 'CfgData', None) if mod else None
    if cfg is None:
        return False
    table = getattr(cfg, 'tb_cfg_goods', None)
    if not isinstance(table, dict):
        return False
    for gid, base in _STZB_SHOP_TIERS.items():
        row = table.get(gid)
        if row is None:
            row = table.get(str(gid))
        if row is None:
            continue
        _stzb_shop_set(row, 'name', _STZB_SHOP_NAMES[gid])
        _stzb_shop_set(row, 'yuan_bao_count', base)
        _stzb_shop_set(row, 'first_bonus', base)
    return True


def _stzb_shop_patch_cfg(cfg):
    if getattr(cfg, '_stzb_shop_goods_cfg_patched', False):
        return
    desc = cfg.__dict__.get('importTbCfg')
    try:
        if isinstance(desc, classmethod):
            original = desc.__func__
            def wrapped(cls, *args, **kwargs):
                result = original(cls, *args, **kwargs)
                try:
                    _stzb_shop_apply_rows()
                except Exception as exc:
                    print('[SHOPGOODS] reapply after import failed %r' % (exc,))
                return result
            setattr(cfg, 'importTbCfg', classmethod(wrapped))
        elif isinstance(desc, staticmethod):
            original = desc.__func__
            def wrapped(*args, **kwargs):
                result = original(*args, **kwargs)
                try:
                    _stzb_shop_apply_rows()
                except Exception as exc:
                    print('[SHOPGOODS] reapply after import failed %r' % (exc,))
                return result
            setattr(cfg, 'importTbCfg', staticmethod(wrapped))
    except Exception as exc:
        print('[SHOPGOODS] import hook failed %r' % (exc,))
    cfg._stzb_shop_goods_cfg_patched = True


def _stzb_shop_config_tick(attempt=0):
    import sys
    mod = sys.modules.get('db_data.cfg_data')
    cfg = getattr(mod, 'CfgData', None) if mod else None
    if cfg is None:
        if attempt < 600:
            try:
                import game3d
                game3d.delay_exec(0.25, lambda: _stzb_shop_config_tick(attempt + 1))
            except Exception:
                pass
        return
    _stzb_shop_patch_cfg(cfg)
    applied = False
    try:
        applied = _stzb_shop_apply_rows()
    except Exception as exc:
        print('[SHOPGOODS] apply failed %r' % (exc,))
    if applied:
        print('[SHOPGOODS] Fourtong Yufu tiers installed')
        return
    if attempt < 600:
        try:
            import game3d
            game3d.delay_exec(0.25, lambda: _stzb_shop_config_tick(attempt + 1))
        except Exception:
            pass


def _stzb_shop_patch_pay_list(attempt=0):
    try:
        import pay.pay_content_list as pay_list_mod
        cls = getattr(pay_list_mod, 'PayContentList', None)
        if cls is None:
            raise RuntimeError('PayContentList missing')
        desc = cls.__dict__.get('getGoodsItem')
        if desc is None:
            raise RuntimeError('getGoodsItem missing')
        if isinstance(desc, staticmethod):
            original, kind = desc.__func__, 'static'
        elif isinstance(desc, classmethod):
            original, kind = desc.__func__, 'class'
        else:
            original, kind = desc, 'instance'
        if not callable(original):
            raise RuntimeError('getGoodsItem not callable')
        if getattr(original, '_stzb_shop_amount_patched', False):
            return

        def wrapped(*args, **kwargs):
            try:
                _stzb_shop_apply_rows()
            except Exception:
                pass
            result = original(*args, **kwargs)
            try:
                gid = None
                item = None
                for arg in tuple(args) + tuple(kwargs.values()):
                    if gid is None and hasattr(arg, 'good_id'):
                        try:
                            gid = int(getattr(arg, 'good_id'))
                        except Exception:
                            gid = None
                    if item is None and isinstance(arg, dict) and 'pay_item/panel_icon/lb_count' in arg:
                        item = arg
                if gid in _STZB_SHOP_TIERS and item is not None:
                    node = item.get('pay_item/panel_icon/lb_count')
                    if node is not None and hasattr(node, 'setString'):
                        node.setString(str(_STZB_SHOP_TIERS[gid]))
            except Exception as exc:
                print('[SHOPGOODS] label update failed %r' % (exc,))
            return result

        wrapped.__name__ = getattr(original, '__name__', 'getGoodsItem')
        wrapped._stzb_shop_amount_patched = True
        if kind == 'static':
            setattr(cls, 'getGoodsItem', staticmethod(wrapped))
        elif kind == 'class':
            setattr(cls, 'getGoodsItem', classmethod(wrapped))
        else:
            setattr(cls, 'getGoodsItem', wrapped)
        print('[SHOPGOODS] PayContentList count display patched')
    except Exception as exc:
        if attempt in (0, 5, 30, 120):
            print('[SHOPGOODS] pay list patch attempt %s: %r' % (attempt, exc))
        if attempt < 240:
            try:
                import game3d
                game3d.delay_exec(1.0, lambda: _stzb_shop_patch_pay_list(attempt + 1))
            except Exception:
                pass


try:
    import game3d
    game3d.delay_exec(0.2, _stzb_shop_config_tick)
    game3d.delay_exec(1.0, _stzb_shop_patch_pay_list)
    print('[SHOPGOODS] bootstrap scheduled')
except Exception as error:
    print('[SHOPGOODS] bootstrap failed %r' % (error,))
