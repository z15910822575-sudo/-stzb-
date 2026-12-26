# -*- coding: utf-8 -*-
# Red-face packs use Fourtong Yufu on this private server.
# Route currency id 96 through the player's Fourtong Yufu balance. The client's
# icon/name tables only contain the native tiger-talisman entry 98, so bridge
# presentation lookups back to 98 while the native draw checks keep id 96.
_STZB_HONGYAN_PACKS = frozenset((518, 519, 520, 527, 701, 708, 709, 711, 715, 716, 725, 728))
_STZB_ZHUZI_PACKS = frozenset((521, 522, 523, 529, 717, 718, 727, 729))
_STZB_HONGYAN_CURRENCY_LOGGED = set()
_STZB_HONGYAN_FIVE_LOGGED = set()
import threading
_STZB_HONGYAN_JUDGE_SCOPE = threading.local()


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
        replacement, item_changed = _stzb_hongyan_rewrite_price(value, str(name).lower())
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
        print('[HONGYAN] pack %s client draw type set to Fourtong Yufu' % pack_id)
    return changed


def _stzb_hongyan_unlimit(row):
    if row is None:
        return row
    try:
        if isinstance(row, dict):
            pack_id = int(row.get('refresh_way_id', 0) or 0)
        else:
            pack_id = int(getattr(row, 'refresh_way_id', 0) or 0)
        if pack_id in _STZB_HONGYAN_PACKS or pack_id in _STZB_ZHUZI_PACKS:
            # 红颜/诸子均按四通玉符(96)结算，图标展示仍由 96→98 桥接显示虎符。
            _stzb_hongyan_set_price_currency(row, pack_id)
            is_dict = isinstance(row, dict)
            if pack_id in _STZB_HONGYAN_PACKS:
                # CardSummonData treats total_count <= 0 as unlimited.
                (row.__setitem__('total_count', 0) if is_dict else setattr(row, 'total_count', 0))
            # 五连：红颜/诸子全系列补 refresh_n + refresh_cost_n（单抽价不变）。
            five_cost = [[96, 1990]]
            (row.__setitem__('refresh_n', 5) if is_dict else setattr(row, 'refresh_n', 5))
            (row.__setitem__('refresh_cost_n', five_cost) if is_dict else setattr(row, 'refresh_cost_n', five_cost))
            if pack_id not in _STZB_HONGYAN_FIVE_LOGGED:
                _STZB_HONGYAN_FIVE_LOGGED.add(pack_id)
                try:
                    _stzb_report('HY5', 'pack=%s five-draw config set' % pack_id)
                except Exception:
                    pass
    except Exception as exc:
        print('[HONGYAN] config update failed', repr(exc))
    return row


def _stzb_hongyan_install_config(attempt=0):
    import sys
    mod = sys.modules.get('db_data.cfg_data')
    cfg = getattr(mod, 'CfgData', None) if mod else None
    getter = getattr(cfg, 'getTbCfgCardExtract', None) if cfg else None
    if cfg is None or not callable(getter):
        if attempt < 240:
            import threading
            threading.Timer(.25, _stzb_hongyan_install_config, args=(attempt + 1,)).start()
        return
    if getattr(cfg, '_stzb_hongyan_config_patch', False):
        return

    def get_card_extract(*args, **kwargs):
        return _stzb_hongyan_unlimit(getter(*args, **kwargs))

    # The native getter is already bound. Keep the same calling convention
    # for both class and instance access.
    cfg.getTbCfgCardExtract = staticmethod(get_card_extract)
    cfg._stzb_hongyan_config_patch = True
    print('[HONGYAN] Fourtong Yufu draw prices and unlimited pack rows installed')


def _stzb_hongyan_is_96(value):
    try:
        return int(value) == 96
    except Exception:
        return False


def _stzb_hongyan_rewrite_96(args, kwargs):
    new_args = tuple(98 if _stzb_hongyan_is_96(value) else value for value in args)
    new_kwargs = dict(kwargs)
    for key, value in list(new_kwargs.items()):
        if _stzb_hongyan_is_96(value):
            new_kwargs[key] = 98
    return new_args, new_kwargs


