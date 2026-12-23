# -*- coding: utf-8 -*-
# 征兵时必弹「体力上限 +50」飘字修复（客户端热更）。
# 根因：ArmyWholeView._onHeroUpdated 里
#   _playHeroEffect(newData.heroid_u, hasattr(newData, 'energy'))
# newData 是整行合并后的 AttrDict（缺失属性走 __getattr__ 返回 0，hasattr 恒为 True），
# 所以只要 Tb_hero 有更新（征兵回执 / 每秒征兵结算）就会播这条 0.5s 飘字，
# 与服务端推不推 energy 列无关。
# 处理：包一层 ArmyWholeView._showTextEffect，把内容为「体力上限 …」的飘字吞掉，
# 武将入阵动效 / 音效 / 列表刷新等其它逻辑一律不动。


def _stzb_energy_tip_skip(s, tips_text):
    if not isinstance(s, str):
        return False
    try:
        if tips_text and tips_text in s:
            return True
        return u'\u4f53\u529b\u4e0a\u9650' in s
    except Exception:
        return False


def _stzb_army_energy_tip_install(attempt=0):
    try:
        mod = __import__('army.army_city_overview.army_whole_view_new', fromlist=['ArmyWholeView'])
        cls = getattr(mod, 'ArmyWholeView', None)
    except Exception as exc:
        if attempt in (0, 20):
            print('[ENERGY_TIP] import not ready: %r' % (exc,))
        if attempt < 120:
            import threading
            threading.Timer(1.0, _stzb_army_energy_tip_install, args=(attempt + 1,)).start()
        return
    if cls is None or getattr(cls, '_stzb_energy_tip_guarded', False):
        return
    desc = None
    for k in getattr(cls, '__mro__', ()):
        if '_showTextEffect' in k.__dict__:
            desc = k.__dict__['_showTextEffect']
            break
    if desc is None:
        if attempt < 120:
            import threading
            threading.Timer(1.0, _stzb_army_energy_tip_install, args=(attempt + 1,)).start()
        return
    is_sm = isinstance(desc, staticmethod)
    is_cm = isinstance(desc, classmethod)
    orig = desc.__func__ if (is_sm or is_cm) else desc
    if not callable(orig):
        return
    tips_text = ''
    try:
        lang = getattr(mod, 'Language', None)
        tips_text = str(getattr(lang, 'ARMY_ENERGY_MAX_TIPS', '') or '') if lang is not None else ''
    except Exception:
        tips_text = ''

    def _guarded_show_text_effect(self, *args, **kwargs):
        try:
            for a in args:
                if _stzb_energy_tip_skip(a, tips_text):
                    return None
            for v in kwargs.values():
                if _stzb_energy_tip_skip(v, tips_text):
                    return None
        except Exception:
            pass
        if is_sm:
            return orig(*args, **kwargs)
        if is_cm:
            return orig(cls, *args, **kwargs)
        return orig(self, *args, **kwargs)

    cls._showTextEffect = _guarded_show_text_effect
    cls._stzb_energy_tip_guarded = True
    print('[ENERGY_TIP] ArmyWholeView energy max float text suppressed')


try:
    import threading
    threading.Timer(3.0, _stzb_army_energy_tip_install).start()
except Exception as _e:
    print('[ENERGY_TIP] schedule failed: %r' % (_e,))