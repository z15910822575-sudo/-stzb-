# -*- coding: utf-8 -*-
# Route the five alliance military strategies through the private server.
def _stzb_install_union_military(attempt=0):
    try:
        import game3d
        from military_strategy.military_strategy_data import MilitaryStrategyData
        from core_framework.network.net_mgr import NetMgr
        if getattr(MilitaryStrategyData, '_stzb_military_bridge', False):
            return
        original = MilitaryStrategyData.requestStrategyStart
        def start(self, strategyID, wid, name, subUnionId=0):
            if int(strategyID) not in (10, 11, 12, 13, 14):
                return original(self, strategyID, wid, name, subUnionId)
            NetMgr.getInstance().send(3631, ['__stzb_union_military_v1__', strategyID, wid, name, subUnionId or 0])
        MilitaryStrategyData.requestStrategyStart = start
        MilitaryStrategyData._stzb_military_bridge = True
        _stzb_report('UNION_MILITARY', 'bridge installed')
    except Exception:
        if attempt < 60:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_install_union_military(attempt + 1))
            except Exception:
                pass

try:
    import game3d
    game3d.delay_exec(2.0, _stzb_install_union_military)
except Exception:
    pass
