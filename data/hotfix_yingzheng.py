# -*- coding: utf-8 -*-
# 嬴政(100999/法599999) 普通客户端热更注入（2026-12-26）
# 原理：等登录后配置表就绪，往已加载的 tb_cfg_hero / tb_cfg_skill / tb_cfg_hero_rect 的 data 字典
# 插入克隆行（字段按原 APK 补丁的 57 列口径改写），并把 local 字符串补进 G_MLT_STRING_TB。
import sys as _yz_sys


def _yz_log(tag, text):
    try:
        import socket, threading
        full = str(text)

        def _q(v):
            out = []
            for ch in v:
                o = ord(ch)
                if (48 <= o <= 57) or (65 <= o <= 90) or (97 <= o <= 122) or ch in '-_.~':
                    out.append(ch)
                else:
                    for b in ch.encode('utf-8', 'replace'):
                        out.append('%%%02X' % b)
            return ''.join(out)

        def _send(part, idx):
            try:
                path = '/api/client_log?tag=' + _q((str(tag) + '-' + str(idx))[:40]) + '&msg=' + _q(part[:1300])
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                try:
                    s.settimeout(5)
                    s.connect(('38.76.211.134', 11752))
                    req = ('GET ' + path + ' HTTP/1.0\r\nHost: 38.76.211.134:11752\r\nConnection: close\r\n\r\n').encode('utf-8')
                    s.sendall(req)
                    try:
                        s.recv(128)
                    except Exception:
                        pass
                finally:
                    try:
                        s.close()
                    except Exception:
                        pass
            except Exception:
                pass

        for i in range(0, max(len(full), 1), 1250):
            th = threading.Thread(target=_send, args=(full[i:i + 1250], i // 1250))
            th.daemon = True
            th.start()
    except Exception:
        pass


HERO_ID = 100999
SKILL_ID = 599999
TEMPLATE_HERO = 100771
TEMPLATE_SKILL = 200246

DESCRIPTION = ('定鼎：我军全体主动、追击战法发动率最低35%，每名武将首次受伤降低30%。'
               '扫六合：回合末按敌军成功发动的主动、追击次数获得伐诛，最多6层；每层使敌军主动、追击伤害降低7%，我军所有伤害提高5%。'
               '帝诏：满6层时，敌军非指挥战法发动率减半，我军伤害与恢复忽略30%的对应减免，嬴政获得不可驱散洞察。'
               '嬴政阵亡立即移除伐诛、帝诏和秦律。保底效果不叠加，不能解除控制。')
BRIEF = '建立一统规制，积累伐诛，满层颁布帝诏；嬴政阵亡时动态效果消失'
HERO_DESC = '千古一帝。秦始皇嬴政，统一六国，建立秦朝。本卡为群阵营原创XP限定试作。'


def _yz_names(row):
    cls = type(row)
    init = getattr(cls, '__init__', None)
    code = getattr(init, '__code__', None)
    if code is None:
        return []
    vn = list(code.co_varnames)
    argc = getattr(code, 'co_argcount', 0)
    if vn and vn[0] == 'self':
        vn = vn[1:]
        argc -= 1
    if argc > 0:
        vn = vn[:argc]
    return vn


def _yz_apply(base, diffs):
    """diffs: {index: value}; 返回改好的副本"""
    import copy
    names = _yz_names(base)
    if not names:
        raise RuntimeError('no constructor names for %r' % (type(base),))
    row = copy.copy(base)
    out = []
    for idx, val in diffs.items():
        if idx >= len(names):
            raise RuntimeError('idx %d beyond %d names' % (idx, len(names)))
        setattr(row, names[idx], val)
        out.append('%d:%s=%r' % (idx, names[idx], val if not isinstance(val, str) or len(val) < 20 else val[:18] + '...'))
    return row, out


def _yz_inject():
    import importlib
    mod = _yz_sys.modules.get('db_data.cfg_data')
    CfgData = getattr(mod, 'CfgData', None)
    hmod = _yz_sys.modules.get('db_data.hero_cfg_data')
    HCD = getattr(hmod, 'HeroCfgData', None)
    if CfgData is None or HCD is None:
        return 'not-ready'
    try:
        if CfgData.getTbCfgHero(TEMPLATE_HERO) is None:
            return 'not-ready'
    except Exception:
        return 'not-ready'

    # ---- hero row ----
    hm = importlib.import_module('db_data.cfg.tb_cfg_hero')
    hd = getattr(hm, 'data', None)
    if not isinstance(hd, dict):
        raise RuntimeError('hero data not dict')
    if HERO_ID not in hd:
        hero_diffs = {}
        new_head = [HERO_ID, u'嬴政', u'原创·XP限定', 5, 4, 35, 1, 3,
                    9000, 11000, 10000, 1500, 1200, 180, 280, 230, 25, 120, SKILL_ID]
        for i, v in enumerate(new_head):
            hero_diffs[i] = v
        hero_diffs[19] = HERO_DESC
        for i, v in enumerate([u'前259—前210', u'始皇帝', 0, 0, 0]):
            hero_diffs[20 + i] = v
        for i, v in enumerate([(1, 11, 21), 0, '', 0]):
            hero_diffs[25 + i] = v
        for i, v in enumerate([0, 1, 0, u'六合归一统#功业铸千秋', '', 0, 0, 0, 0, 0, 0, 0]):
            hero_diffs[32 + i] = v
        hero_diffs[36] = '10099901'  # head_icon_ids -> card_icon_10099901.png
        tail = [0, '', 0, 0, 0, 0, 0, 0, '']
        for i, v in enumerate(tail):
            hero_diffs[48 + i] = v
        row, changed = _yz_apply(hd[TEMPLATE_HERO], hero_diffs)
        hd[HERO_ID] = row
        try:
            if isinstance(getattr(HCD, '_s_heroCfgInfoDict', None), dict):
                HCD._s_heroCfgInfoDict.pop(HERO_ID, None)
        except Exception:
            pass
        try:
            _yz_log('YZX-HERO', 'injected names=%s changed=%s' % (_yz_names(hd[TEMPLATE_HERO])[:6], ','.join(changed)[:200]))
        except Exception:
            pass

    # ---- rect row ----
    rm = importlib.import_module('db_data.cfg.tb_cfg_hero_rect')
    rd = getattr(rm, 'data', None)
    if isinstance(rd, dict) and HERO_ID not in rd and TEMPLATE_HERO in rd:
        rrow, rchg = _yz_apply(rd[TEMPLATE_HERO], {0: HERO_ID})
        rd[HERO_ID] = rrow
        _yz_log('YZX-RECT', 'injected names=%s chg=%s' % (_yz_names(rd[TEMPLATE_HERO])[:4], ','.join(rchg)))

    # ---- skill row ----
    sm = importlib.import_module('db_data.cfg.tb_cfg_skill')
    sd = getattr(sm, 'data', None)
    if isinstance(sd, dict) and SKILL_ID not in sd and TEMPLATE_SKILL in sd:
        skill_diffs = {0: SKILL_ID, 1: u'天下归一', 2: DESCRIPTION}
        for i, v in enumerate([2, 0, 0, 5, 0, 100, 100, 20024601]):
            skill_diffs[5 + i] = v
        for i, v in enumerate([0, '4,', '', 'S', '', BRIEF]):
            skill_diffs[16 + i] = v
        srow, schg = _yz_apply(sd[TEMPLATE_SKILL], skill_diffs)
        sd[SKILL_ID] = srow
        _yz_log('YZX-SKILL', 'injected names=%s chg=%s' % (_yz_names(sd[TEMPLATE_SKILL])[:8], ','.join(schg)[:220]))

    # ---- mlt strings ----
    for mn, pairs in (
        ('sea.multi_string.cn.mlt_cfgs.tb_cfg_hero', {
            'cfg_hero#name#嬴政': u'嬴政',
            'cfg_hero#second_name#始皇帝': u'始皇帝',
            'cfg_hero#description#%s' % HERO_DESC: HERO_DESC,
            'cfg_hero#birth_and_death_year#前259—前210': u'前259—前210',
            'cfg_hero#share_description#六合归一统#功业铸千秋': u'六合归一统#功业铸千秋',
        }),
        ('sea.multi_string.cn.mlt_cfgs.tb_cfg_skill', {
            'cfg_skill#name#天下归一': u'天下归一',
            'cfg_skill#description#%s' % DESCRIPTION: DESCRIPTION,
            'cfg_skill#brief_description#%s' % BRIEF: BRIEF,
        }),
    ):
        try:
            mm = importlib.import_module(mn)
            d = getattr(mm, 'G_MLT_STRING_TB', None)
            if isinstance(d, dict):
                for k, v in pairs.items():
                    d[k] = v
                _yz_log('YZX-STR', '%s ok len=%d hasname=%s' % (mn.split('.')[-2], len(d), ('cfg_hero#name#嬴政' in d) if 'hero' in mn else ('cfg_skill#name#天下归一' in d)))
            else:
                _yz_log('YZX-STR', '%s type=%s' % (mn, type(d).__name__))
        except Exception as e:
            _yz_log('YZX-STR-ERR', '%s %r' % (mn, e))

    # ---- verify ----
    out = {}
    try:
        r = CfgData.getTbCfgHero(HERO_ID)
        out['getTbCfgHero'] = '%s/%s/%s/%s/%s' % (
            getattr(r, 'heroid', None), getattr(r, 'name', None), getattr(r, 'quality', None),
            getattr(r, 'cost', None), getattr(r, 'skill_init', None))
    except Exception as e:
        out['getTbCfgHero'] = 'ERR %r' % (e,)
    try:
        r2 = HCD.getHeroCfgInfo(HERO_ID)
        out['getHeroCfgInfo'] = '%s/%s' % (getattr(r2, 'heroid', None), getattr(r2, 'name', None))
    except Exception as e:
        out['getHeroCfgInfo'] = 'ERR %r' % (e,)
    try:
        s = CfgData.getTbCfgSkill(SKILL_ID)
        out['getTbCfgSkill'] = '%s/%s' % (getattr(s, 'skill_id', None), getattr(s, 'name', None))
    except Exception as e:
        out['getTbCfgSkill'] = 'ERR %r' % (e,)
    try:
        rc = CfgData.getTbCfgHeroRect(HERO_ID)
        out['getTbCfgHeroRect'] = '%s' % (getattr(rc, 'heroid', None),)
    except Exception as e:
        out['getTbCfgHeroRect'] = 'ERR %r' % (e,)
    try:
        out['border'] = '%s' % (HCD.getBorderJudgeCfgId(HERO_ID),)
    except Exception as e:
        out['border'] = 'ERR %r' % (e,)
    try:
        g = CfgData.getTbCfgHero.__globals__.get('tb_cfg_hero')
        out['accessor'] = 'obj=%s sameData=%s' % (type(g).__name__, getattr(g, 'data', None) is hm.data if hasattr(g, 'data') else 'n/a')
    except Exception as e:
        out['accessor'] = 'ERR %r' % (e,)
    _yz_log('YZX-VERIFY', ' | '.join('%s=%s' % (k, v) for k, v in out.items()))
    return 'done'


def _yz_try_once():
    if globals().get('_STZB_YZX_DONE'):
        return
    try:
        st = _yz_inject()
    except Exception as e:
        import traceback
        _yz_log('YZX-FAIL', '%r %s' % (e, traceback.format_exc()[-500:]))
        return
    if st == 'done':
        globals()['_STZB_YZX_DONE'] = True
        _yz_log('YZX-DONE', 'yingzheng injected for normal client')
        return
    globals()['_STZB_YZX_WAIT'] = globals().get('_STZB_YZX_WAIT', 0) + 1
    n = globals()['_STZB_YZX_WAIT']
    if n in (10, 40, 100):
        _yz_log('YZX-WAIT', 'attempt=%d state=%s' % (n, st))
    if n > 180:
        _yz_log('YZX-TIMEOUT', 'give up waiting cfg')
        return
    try:
        import threading
        t = threading.Timer(2.0, _yz_try_once)
        t.start()
    except Exception:
        pass


_yz_log('YZX-BOOT', 'yingzheng hotfix script loaded')
_yz_try_once()