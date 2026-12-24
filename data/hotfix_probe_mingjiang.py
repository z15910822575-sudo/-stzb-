# -*- coding: utf-8 -*-
# Read-only one-shot probe: why 名将(801) / 开国之才(1910) vanish from the recruit list.
# Py2.7 safe. Reports through _mj_report() from the hotfix prelude.
import sys as _mj_sys
import time as _mj_time
import threading as _mj_threading

_MJ_DONE = [False]


def _mj_report(tag, msg):
    try:
        print('[MJ] ' + str(tag) + ' ' + str(msg))
    except Exception:
        pass
    try:
        _stzb_report(tag, msg)
    except Exception as e:
        try:
            print('[MJ] report fail %r' % (e,))
        except Exception:
            pass



def _mj_find(name):
    for mod in list(_mj_sys.modules.values()):
        try:
            val = getattr(mod, name, None)
        except Exception:
            continue
        if val is not None:
            return val
    return None


def _mj_repr(val, limit=700):
    try:
        out = repr(val)
    except Exception:
        out = '<repr-error>'
    if len(out) > limit:
        out = out[:limit] + '...'
    return out


def _mj_call(obj, name, *args):
    if obj is None:
        return 'NOOBJ'
    fn = getattr(obj, name, None)
    if not callable(fn):
        return 'NOFN'
    try:
        return _mj_repr(fn(*args), 500)
    except Exception:
        try:
            import traceback as _mj_tb
            return 'ERR:' + _mj_repr(_mj_tb.format_exc(), 1400)
        except Exception:
            return 'ERR:' + _mj_repr(_mj_sys.exc_info()[1], 200)


def _mj_patch_list():
    # Wrap the recruit-page list builder so we can see exactly which cells it produced.
    try:
        mod = __import__('card_summon.card_summon_content_list', {}, {},
                         ['CardSummonContentList'])
        cls = getattr(mod, 'CardSummonContentList')
        if getattr(cls, '_mj_patched', False):
            return
        orig = cls._updateSummonList

        def _mj_wrapped(self, *args, **kwargs):
            try:
                res = orig(self, *args, **kwargs)
            except Exception:
                try:
                    import traceback as _mj_tb
                    _mj_report('MJ_UI_ERR', _mj_repr(_mj_tb.format_exc(), 1500))
                except Exception:
                    pass
                raise
            try:
                items = getattr(self, '_summonList', None)
                if items is None:
                    items = getattr(self, 'summonList', None)
                brief = []
                try:
                    for it in list(items or []):
                        brief.append(getattr(it, 'cardExtractId', None) or
                                     getattr(it, 'extractId', None) or
                                     getattr(it, 'card_pack_id', None) or
                                     getattr(it, 'id', repr(it)[:40]))
                except Exception:
                    brief = [repr(items)[:600]]
                _mj_report('MJ_UI', 'cells=' + _mj_repr(brief, 900))
            except Exception:
                _mj_report('MJ_UI_EXC', _mj_repr(_mj_sys.exc_info()[1], 300))
            return res

        cls._updateSummonList = _mj_wrapped
        cls._mj_patched = True
        _mj_report('MJ_PATCH', 'ok')
    except Exception:
        _mj_report('MJ_PATCH_ERR', _mj_repr(_mj_sys.exc_info()[1], 300))