def _stzb_hongyan_yufu_balance(UserData):
    try:
        get_instance = getattr(UserData, 'getInstance', None)
        user_data = get_instance() if callable(get_instance) else UserData
        value = getattr(user_data, 'yuanbao', None)
        if callable(value):
            value = value()
        if value is None:
            value = getattr(user_data, 'yuan_bao_cur', 0)
        return max(0, int(value or 0))
    except Exception as exc:
        print('[HONGYAN] could not read Fourtong Yufu balance', repr(exc))
        return 0


def _stzb_hongyan_patch_display_method(cls, name):
    descriptor = cls.__dict__.get(name)
    if descriptor is None:
        descriptor = getattr(cls, name, None)
    if isinstance(descriptor, staticmethod):
        original = descriptor.__func__
        descriptor_kind = 'static'
    elif isinstance(descriptor, classmethod):
        original = descriptor.__func__
        descriptor_kind = 'class'
    else:
        original = descriptor
        descriptor_kind = 'instance'
    if not callable(original):
        return False
    if getattr(original, '_stzb_hongyan_yufu_display', False):
        return True

    def wrapped(*args, **kwargs):
        if any(_stzb_hongyan_is_96(value) for value in args) or any(
                _stzb_hongyan_is_96(value) for value in kwargs.values()):
            new_args, new_kwargs = _stzb_hongyan_rewrite_96(args, kwargs)
            return original(*new_args, **new_kwargs)
        return original(*args, **kwargs)

    try:
        wrapped.__name__ = getattr(original, '__name__', name)
    except Exception:
        pass
    wrapped._stzb_hongyan_yufu_display = True
    if descriptor_kind == 'static':
        setattr(cls, name, staticmethod(wrapped))
    elif descriptor_kind == 'class':
        setattr(cls, name, classmethod(wrapped))
    else:
        setattr(cls, name, wrapped)
    return True


def _stzb_hongyan_patch_summon_res(cls, UserData):
    # getSummonResNums owns the native cost lookup. It is a class method,
    # not a module-level getPlayerRes function.
    descriptor = cls.__dict__.get('getSummonResNums')
    if isinstance(descriptor, classmethod):
        original, bind, index = descriptor.__func__, classmethod, 1
    elif isinstance(descriptor, staticmethod):
        original, bind, index = descriptor.__func__, staticmethod, 0
    else:
        original, bind, index = descriptor, lambda fn: fn, 1
    if not callable(original):
        return False
    if getattr(original, '_stzb_hongyan_yufu_balance', False):
        return True

    def wrapped(*args, **kwargs):
        cost_type = args[index] if len(args) > index else kwargs.get('costType')
        if _stzb_hongyan_is_96(cost_type):
            return _stzb_hongyan_yufu_balance(UserData)
        # The native judge also checks whether automatic jade-to-tiger
        # conversion is possible. Red-face draws already spend jade directly.
        if cost_type == 98 and getattr(_STZB_HONGYAN_JUDGE_SCOPE, 'direct_yufu', False):
            return float('inf')
        return original(*args, **kwargs)

    try:
        wrapped.__name__ = getattr(original, '__name__', 'getSummonResNums')
    except Exception:
        pass
    wrapped._stzb_hongyan_yufu_balance = True
    setattr(cls, 'getSummonResNums', bind(wrapped))
    return True


def _stzb_hongyan_patch_res_count(UserData):
    # Recruit cells call UserData.getResCountByType(96) to compare against the
    # pack cost. The native table has no entry 96 and raises, which aborts the
    # whole summon-cell loop (packs after that cell never render).
    original = getattr(UserData, 'getResCountByType', None)
    if not callable(original):
        return False
    if getattr(original, '_stzb_hongyan_yufu_count', False):
        return True

    def wrapped(*args, **kwargs):
        if any(_stzb_hongyan_is_96(value) for value in args) or any(
                _stzb_hongyan_is_96(value) for value in kwargs.values()):
            return _stzb_hongyan_yufu_balance(UserData)
        return original(*args, **kwargs)

    try:
        wrapped.__name__ = getattr(original, '__name__', 'getResCountByType')
    except Exception:
        pass
    wrapped._stzb_hongyan_yufu_count = True
    UserData.getResCountByType = wrapped
    return True


def _stzb_hongyan_show_tip(message):
    try:
        from core_framework.ui.tips_layer import TipsLayer
        TipsLayer.getInsance().show(message)
    except Exception as exc:
        print('[HONGYAN] could not show balance tip', repr(exc))


