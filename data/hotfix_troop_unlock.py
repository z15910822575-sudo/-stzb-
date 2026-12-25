# Filter one-click troop unlock materials by troop family before the native result cap.
# 官方 isHeroMatchHeroTypeUnlock 是 classmethod(cls, heroUid, unlockID)：类上和实例上调用都会先绑 cls。
# 上一版写成普通方法后，类上调用只送来 2 个实参 -> TypeError -> 兵种解锁面板直接打不开；
# 这里统一用 *args 接收，类调用/实例调用都能进，且原函数按同样实参透传。
def _stzb_troop_unlock_install(attempt=0):
    try:
        from db_data.hero_data import HeroData
        try:
            from db_data.cfg_data import CfgData
        except Exception:
            CfgData = None
        if getattr(HeroData, '_stzb_troop_unlock_family_filter', False):
            return

        original = HeroData.isHeroMatchHeroTypeUnlock

        def base_type(value):
            value = int(value)
            return value if value <= 3 else value % 10

        def hero_base(hero_uid):
            for name in ('getHeroType', 'getHeroTypeByHeroInfo'):
                getter = getattr(HeroData, name, None)
                if not getter:
                    continue
                try:
                    value = int(getter(hero_uid))
                except Exception:
                    continue
                if value > 0:
                    return base_type(value)
            try:
                info = HeroData.getHeroInfo(hero_uid)
            except Exception:
                info = None
            if info is not None:
                for attr in ('hero_type', 'heroType'):
                    value = int(getattr(info, attr, 0) or 0)
                    if value > 0:
                        return base_type(value)
            return None

        def is_five_star(hero_uid):
            # 官方口径：1 张 5 星不限兵种，10 张 4 星须同兵种系别
            try:
                return bool(HeroData.checkIsFiveStarHero(hero_uid))
            except Exception:
                pass
            try:
                return bool(HeroData.checkIsFiveStarHero(HeroData.getHeroInfo(hero_uid)))
            except Exception:
                return False

        def matches(*args):
            if len(args) < 2:
                return False
            hero_uid, unlock_id = args[-2], args[-1]
            try:
                allowed = original(*args)
            except TypeError:
                allowed = original(hero_uid, unlock_id)
            if not allowed:
                return False
            # 解锁方案要几张材料：1 张 = 5 星方案（不限系别），多张 = 同兵种系别
            need = 0
            if CfgData is not None:
                try:
                    need = int(getattr(CfgData.getTbCfgHeroTypeUnlock(unlock_id), 'hero_count', 0) or 0)
                except Exception:
                    need = 0
            if need == 1 or (need <= 0 and is_five_star(hero_uid)):
                return True
            try:
                current = hero_base(hero_uid)
                target = base_type(int(unlock_id) // 100)
            except Exception as error:
                print('CP TROOP UNLOCK FILTER skip %r' % (error,))
                return allowed
            # 取不到材料兵种时保留原生结果，避免误伤
            return allowed if current is None else current == target

        HeroData.isHeroMatchHeroTypeUnlock = classmethod(matches)
        HeroData._stzb_troop_unlock_family_filter = True
        print('CP TROOP UNLOCK FILTER v2 INSTALLED')
    except Exception as error:
        if attempt < 60:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_troop_unlock_install(attempt + 1))
            except Exception:
                pass
        else:
            print('CP TROOP UNLOCK FILTER init failed %r' % (error,))


try:
    import game3d
    game3d.delay_exec(1.0, _stzb_troop_unlock_install)
except Exception:
    pass
