# 独立动态画像没有绑定静态画像，拥有后允许从外观页直接使用。
def _stzb_dynamic_skin_owned_install(attempt=0):
    try:
        from db_data.hero_data import HeroData
        from db_data.hero_cfg_data import HeroCfgData
        if getattr(HeroData, '_stzb_dynamic_skin_owned_installed', False):
            return
        original = HeroData._getBorderOpType
        def op_type(cls, borderCfgId, judgeCfgId, currentBorderCfgId,
                    isBorderType, isInArmy, *args, **kwargs):
            state = original(borderCfgId, judgeCfgId, currentBorderCfgId,
                             isBorderType, isInArmy, *args, **kwargs)
            try:
                if (not isBorderType and state == 6
                        and HeroCfgData.isDynamic2DHeroFacadeCard(borderCfgId)
                        and not HeroCfgData.getHeroIconID(borderCfgId)
                        and cls.hasGotFacadeByCfgId(borderCfgId, judgeCfgId)):
                    # 与默认画像的可使用状态一致，保留上阵轮换的原生逻辑。
                    return 1
            except Exception:
                pass
            return state
        HeroData._getBorderOpType = classmethod(op_type)
        HeroData._stzb_dynamic_skin_owned_installed = True
    except Exception:
        if attempt < 120:
            import threading
            timer = threading.Timer(2.0, _stzb_dynamic_skin_owned_install, (attempt + 1,))
            timer.daemon = True
            timer.start()
try:
    import threading
    _stzb_dynamic_skin_owned_timer = threading.Timer(2.0, _stzb_dynamic_skin_owned_install)
    _stzb_dynamic_skin_owned_timer.daemon = True
    _stzb_dynamic_skin_owned_timer.start()
except Exception:
    pass