def _stzb_hongyan_patch_judge(CardOpRequest, CardSummonData, CfgData, UserData):
    original = getattr(CardOpRequest, 'judgeCardSummonCondition', None)
    if not callable(original):
        return False
    if getattr(original, '_stzb_hongyan_judge', False):
        return True

    def wrapped(self, summonCfgID, summonUID, summonOpType, *args, **kwargs):
        row = CfgData.getTbCfgCardExtract(summonCfgID)
        pack_id = int(getattr(row, 'refresh_way_id', 0) or 0) if row else 0
        if pack_id not in _STZB_HONGYAN_PACKS and pack_id not in _STZB_ZHUZI_PACKS:
            return original(self, summonCfgID, summonUID, summonOpType, *args, **kwargs)
        try:
            single = summonOpType == CardOpRequest.SUMMON_OP_TYPE_SINGLE
            cost_type, need = None, 0
            no_conversion = False
            if CardSummonData.isExtractCardUseRecruitLetter(summonUID, summonCfgID, single):
                no_conversion = True
            elif single:
                cost_type, need, free_count = CardSummonData.get_recruit_cost_info(
                    summonUID or summonCfgID, True, use_recruit_letter=False)
                if free_count > 0:
                    need = 0
                    no_conversion = True
            else:
                extract = CardSummonData.getExtractCardInfo(summonUID) if summonUID else None
                _, _, _, cost_type, need = self.getManySummonInfo(row, extract)
            if _stzb_hongyan_is_96(cost_type):
                balance = _stzb_hongyan_yufu_balance(UserData)
                if need > balance:
                    _stzb_hongyan_show_tip('四通玉符不足，还需%d四通玉符' % (need - balance))
                    return False
        except Exception as exc:
            print('[HONGYAN] draw balance check failed', repr(exc))
            _stzb_hongyan_show_tip('红颜招募暂不可用，请稍后重试')
            return False

        if not _stzb_hongyan_is_96(cost_type) and not no_conversion:
            return original(self, summonCfgID, summonUID, summonOpType, *args, **kwargs)

        # Preserve all native eligibility checks while skipping the unrelated
        # automatic conversion check for this direct Yufu purchase.
        previous = getattr(_STZB_HONGYAN_JUDGE_SCOPE, 'direct_yufu', False)
        _STZB_HONGYAN_JUDGE_SCOPE.direct_yufu = True
        try:
            return original(self, summonCfgID, summonUID, summonOpType, *args, **kwargs)
        finally:
            _STZB_HONGYAN_JUDGE_SCOPE.direct_yufu = previous

    wrapped._stzb_hongyan_judge = True
    CardOpRequest.judgeCardSummonCondition = wrapped
    return True


def _stzb_hongyan_install_ui(attempt=0):
    try:
        import card_summon.card_summon_ui_util as ui_module
        from user.user_data import UserData
        from card_display.card_op_request import CardOpRequest
        from card_summon.card_summon_data import CardSummonData
        from db_data.cfg_data import CfgData
        icon_ok = _stzb_hongyan_patch_display_method(
            ui_module.CardSummonUIUtil, 'getSummonCostIcon')
        name_ok = _stzb_hongyan_patch_display_method(
            ui_module.CardSummonUIUtil, 'getSummonCostName')
        balance_ok = _stzb_hongyan_patch_summon_res(ui_module.CardSummonUIUtil, UserData)
        res_count_ok = _stzb_hongyan_patch_res_count(UserData)
        judge_ok = _stzb_hongyan_patch_judge(CardOpRequest, CardSummonData, CfgData, UserData)
        if icon_ok and name_ok and balance_ok and res_count_ok and judge_ok:
            print('[HONGYAN] draw click checks Fourtong Yufu; native cost display retained')
            return
        raise RuntimeError('missing summon cost UI method')
    except Exception as exc:
        if attempt < 120:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_hongyan_install_ui(attempt + 1))
                return
            except Exception:
                pass
        print('[HONGYAN] client balance guard install failed', repr(exc))


try:
    _stzb_hongyan_install_config()
except Exception as exc:
    print('[HONGYAN] config install failed', repr(exc))

try:
    import game3d
    game3d.delay_exec(1.0, _stzb_hongyan_install_ui)
except Exception:
    _stzb_hongyan_install_ui()