def _stzb_mingjiang_probe():
    try:
        csd = _mj_find('CardSummonData')
        atd = _mj_find('AllTableData')
        rows = getattr(atd, 'user_card_extract', None) if atd is not None else None
        keys = []
        if rows is not None:
            try:
                keys = list(rows.keys())
            except Exception:
                keys = []
        if csd is None or not keys:
            raise RuntimeError('not ready')
        _MJ_DONE[0] = True

        consts = []
        for name in ('REFRESH_WAY_ID_OF_MINGJIANG',
                     'EXPERIENCE_UP_KAI_GUO_ZHI_CAI_CARD_EX_ID',
                     'WARFARE_MING_JIANG_CARD_EXTRACT_ID',
                     'SEASON_2_MING_JIANG_CARD_EXTRACT',
                     'CARD_EXTRA_REOPEN_BEGIN'):
            consts.append('%s=%s' % (name, _mj_repr(_mj_find(name), 40)))
        _mj_report('MJ_CONST', ';'.join(consts))
        _mj_report('MJ_TIME', 'client=%d tz=%s' % (int(_mj_time.time()),
                                                     _mj_repr(_mj_time.tzname)))

        uid_text = _mj_call(csd, 'getMingjiangUID')
        _mj_report('MJ_GATE', 'uid=%s valid48100=%s valid48102=%s' % (
            uid_text,
            _mj_call(csd, 'is_mingjiang_valid', 48100),
            _mj_call(csd, 'is_mingjiang_valid', 48102)))
        try:
            import inspect as _mj_inspect
            for mn in ('is_mingjiang_valid', 'isExtractCardValid', 'getCardSummonList',
                       'getExtractCardInfo', 'calcRotateExtractId', 'getMingjiangUID'):
                _mj_report('MJ_SIG', mn + ': ' + _mj_repr(_mj_inspect.signature(getattr(csd, mn)), 200))
        except Exception:
            _mj_report('MJ_SIG', 'inspect fail: ' + _mj_repr(_mj_sys.exc_info()[1], 200))

        sp = _mj_find('SysParamData')
        season = ['SysParamData=%s' % ('found' if sp is not None else 'none')]
        for fn in ('isExIOSeason', 'isInvitationSeason', 'isS1Season', 'isSeason2'):
            season.append('%s=%s' % (fn, _mj_call(sp, fn)))
        _mj_report('MJ_SEASON', ';'.join(season))

        key_text = []
        try:
            key_text = [str(k) for k in sorted([int(k) for k in keys])]
        except Exception:
            key_text = [str(k) for k in keys]
        _mj_report('MJ_ROWS', 'n=%d %s' % (len(key_text), ','.join(key_text)))

        detail = []
        for key in keys:
            try:
                row = rows[key]
                detail.append('%s:rw=%s:tot=%s:used=%s' % (
                    key,
                    getattr(row, 'refresh_way_id', '?'),
                    getattr(row, 'total_count', '?'),
                    getattr(row, 'used_count_total', '?')))
            except Exception:
                detail.append('%s:ERR' % (key,))
        for i in range(0, len(detail), 10):
            _mj_report('MJ_ROWD', ' '.join(detail[i:i + 10]))

        cfgdata = _mj_find('CfgData')
        for eid in (801, 1910):
            item = 'eid=%d' % eid
            if cfgdata is not None:
                try:
                    cfg = cfgdata.getTbCfgCardExtract(eid)
                    item += (' name=%s cat=%s type=%s always=%s cond=%s begin=%s '
                             'end=%s valid=%s parent=%s') % (
                        getattr(cfg, 'refresh_name', '?'),
                        getattr(cfg, 'category', '?'),
                        getattr(cfg, 'extract_type', '?'),
                        getattr(cfg, 'always_show', '?'),
                        getattr(cfg, 'condition_available', '?'),
                        getattr(cfg, 'begin_time', '?'),
                        getattr(cfg, 'end_time', '?'),
                        getattr(cfg, 'valid_time', '?'),
                        getattr(cfg, 'parent_extract_id', '?'))
                except Exception:
                    item += ' CFG_ERR:' + _mj_repr(_mj_sys.exc_info()[1], 200)
            _mj_report('MJ_CFG', item)

        for uid in (48100, 48102):
            try:
                row = rows[uid]
            except Exception:
                row = None
            _mj_report('MJ_VALID', 'uid=%d row=%s -> %s' % (
                uid, _mj_repr(row, 300), _mj_call(csd, 'isExtractCardValid', row)))
        for eid in (801, 1910):
            _mj_report('MJ_VALID2', 'eid=%d -> %s' % (eid, _mj_call(csd, 'isExtractCardValid', eid)))

        _mj_report('MJ_LIST', 'list=' + _mj_call(csd, 'getCardSummonList'))
        _mj_patch_list()
    except Exception:
        pass


def _mj_start(attempt=0):
    if _MJ_DONE[0]:
        _mj_patch_list()
        return
    _stzb_mingjiang_probe()
    if not _MJ_DONE[0] and attempt < 90:
        timer = _mj_threading.Timer(2.0, _mj_start, (attempt + 1,))
        timer.daemon = True
        timer.start()


try:
    _mj_timer = _mj_threading.Timer(3.0, _mj_start)
    _mj_timer.daemon = True
    _mj_timer.start()
except Exception:
    pass
