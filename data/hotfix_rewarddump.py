# -*- coding: utf-8 -*-
# 任务奖励 id 取证：把任务表里那些「服务端不认识」的奖励 id 拿到客户端配置里问一遍，
# 确认它们到底是 道具 / 资源 / 武将卡 / 战法 / 奖励包。结果通过 _stzb_report 回传。
# 纯只读，不改客户端任何状态。

_RWD_IDS = [567, 1000420308, 1000430308, 1000440508, 200187019, 200638019, 200639019,
            2000100014, 18, 77, 230010412]
_RWD_DONE = [False]


def _rwd_str(v):
    try:
        s = str(v)
    except Exception:
        s = '<unprintable>'
    return s[:260]


def _rwd_probe(attempt=0):
    if _RWD_DONE[0]:
        return
    try:
        from db_data import cfg_data
    except Exception:
        if attempt < 40:
            try:
                import game3d
                game3d.delay_exec(1.0, lambda: _rwd_probe(attempt + 1))
            except Exception:
                pass
        return
    try:
        CfgIndex = getattr(cfg_data, 'CfgIndex', None)
        CfgData = getattr(cfg_data, 'CfgData', None)
        tables = []
        for holder_name, holder in (('CfgData', CfgData), ('CfgIndex', CfgIndex)):
            if holder is None:
                continue
            names = []
            try:
                names = [n for n in dir(holder) if n.lower().startswith('tb_cfg')]
            except Exception:
                names = []
            for n in names:
                try:
                    v = getattr(holder, n)
                except Exception:
                    continue
                if callable(v) and not isinstance(v, type):
                    continue
                try:
                    tables.append('%s.%s=%d' % (holder_name, n, len(v)))
                except Exception:
                    pass
        _stzb_report('RWD_TABLES', ','.join(tables)[:1500])

        getters = []
        for holder in (CfgIndex, CfgData):
            if holder is None:
                continue
            for n in dir(holder):
                if not n.lower().startswith('get'):
                    continue
                try:
                    fn = getattr(holder, n)
                except Exception:
                    continue
                if callable(fn):
                    getters.append(n)
        _stzb_report('RWD_GETTERS', ','.join(sorted(set(getters)))[:1500])

        names = ('getTbCfgGoods', 'getTbCfgItem', 'getTbCfgAward', 'getTbCfgAwardGroup',
                 'getTbCfgRes', 'getTbCfgTask', 'getTbCfgCard', 'getTbCfgCardPack',
                 'getTbCfgHero', 'getTbCfgDrop', 'getTbCfgReward', 'getTbCfgItemObtain')
        for pid in _RWD_IDS:
            hits = []
            for gname in names:
                fn = None
                for holder in (CfgIndex, CfgData):
                    if holder is None:
                        continue
                    fn = getattr(holder, gname, None)
                    if callable(fn):
                        break
                if not callable(fn):
                    continue
                try:
                    r = fn(pid)
                except Exception:
                    continue
                if r:
                    hits.append(gname + '=' + _rwd_str(r))
            _stzb_report('RWD_%d' % pid, ('|'.join(hits) if hits else 'NONE'))
        _RWD_DONE[0] = True
    except Exception:
        import traceback
        _stzb_report('RWD_EXC', traceback.format_exc()[-1200:])


def _rwd_start():
    try:
        import game3d
        game3d.delay_exec(8.0, _rwd_probe)
    except Exception:
        pass


_rwd_start()
