# -*- coding: utf-8 -*-
# 2026-12-21 连战播报（地图内 连战特效）探针 v2
# 目标：找出 5028 段6 部队行里 battle_effect 落在 MapArmyData 的哪个槽位
_sap_seen = set()
_sap_pkt = [0]

def _sap_snapshot(d, limit=1800):
    try:
        slots = getattr(type(d), '__slots__', ())
        out = []
        for s in slots:
            try:
                v = getattr(d, s)
            except Exception:
                v = '?'
            out.append('%s=%r' % (s, v))
        return ','.join(out)[:limit]
    except Exception as e:
        return 'snapshot-fail %r' % (e,)

def _sap_install(attempt=0):
    # ① 原始包：receiveNewArmyDataParam 收到什么
    try:
        from map_public.map_data_common import MapDataCommon
        if not getattr(MapDataCommon, '_sap_hooked_pkt', False):
            orig_pkt = MapDataCommon.receiveNewArmyDataParam
            def pkt(self, *a, **kw):
                try:
                    if _sap_pkt[0] < 3:
                        _sap_pkt[0] += 1
                        _stzb_report('SAP.pkt', ('nargs=%d ' % len(a)) + (' | '.join(repr(x)[:600] for x in a[:3])))
                except Exception:
                    pass
                return orig_pkt(self, *a, **kw)
            MapDataCommon.receiveNewArmyDataParam = pkt
            MapDataCommon._sap_hooked_pkt = True
    except Exception as e:
        try: _stzb_report('SAP.failpkt', repr(e))
        except Exception: pass

    # ② MapArmyData 实例化后的全槽位取值
    try:
        from map_public.map_data_structure import MapArmyData
        if not getattr(MapArmyData, '_sap_hooked', False):
            orig_init = MapArmyData.__init__
            def init(self, *a, **kw):
                orig_init(self, *a, **kw)
                try:
                    k = id(self)
                    if k not in _sap_seen and len(_sap_seen) < 3:
                        _sap_seen.add(k)
                        _stzb_report('SAP.init', 'args=%r' % (repr(a)[:300],) + ' | ' + _sap_snapshot(self))
                except Exception:
                    pass
            MapArmyData.__init__ = init
            MapArmyData._sap_hooked = True
    except Exception as e:
        try: _stzb_report('SAP.fail', repr(e))
        except Exception: pass

    # ③ 连战特效入口
    try:
        from land_battle_effect.land_battle_effect_mgr import LandBattleEffectMgr
        if not getattr(LandBattleEffectMgr, '_sap_hooked2', False):
            orig_rb = LandBattleEffectMgr._respondNotifyBattle
            def rb(self, *a, **kw):
                try:
                    _stzb_report('SAP.notifyBattle', 'args=%r' % (repr(a)[:500],))
                except Exception:
                    pass
                return orig_rb(self, *a, **kw)
            LandBattleEffectMgr._respondNotifyBattle = rb
            LandBattleEffectMgr._sap_hooked2 = True
    except Exception as e:
        try: _stzb_report('SAP.fail2', repr(e))
        except Exception: pass

try:
    import threading
    threading.Timer(6.0, _sap_install).start()
except Exception:
    pass
