# Filter one-click troop unlock materials by troop family before the native result cap.
# 官方 isHeroMatchHeroTypeUnlock 是实例方法 (self, heroUid, unlockID)，不是静态方法。
def _stzb_troop_unlock_install(attempt=0):
    try:
        from db_data.hero_data import HeroData
        from db_data.cfg_data import CfgData
        if getattr(HeroData, '_stzb_troop_unlock_family_filter', False):
            return

        original = HeroData.isHeroMatchHeroTypeUnlock

        def base_type(value):
            value = int(value)
            return value if value <= 3 else value % 10

        def matches(self, hero_uid, unlock_id):
            allowed = original(self, hero_uid, unlock_id)
            if not allowed:
                return False
            try:
                rule = CfgData.getTbCfgHeroTypeUnlock(unlock_id)
                if int(rule.hero_count) <= 1:
                    return True
                target_type = int(unlock_id) // 100
                hero = HeroData.getHeroInfo(hero_uid)
                return base_type(hero.hero_type) == base_type(target_type)
            except Exception as error:
                print('[兵种解锁] 材料筛选异常 %r' % (error,))
                # Keep the native quality/country filters if the client config shape differs.
                return allowed

        HeroData.isHeroMatchHeroTypeUnlock = matches
        HeroData._stzb_troop_unlock_family_filter = True
        print('[兵种解锁] 已启用同系列材料筛选')
    except Exception as error:
        if attempt < 60:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_troop_unlock_install(attempt + 1))
            except Exception:
                pass
        else:
            print('[兵种解锁] 材料筛选初始化失败 %r' % (error,))


try:
    import game3d
    game3d.delay_exec(1.0, _stzb_troop_unlock_install)
except Exception:
    pass
