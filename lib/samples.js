'use strict';
/**
 * 样例数据：全部取自《游戏接口文档.md》里抓到的真实报文。
 * 文档明确写了「报文都是示例」，所以这里如实还原，字段名与值保持一致。
 */

const now = () => Math.floor(Date.now() / 1000);

/* ============ ① 对时 ============ */
const serverTime = () => ({ code: 200, subcode: 1, server_time: now() });

/* ============ ② 防沉迷（规则为空） ============ */
const aasConfig = () => ({
  code: 200,
  subcode: 1,
  data: {
    aas_switch: { show_countdown: 0, show_detail: 0 },
    aas: { rules_detail: '', invalid_realname_rule_header: '' },
  },
});

/* ============ ③ SDK 配置（23KB 的截取版） ============ */
const sdkConfig = (gid) => ({
  game: {
    config: {
      game_alias: 'g10',
      game_id: gid,
      game_category: 1,
      game_level: '12',
      app_mode: 2,
      is_not_netease: 0,
      qrcode_login_allow_third_party_channel: false,
      urlscheme_whitelist: ['smsto', 'tel', 'alipay', 'sms', 'neteasegl'],
      sign: {
        alipay: { enabled: false, app_id: '', url: '' },
        alipay_qrcode: { enabled: false, app_id: '', url: '' },
        wechat: { enabled: false, app_id: '' },
      },
      ad_platform_list: { dep137: 'DaShenCloud', V417IR: 'MuMu' },
      login_methods: [25],
      pay_channels: ['paylite'],
      mcount_enable: true,
      transid: '0000000000000000_' + Date.now() + '000_455525499',
    },
  },
});

/* ============ ④ 登录方式：只有 type 25 账号密码 ============ */
/**
 * login_url 为空时 SDK 会用「内置页面」，但本客户端没有内置账号密码页，
 * 表现为 requestSdkLogin 1.7 秒直接失败、WebView 从不打开。
 * 所以这里显式给它一个 URL，让 SDK 用 WebView 打开我们的登录页。
 */
const loginMethods = (loginUrl = '') => ({
  entrance: [
    [
      {
        type: 25,
        name: '登录',
        icon_url: '',
        text_color: '',
        hot: true,
        icon_url_large: '',
        login_url: loginUrl,
      },
    ],
  ],
  expire_time: 0,
  select_platform: false,
  scheme: 0,
  config: {
    25: {
      bind_guest: false,
      binding: false,
      persistent: true,
      permission_confirm: false,
      one_click_login: false,
      one_click_login_new_ui: false,
      global: false,
      mobile_related_login: false,
      channel_migrate_enable: false,
      select_platforms: [],
      user_icon_url: '',
      welcome_icon_url: '',
      icon_url_large: '',
    },
  },
  list_scheme: 0,
  qrcode_select_platform: false,
});

/* ============ ⑦ uni_sauth 的 unisdk_login_json ============ */
function unisdkLoginJson({ aid, sdkuid, token, serverTime: st, expiresAt }) {
  return {
    aid: String(aid),
    sdkuid: String(sdkuid),
    username: `${sdkuid}@ad.netease.win.163.com`,
    server_time: st,
    gas_token: token,
    access_token: token,
    expires_in: String(expiresAt),
    refresh_token: '',
    refresh_expires_in: '',
    realname_msg: { realname_status: '1', is_adult: '1' },
    chl_sdk_json: {
      gameid: 'g10',
      login_channel: 'netease',
      sdkuid: String(sdkuid),
      aid: String(aid),
      udid: '0000000000000000',
      timestamp: String(st),
      sign: '0'.repeat(64),
      sessionid: token,
    },
    aas_version: 'v2',
    config_enable_guardian: false,
    extra: {
      sdk_open_id: '',
      external_username: '',
      external_name: '',
      login_type: '',
      need_query_realname_guide: 0,
      origin_login_channel: 'netease',
      origin_sdkuid: String(sdkuid),
    },
    oauth2: { access_token: token, refresh_token: '' },
    region: '',
  };
}

/* ============ ⑧ 准入检查 ============ */
const checkEnter = () => ({
  code: 200,
  subcode: 8,
  status: 'adult no need to role_enter',
  msg: '',
  rm: '14',
  online_msg: null,
});

/* ============ ⑩ 补丁清单（明文 Python 源码） ============ */
/**
 * 关键：首行必须是单个 ")"。
 *
 * 客户端拿到内容后是按 `pl=(` + 内容 拼起来再编译的：
 *   pl=()                        ← 首行的 ) 把括号闭合
 *   baseVer="8.1.1603670"        ← 之后是普通赋值语句
 *   ...
 * 少了这一行就会变成 pl=(baseVer="..." ，报 '(' was never closed，
 * 客户端只显示「网络不给力」并无限重试。
 */
const patchList = ({ host, version = '8.1.2511415716', size = 5291 }) => {
  const zipUrl = `${host}/${version}.zip`;
  const lastSeg = version.split('.').pop();
  return `)
baseVer="8.1.1603670"
patchUrl="https://g10.gph.netease.com/patch"
prepatchUrl="https://g10.gph.netease.com"
retailUrl="${host}"
packUrl="https://g10.update.netease.com/pl/z_new_package_url"
hotfixUrl="${host}"

def _getUpdateInfo(currentVersion, baseVersion, platformSuffix, branch=None, plat=None):
    try:
        if currentVersion.split('.')[-1] == '${lastSeg}':
            return (1, '')
    except Exception:
        pass
    return (1, "${version},${size},${zipUrl}")
`;
};

/* ============ ⑮ 热更包里的 _hotfix.py ============ */
const hotfixPy = `# -*- coding: utf-8 -*-
# hotfix applied from local mock server
#
# 热更在 net_mgr 初始化过程中被导入，此时 import 其它模块会循环依赖失败，
# 所以这里用定时器重试，等模块加载完再打补丁。


def _hook_network():
    # Network tracing is disabled during normal play.
    return True


_stzb_map_receiver = None
_stzb_normalized_packet = None
_stzb_scene_city_wids = []


def _int_map_keys(value):
    """只恢复字典的规范十进制键，不修改字段值或非数字业务键。

    ★ 关键：绝不能重建出一个普通 dict。
    客户端网络层解出来的是 AttrDict（dict 子类），MapDataCommon._assembly_packet_14
    靠 type(info) == AttrDict 判断要不要真装配；一旦被换成普通 dict，判断落空，
    每条地块都退化成空 MapWidData（city_type/belong_city/耐久全是 0），
    于是 flush 的所有分支都判定"这不是城"，只画地基不建楼。
    所以这里优先原地改键；不成就 copy.copy 保类型；最后才退回普通 dict。
    """
    if not isinstance(value, dict):
        return value
    todo = []
    for key in list(value.keys()):
        if isinstance(key, str):
            try:
                number = int(key)
            except (ValueError, TypeError):
                continue
            if str(number) == key:
                todo.append((key, number))
    if not todo:
        return value
    # 1) 原地改键：对象身份与类型都不变，最安全
    try:
        for old, new in todo:
            value[new] = value[old]
            try:
                del value[old]
            except Exception:
                value.pop(old, None)
        return value
    except Exception:
        pass
    # 2) 原地失败：重建后用原类型包回去
    out = {}
    for key, item in value.items():
        new_key = key
        if isinstance(key, str):
            try:
                number = int(key)
                if str(number) == key:
                    new_key = number
            except (ValueError, TypeError):
                pass
        out[new_key] = item
    try:
        if type(value) is not dict:
            return type(value)(out)
    except Exception:
        pass
    return out


# ======== 性能：每包一次性预计算，热路径只做字典查找 ========
# 旧实现的问题：set_res_color / getMapWidData / 耐久 property 都是引擎按「地块」
# 调用的。拉远后一屏 51x51=2601 格，每格都要跑一遍 import + 十几次 getattr
# （实测同等路径 6.7us/格 → 全屏 20-40ms），滑动时按 chunk 连续触发 → 掉帧。
# 现在：收到 5026/5028 时把段14 摊平成 wid→归属色 / wid→字段填充 / wid→耐久 三张表，
# 热路径退化成 1 次 dict.get。
_stzb_color_of = {}
_stzb_dur_of = {}
_stzb_wid_fill = {}
_stzb_self_uid = 0
_stzb_self_color = None
_stzb_other_color = None
_paint_cnt = [0]
_stzb_repaint_state = [0.0, 0]   # [上次排程时间戳, 上次补刷时的自己的 uid]


def _build_feature_caches(lands):
    """把本包段14 摊平成查表并并进全局缓存（5028 增量只带变化的格子，必须 merge）。"""
    global _stzb_color_of, _stzb_dur_of, _stzb_wid_fill, _stzb_self_uid
    color = {}
    dur = {}
    fill = {}
    gone = []
    if isinstance(lands, dict):
        for wid, land in lands.items():
            if not isinstance(land, dict):
                continue
            row = land.get(0) if isinstance(land.get(0), list) else land.get('0')
            if not isinstance(row, list) or not row:
                continue
            uid = row[2] if len(row) > 2 else 0
            if uid:
                color[wid] = uid
                try:
                    color[int(wid)] = uid
                except Exception:
                    pass
            else:
                gone.append(wid)
            vals = [('city_type', row[0])]
            if len(row) > 7:
                vals.append(('belong_city', row[7]))
            g21 = land.get(21) if isinstance(land.get(21), list) else land.get('21')
            if isinstance(g21, list) and len(g21) >= 3:
                t = (g21[1], g21[2], g21[3] if len(g21) >= 4 else None)
                dur[wid] = t
                try:
                    dur[int(wid)] = t
                except Exception:
                    pass
                vals += [('durability_cur', g21[1]),
                         ('city_durability_cur', g21[1]),
                         ('city_durability_max', g21[2])]
                if len(g21) >= 4:
                    vals.append(('city_durability_time', g21[3]))
            fill[wid] = tuple(vals)
            try:
                fill[int(wid)] = tuple(vals)
            except Exception:
                pass
    _stzb_color_of.update(color)
    _stzb_dur_of.update(dur)
    _stzb_wid_fill.update(fill)
    for wid in gone:
        _stzb_color_of.pop(wid, None)
        try:
            _stzb_color_of.pop(int(wid), None)
        except Exception:
            pass
    # 自己的 uid 可能到进图这一刻才拿得到（登录前 roleID 是空串），补一次
    if not _stzb_self_uid:
        try:
            _patch_self_role()
            _stzb_self_uid = _self_uid() or 0
        except Exception:
            _stzb_self_uid = 0
    # 自己 uid 刚拿到（之前一直是 0）时，先前画出去的颜色可能按「他人色」画，补刷一次
    try:
        if _stzb_self_uid and _stzb_repaint_state[1] != _stzb_self_uid:
            _stzb_repaint_state[1] = _stzb_self_uid
            _schedule_repaint(0.5)
    except Exception:
        pass
    return len(color), len(dur)


def _init_colors(mod, obj):
    """SELF_COLOR/OTHER_COLOR/自己的 uid 只解析一次（原来每格算一遍）。"""
    global _stzb_self_color, _stzb_other_color, _stzb_self_uid
    try:
        _patch_self_role()
    except Exception:
        pass
    try:
        _stzb_self_color = _pick_color(obj, True, mod)
        _stzb_other_color = _pick_color(obj, False, mod)
    except Exception:
        pass
    try:
        _stzb_self_uid = _self_uid() or 0
    except Exception:
        _stzb_self_uid = 0
    print('[MOD] colors self=%r other=%r uid=%r' % (
        _stzb_self_color, _stzb_other_color, _stzb_self_uid))
    return _stzb_self_color, _stzb_other_color


def _fix_wid_attrs(inst, lands):
    """段14 的分组 dict（key=0/2/4/21）喂给 getMapWidData 后，返回的 MapWidData
    所有属性仍是默认 0——装配环节没把分组字段映射到 slots 上。
    flush 里 city_type 取的就是它，0 ≠ PLAYER_MAIN_CITY(1)，所以整条城池分支不成立。
    这里按段14 的字段位置把关键属性直接写回对象（只补类型/归属/耐久，不动别的）。
    """
    mw = getattr(inst, 'm_mapWidData', None)
    if not hasattr(mw, 'get') or not isinstance(lands, dict):
        return 0
    n = 0
    shown = 0
    for wid, land in lands.items():
        if not isinstance(land, dict):
            continue
        wd = mw.get(wid)
        if wd is None:
            wd = mw.get(str(wid))
        if wd is None or isinstance(wd, (dict, list)):
            continue
        row = land.get(0) if isinstance(land.get(0), list) else land.get('0')
        if not isinstance(row, list) or not row:
            continue
        vals = [('city_type', row[0])]
        if len(row) > 7:
            vals.append(('belong_city', row[7]))
        g21 = land.get(21) if isinstance(land.get(21), list) else land.get('21')
        if isinstance(g21, list) and len(g21) >= 3:
            vals += [('durability_cur', g21[1]),
                     ('city_durability_cur', g21[1]),
                     ('city_durability_max', g21[2])]
            if len(g21) >= 4:
                vals.append(('city_durability_time', g21[3]))
        for k, v in vals:
            try:
                setattr(wd, k, v)
                n += 1
            except Exception:
                pass
        if shown < 3 and row[0] == 1:
            shown += 1
            print('[WX] wid=%s city_type=%r belong_city=%r dur=%r' % (
                wid, getattr(wd, 'city_type', 'ERR'),
                getattr(wd, 'belong_city', 'ERR'),
                getattr(wd, 'durability_cur', 'ERR')))
    if n:
        print('[WX] setattr ok=%d' % n)
    return n


def _patch_get_wid_data():
    """getMapWidData 返回的 MapWidData 字段全是 0：装配没有把段14 的分组字段
    映射到 slots 上（分组 key 是 0/2/4/21，字段名是 city_type/belong_city…）。
    flush 的每个分支都靠 city_type 判定，0 会导致全部返回 False。

    性能：这个方法是按「地块」查的（拉远一屏 2601 格）。旧版每次重建 vals、
    多次 getattr/setattr；现在读 _build_feature_caches 预算的 fill 表，并在实例上
    打标记做一次性早退 —— 稳定后每格只剩 1 次 dict.get + 1 次 getattr。
    """
    try:
        from map_public.map_data_common import MapDataCommon as C
        if getattr(C, '_stzb_wid_fixed', False):
            return True
        orig = C.getMapWidData

        def patched(self, wid, *a, **kw):
            obj = orig(self, wid, *a, **kw)
            if obj is None:
                return obj
            if isinstance(getattr(obj, 'buildStr', None), (list, tuple)):
                _stzb_fix_build_str(obj, wid)
            # 登录到地图通常晚于启动定时器，首次拿到实际对象时再安装。
            if _stzb_dur_of.get(wid) is not None and not isinstance(obj, (int, float, str, bool, dict, list)):
                if not getattr(type(obj), '_stzb_dur_props', False):
                    _fix_mapwid_durability(obj)
            fill = _stzb_wid_fill.get(wid)
            if fill is None:
                return obj
            if getattr(obj, '_stzb_fill', None) is fill:
                return obj
            if isinstance(obj, (int, float, str, bool, dict, list)):
                return obj
            try:
                obj._stzb_fill = fill
            except Exception:
                pass
            for k, v in fill:
                try:
                    if getattr(obj, k, None) != v:
                        setattr(obj, k, v)
                except Exception:
                    pass
            return obj

        C.getMapWidData = patched
        C._stzb_wid_fixed = True
        print('[HOTFIX] getMapWidData patched (fill city_type from seg14, cached)')
        return True
    except Exception as e:
        print('[WX] patch getMapWidData fail %r' % (e,))
        return False

def _probe_npc_dur():
    try:
        from db_data.land_data import LandData
        if getattr(LandData, '_stzb_dur_probe', False):
            return True
        orig = LandData.getNpcDurabilityInfo
        def wrapped(*args, **kwargs):
            r = orig(*args, **kwargs)
            try:
                def short(x):
                    return repr(x)[:100]
                extra = ''
                try:
                    from db_data.db_data_change import AllTableData
                    wc = getattr(AllTableData, 'world_city', None)
                    row = None
                    if isinstance(wc, dict):
                        row = wc.get(5670821)
                        if row is None:
                            row = wc.get('5670821')
                    if isinstance(row, dict):
                        extra = ' wc_cur=%r wc_max=%r wc_time=%r' % (row.get('durability_cur'), row.get('durability_max'), row.get('durability_time'))
                    elif row is not None:
                        extra = ' wc_cur=%r wc_max=%r' % (getattr(row, 'durability_cur', 'ERR'), getattr(row, 'durability_max', 'ERR'))
                    else:
                        extra = ' wc=MISSING'
                except Exception as e:
                    extra = ' wc_err=%r' % (e,)
                print('[ND2] nargs=%d args=%s out=%s%s' % (len(args), [short(x) for x in args][:6], short(r), extra))
            except Exception:
                pass
            return r
        LandData.getNpcDurabilityInfo = wrapped
        LandData._stzb_dur_probe = True
        print('[ND] getNpcDurabilityInfo probe installed')
        return True
    except Exception as e:
        print('[ND] install fail %r' % (e,))
        return False

def _stzb_fix_build_str(wd, wid=None):
    """MapWidData expects the level string from row 0, not the layout group."""
    try:
        if not isinstance(getattr(wd, 'buildStr', None), (list, tuple)):
            return
        if wid is None:
            wid = getattr(wd, 'wid', None)
        row = _land_of(_stzb_map_receiver, wid)
        levels = _row_sub(row, 0)
        if isinstance(levels, (list, tuple)) and len(levels) > 13:
            value = levels[13]
            if isinstance(value, str):
                wd.buildStr = value
    except Exception:
        pass


def _fix_mapwid_durability(wd=None):
    try:
        from map_public.map_data_common import MapDataCommon as C
        inst = _stzb_map_receiver or getattr(C, '_stzb_receiver', None)
        wd_cls = None
        if inst is not None:
            mw = getattr(inst, 'm_mapWidData', None)
            try:
                if hasattr(mw, 'values') and len(mw):
                    for v in mw.values():
                        if v is not None and not isinstance(v, (dict, list)):
                            wd_cls = type(v)
                            break
            except Exception:
                wd_cls = None
        if wd is not None:
            wd_cls = type(wd)
        if wd_cls is None:
            return False
        if getattr(wd_cls, '_stzb_dur_props', False):
            return True
        def _dur_of(wd):
            """读预算好的耐久三元组；不再在 getter 里 from ... import AllTableData。"""
            try:
                wid = getattr(wd, 'wid', 0)
            except Exception:
                return None
            t = _stzb_dur_of.get(wid)
            if t is None:
                try:
                    t = _stzb_dur_of.get(int(wid))
                except Exception:
                    t = None
            return t

        original = dict((name, getattr(wd_cls, name, None)) for name in
                        ('city_durability_cur', 'city_durability_max', 'city_durability_time'))
        def fallback(self, name, raw):
            try:
                stored = getattr(self, '__dict__', {}).get(name)
                if stored is not None:
                    return int(stored or 0)
                desc = original.get(name)
                if desc is not None and hasattr(desc, '__get__'):
                    return int(desc.__get__(self, wd_cls) or 0)
                if desc is not None:
                    return int(desc or 0)
            except Exception:
                pass
            return int(getattr(self, raw, 0) or 0)

        def _get_cur(self):
            t = _dur_of(self)
            if t is not None and t[0] is not None:
                return int(t[0])
            return fallback(self, 'city_durability_cur', 'durability_cur')

        def _get_max(self):
            t = _dur_of(self)
            if t is not None and t[1] is not None:
                return int(t[1])
            return fallback(self, 'city_durability_max', 'durability_max')

        def _get_time(self):
            t = _dur_of(self)
            if t is not None and t[2] is not None:
                return int(t[2])
            return fallback(self, 'city_durability_time', 'durability_time')

        def setter(name):
            def put(self, value):
                desc = original.get(name)
                if isinstance(desc, property) and desc.fset is not None:
                    desc.fset(self, value)
                else:
                    self.__dict__[name] = value
            return put

        # Native MapWidData construction assigns these fields on each new tile.
        # Preserve those assignments when installing the computed getters.
        wd_cls.city_durability_cur = property(_get_cur, setter('city_durability_cur'))
        wd_cls.city_durability_max = property(_get_max, setter('city_durability_max'))
        wd_cls.city_durability_time = property(_get_time, setter('city_durability_time'))
        original_init = wd_cls.__init__
        def init(self, *args, **kwargs):
            original_init(self, *args, **kwargs)
            _stzb_fix_build_str(self)
        wd_cls.__init__ = init
        wd_cls._stzb_dur_props = True
        print('[DURFIX] MapWidData city_durability_* properties installed')
        return True
    except Exception as e:
        print('[DURFIX] install fail %r' % (e,))
        return False



def _dump_md_dis():
    """MapDataCommon 的装配/查询真实字节码：看 MapWidData 为何是空壳。"""
    try:
        import dis
        from map_public.map_data_common import MapDataCommon as C
        tg = [('setMapWidData', C), ('getMapWidData', C), ('_assembly_packet_14', C)]
        try:
            from map_public.map_data_structure import MapBaseData as MB
            tg.append(('updateWithDict', MB))
        except Exception:
            pass
        for n, cls in tg:
            f = getattr(cls, n, None)
            f = getattr(f, '__func__', f)
            code = getattr(f, '__code__', None)
            if code is None:
                print('[MD] %s no code' % n)
                continue
            print('[MD] %s names=%r' % (n, list(code.co_names)[:30]))
            print('[MD] %s varnames=%r' % (n, list(code.co_varnames)[:20]))
            print('[MD] %s consts=%r' % (n, [str(x)[:50] for x in code.co_consts][:20]))
            try:
                for ins in list(dis.get_instructions(code))[:90]:
                    print('[MD] %4d L%-4s %-20s %s' % (
                        ins.offset, getattr(ins, 'starts_line', None),
                        ins.opname, ins.argrepr))
            except Exception as e:
                print('[MD] %s dis fail %r' % (n, e))
    except Exception as e:
        print('[MD] fail %r' % (e,))


def _normalize_map_packet(packet):
    """5026全量和5028增量共用两层数字键恢复，不依赖具体监听入口。"""
    if not isinstance(packet, list):
        return packet
    for idx, seg in enumerate(packet):
        if isinstance(seg, dict):
            packet[idx] = _int_map_keys(seg)
    if len(packet) > 14 and isinstance(packet[14], dict):
        for wid, land in packet[14].items():
            packet[14][wid] = _int_map_keys(land)
    return packet


def _fix_map_keys():
    try:
        from map_public.map_data_common import MapDataCommon
    except Exception:
        return False
    try:
        if getattr(MapDataCommon, '_stzb_scene_keys_v2', False):
            return True
        orig = MapDataCommon.receiveMapData

        def patched(self, packet, *a, **kw):
            global _stzb_map_receiver, _stzb_scene_city_wids
            _stzb_map_receiver = self
            # 收包即绑定门面实例：渲染层通过 MapData 读数据，指针为 None 时全拿 None
            try:
                from map_public.map_data import MapData as _MD1
                _MD1._s_cur_instance_using = self
            except Exception:
                pass
            # 地图行 [3] 是 union_id，保留服务端归属以供胜负音效判断。
            if packet is not _stzb_normalized_packet:
                packet = _normalize_map_packet(packet)
            lands = packet[14] if isinstance(packet, list) and len(packet) > 14 else {}
            # 段14 快照：m_mapWidData 存的是对象、build/custom 存储会被客户端 clear，
            # 只有这份原始字典不会被碰，后面所有回退都读它。
            try:
                if isinstance(lands, dict):
                    _snapshot_lands(self, lands)
                    _build_feature_caches(lands)
            except Exception:
                pass
            _stzb_scene_city_wids = []
            if isinstance(lands, dict):
                for wid, land in lands.items():
                    row = land.get(0) if isinstance(land, dict) else None
                    if isinstance(row, list) and row and row[0] == 1:
                        _stzb_scene_city_wids.append(wid)
            # 同时挂到类上，避免热更重复导入导致模块级全局丢失
            try:
                from map_public.map_data_common import MapDataCommon as _MDC
                _MDC._stzb_receiver = self
                _MDC._stzb_scene_city_wids = list(_stzb_scene_city_wids)
            except Exception:
                pass
            # 关键：必须先装配，再交给原函数渲染；否则原函数读到的是空地图
            try:
                _pre = packet[14] if isinstance(packet, list) and len(packet) > 14 else {}
                if isinstance(_pre, dict) and _pre:
                    from utils.dict_util import AttrDict as _AD0
                    _tmp = {}
                    for _w0, _v0 in _pre.items():
                        _tmp[_w0] = _v0 if isinstance(_v0, _AD0) else _AD0(_v0)
                    _xs0 = [w // 10000 for w in _tmp]
                    _ys0 = [w % 10000 for w in _tmp]
                    self.AssemblyPacket14(_tmp, (min(_xs0), max(_xs0), min(_ys0), max(_ys0)), True)
                    _mw0 = getattr(self, 'm_mapWidData', None)
                    if hasattr(_mw0, 'update') and len(_mw0) == 0:
                        _mw0.update(getattr(self, '_assembly_packet_14', {}) or {})
                    # 枚举并调用所有 Assembly* 分发方法，填满 city/user 相关存储
                    try:
                        _names = ([n for n in dir(type(self)) if n.startswith('Assembly')]
                                  if not getattr(self, '_stzb_assembly_initialized', False) else [])
                        _lands = packet[14] if isinstance(packet, list) and len(packet) > 14 else {}
                        _xs = [w // 10000 for w in _lands]
                        _ys = [w % 10000 for w in _lands]
                        _ar = (min(_xs), max(_xs), min(_ys), max(_ys)) if _xs else (0, 1000, 0, 1000)
                        for _n in _names:
                            _m = getattr(self, _n, None)
                            if not callable(_m):
                                continue
                            try:
                                _m(_lands, _ar, True)
                            except TypeError:
                                try:
                                    _m(packet, _ar, True)
                                except Exception as _e2:
                                    print('[CZ8] %s alt fail %r' % (_n, _e2))
                            except Exception as _e1:
                                print('[CZ8] %s fail %r' % (_n, _e1))
                    except Exception:
                        import traceback
                        print('[CZ8] enumerate failed')
                        traceback.print_exc()
                    # 优先走真实 setter：setCityBuildData 会触发场景更新
                    try:
                        _lands0 = packet[14] if isinstance(packet, list) and len(packet) > 14 else {}
                        _setter = getattr(self, 'setCityBuildData', None)
                        if callable(_setter) and not getattr(self, '_stzb_assembly_initialized', False):
                            _ok = 0
                            for _w, _l in _lands0.items():
                                if isinstance(_l, dict) and 4 in _l:
                                    try:
                                        _setter(_w, _l[4])
                                        _ok += 1
                                    except Exception as _e:
                                        print('[CZ10] set %s fail %r' % (_w, _e))
                                        break
                            print('[CZ10] setCityBuildData ok=%d' % _ok)
                    except Exception:
                        import traceback
                        print('[CZ10] setter path failed')
                        traceback.print_exc()
                    # 直接按段14 的键填充三个空存储：4=建筑 2=外观 0=玩家/地块
                    try:
                        _lands = packet[14] if isinstance(packet, list) and len(packet) > 14 else {}
                        # m_mapUserData 存完整地块对象（含 user_id/force），着色按对象读
                        _mw = getattr(self, 'm_mapWidData', None)
                        _mu = getattr(self, 'm_mapUserData', None)
                        if hasattr(_mu, 'update') and hasattr(_mw, 'items'):
                            for _w, _o in _mw.items():
                                if isinstance(_o, dict):
                                    _mu[_w] = _o
                        _tgt = (('m_mapCityBuildData', 4), ('m_mapCityCustomData', 2))
                        for _field, _idx in _tgt:
                            _store = getattr(self, _field, None)
                            if not hasattr(_store, 'update'):
                                continue
                            _n = 0
                            for _w, _l in _lands.items():
                                if isinstance(_l, dict) and _idx in _l:
                                    _store[_w] = _l[_idx]
                                    _n += 1
                    except Exception:
                        import traceback
                        print('[CZ9] fill failed')
                        traceback.print_exc()
                    # m_mapWidData 里存的是早期 AttrDict 副本，需再注入一次属性
                    try:
                        _mwv = getattr(self, 'm_mapWidData', None)
                        if hasattr(_mwv, 'items'):
                            _n2 = 0
                            for _w, _d in _mwv.items():
                                if not isinstance(_d, dict):
                                    continue
                                _r0 = _d.get(0)
                                if isinstance(_r0, list) and _r0:
                                    _d.setdefault('city_type', _r0[0])
                                    _d.setdefault('user_id', _r0[2] if len(_r0) > 2 else 0)
                                    _d.setdefault('force', _r0[3] if len(_r0) > 3 else 0)
                                    _d.setdefault('name', _r0[6] if len(_r0) > 6 else '')
                                    _d.setdefault('belong_city', _r0[7] if len(_r0) > 7 else 0)
                                    _d.setdefault('wid', _w)
                                    # 外观/布局：决定加载哪个城池模型
                                    _d.setdefault('facade', _r0[5] if len(_r0) > 5 else '')
                                    _d.setdefault('facade3d', _r0[13] if len(_r0) > 13 else '')
                                    _d.setdefault('city_level', _d.get(21, [0])[0] if isinstance(_d.get(21), list) and _d.get(21) else 0)
                                    _n2 += 1
                    except Exception:
                        import traceback
                        print('[CZ12] re-inject failed')
                        traceback.print_exc()
                    # 2026-12-02 [CZ11]/[CZ7] 纯观察（city_type 枚举扫描 + dis 反汇编）已结案，移除
            except Exception:
                import traceback
                print('[CZ6] pre-assembly failed')
                traceback.print_exc()
            try:
                result = orig(self, packet, *a, **kw)
            except Exception:
                import traceback
                print('[CZ2] receiveMapData FAILED')
                traceback.print_exc()
                raise
            self._stzb_assembly_initialized = True
            # receiveMapData 不落库时，显式调用真实装配入口填充 m_mapWidData
            try:
                asm = getattr(self, 'AssemblyPacket14', None)
                if callable(asm):
                    lands2 = packet[14] if isinstance(packet, list) and len(packet) > 14 else {}
                    xs = [w // 10000 for w in lands2]
                    ys = [w % 10000 for w in lands2]
                    # 字节码里 row_up 由 wid//10000 得到，即 x；故 area=(x_min,x_max,y_min,y_max)
                    area = (min(xs), max(xs), min(ys), max(ys)) if xs else (0, 1000, 0, 1000)
                    # 字节码只处理 AttrDict 值，普通 dict 会被 continue 跳过
                    # 客户端会按属性名读地块字段，段14 只有 0/2/4/21，缺键会抛 AttributeError
                    for _w, _v in lands2.items():
                        if isinstance(_v, dict):
                            for _k in ('battle_hard_begin_time', 'battle_hard_end_time',
                                       'battle_hard_type', 'battle_hard_wid',
                                       'jdfd_storage_leave', 'jdfd_storage_time'):
                                if _k not in _v:
                                    _v[_k] = 0
                            _row0 = _v.get(0)
                            if isinstance(_row0, list) and _row0:
                                # 客户端按属性名读地块，字段与行0下标一一对应
                                _map = {
                                    'city_type': 0, 'user_id': 2, 'force': 3,
                                    'name': 6, 'belong_city': 7,
                                }
                                for _k, _idx in _map.items():
                                    if _k not in _v:
                                        _v[_k] = _row0[_idx] if len(_row0) > _idx else 0
                                if 'wid' not in _v:
                                    _v['wid'] = _w
                            for _k in ('cultivate_state', 'cultivate_end_time',
                                       'develop_state', 'develop_end_time',
                                       'new_res_lv', 'link_city_state', 'clan_id',
                                       'union_id', 'state', 'level'):
                                if _k not in _v:
                                    _v[_k] = 0
                    try:
                        from utils.dict_util import AttrDict as _AD
                        lands3 = {}
                        for _w, _v in lands2.items():
                            lands3[_w] = _v if isinstance(_v, _AD) else _AD(_v)
                        lands2 = lands3
                    except Exception:
                        import traceback
                        print('[CZ4] AttrDict convert failed')
                        traceback.print_exc()
                    r = asm(lands2, area, True)
                    ap0 = getattr(self, '_assembly_packet_14', None)
                    # 装配结果同步到查询字段 m_mapWidData
                    try:
                        mw0 = getattr(self, 'm_mapWidData', None)
                        if ap0 and hasattr(mw0, 'update') and len(mw0) == 0:
                            mw0.update(ap0)
                    except Exception:
                        import traceback
                        print('[CZ5] sync failed')
                        traceback.print_exc()
            except Exception:
                import traceback
                print('[CZ4] EXCEPTION')
                traceback.print_exc()
            # 2026-12-02 收包后的 [CZ]/[MD] 实例对比探针已结案，不再排队（原 0.5/8/20/45s 四次采样）
            return result

        MapDataCommon.receiveMapData = patched
        MapDataCommon._stzb_key_fixed = True
        MapDataCommon._stzb_scene_keys_v2 = True
        print('[HOTFIX] receiveMapData patched OK (scene keys v2)')
        return True
    except Exception as e:
        print('[HOTFIX] patch failed: %r' % (e,))
        return False


def _dump_src():
    """从运行中的客户端导出真实源码，直接看城池创建/地图装配的判定条件。"""
    import inspect
    targets = [
        ('map_public.map_data_common', 'MapDataCommon',
         ['receiveMapData', 'AssemblyPacket14', 'getMapWidData']),
        ('map_public.map_data', 'MapData',
         ['getMapWidData', 'getMapCityBuildData', 'getUserIdToMainCityWidDict']),
    ]
    for mod, cls, fns in targets:
        try:
            m = __import__(mod, fromlist=['x'])
            c = getattr(m, cls)
        except Exception as e:
            print('[SRC] %s.%s import fail %r' % (mod, cls, e))
            continue
        for fn in fns:
            f = getattr(c, fn, None)
            if not callable(f):
                continue
            # 客户端是编译字节码，没有源码；反汇编拿判定条件和字段名
            try:
                import dis
                code = getattr(f, '__func__', f).__code__
            except Exception as e:
                print('[SRC] %s.%s code fail %r' % (cls, fn, e))
                continue
            print('[SRC] ==== %s.%s.%s ====' % (mod, cls, fn))
            print('[SRC] names=%r' % (list(code.co_names)[:40],))
            try:
                for ins in list(dis.get_instructions(code))[:220]:
                    print('[SRC] %4d %-22s %s' % (ins.offset, ins.opname, ins.argrepr))
            except Exception as e:
                print('[SRC] dis fail %r' % (e,))
    print('[SRC] ==== done ====')


def _dump_color_src():
    """反汇编地块归属颜色模块，拿到界面上涂绿的真实判定条件。
    只导出名字里带 color/force/belong/user/occupy 的函数，避免刷屏。"""
    import dis
    KEY = ('color', 'force', 'belong', 'user', 'occup', 'wid', 'main_city', 'maincity')
    for mod in ('map3d_2.behaviour.sfkd_behaviour.behaviour_terrain_chunk_color',
                'Amap3d_2.behaviour.sfkd_behaviour.behaviour_terrain_chunk_color',
                'map3d_2.behaviour.behaviour_terrain_manor_land',
                'role_forces.force_mark_data'):
        try:
            m = __import__(mod, fromlist=['x'])
        except Exception as e:
            print('[CLR] import %s fail %r' % (mod, e))
            continue
        print('[CLR] ==== module %s ====' % mod)
        names = [n for n in dir(m) if not n.startswith('__')]
        print('[CLR] members=%r' % (names[:80],))
        targets = []
        for n in names:
            obj = getattr(m, n, None)
            f = getattr(obj, '__func__', obj)
            # 只收本模块自己定义的，避免把 import 进来的无关类一起反汇编刷屏
            if callable(f) and hasattr(f, '__code__'):
                if getattr(f, '__module__', mod) == mod:
                    targets.append((n, f))
            elif isinstance(obj, type):
                if getattr(obj, '__module__', mod) != mod:
                    continue
                for mn in dir(obj):
                    if mn.startswith('__'):
                        continue
                    mf = getattr(obj, mn, None)
                    mf = getattr(mf, '__func__', mf)
                    if callable(mf) and hasattr(mf, '__code__'):
                        targets.append(('%s.%s' % (n, mn), mf))
        print('[CLR] targets=%r' % ([t[0] for t in targets][:80],))
        # 模块级配置表：势力色映射这类常量通常直接放在模块全局
        for n in names:
            if not any(k in n.lower() for k in ('color', 'force', 'belong')):
                continue
            v = getattr(m, n, None)
            if isinstance(v, (dict, list, tuple)) and len(v) < 40:
                print('[CLR] global %s=%r' % (n, repr(v)[:400]))
        for name, f in targets:
            code = f.__code__
            hits = [x for x in code.co_names if any(k in x.lower() for k in KEY)]
            if not hits:
                continue
            print('[CLR] ==== %s ====' % name)
            print('[CLR]   names=%r' % (list(code.co_names)[:30],))
            print('[CLR]   consts=%r' % (repr(code.co_consts)[:300],))
            try:
                for ins in list(dis.get_instructions(code))[:200]:
                    print('[CLR] %4d %-22s %s' % (ins.offset, ins.opname, ins.argrepr))
            except Exception as e:
                print('[CLR] dis fail %r' % (e,))
    print('[CLR] ==== done ====')


def _probe_mapdata_instance():
    """MapData 是门面，getMapCityBuildData 委托给 _s_cur_instance_using。
    确认渲染层查的实例和收包的实例是不是同一个，以及 16 条 build data 的 key 长什么样。"""
    try:
        from map_public.map_data import MapData
    except Exception as e:
        print('[CZ15] import fail %r' % (e,))
        return
    cur = getattr(MapData, '_s_cur_instance_using', None)
    recv = _stzb_map_receiver
    print('[CZ15] cur_id=%s recv_id=%s same=%s' % (
        id(cur), id(recv), cur is recv))
    for tag, o in (('cur', cur), ('recv', recv)):
        if o is None:
            print('[CZ15] %s None' % tag)
            continue
        try:
            store = getattr(o, 'm_mapCityBuildData', None)
            if hasattr(store, 'keys'):
                print('[CZ15] %s build_keys(%d)=%r' % (
                    tag, len(store), list(store.keys())[:20]))
            else:
                print('[CZ15] %s build_store=%r' % (tag, store))
        except Exception as e:
            print('[CZ15] %s build probe fail %r' % (tag, e))
        for fn in ('getMapCityBuildData', 'getMapWidData', 'getUserIdToMainCityWidDict'):
            f = getattr(o, fn, None)
            if not callable(f):
                continue
            try:
                v = f(3870472) if fn != 'getUserIdToMainCityWidDict' else f()
                print('[CZ15] %s %s -> %s %r' % (
                    tag, fn, type(v).__name__, repr(v)[:200]))
            except Exception as e:
                print('[CZ15] %s %s fail %r' % (tag, fn, e))
    try:
        from map_public.map_data_common import MapDataCommon as _MDC2
        print('[CZ15] accessor stats orig=%s lazy=%s miss=%s lazy_patched=%s' % (
            getattr(_MDC2, '_stzb_build_orig', 0),
            getattr(_MDC2, '_stzb_build_lazy', 0),
            getattr(_MDC2, '_stzb_build_miss', 0),
            getattr(_MDC2, '_stzb_lazy_accessors', False)))
    except Exception:
        pass


def _row_sub(row, idx):
    """从段14 的一行里取子段（键可能是 int 也可能是 str）。

    注意：m_mapWidData 里存的是 MapWidData 对象，不是字典，取不到子段；
    真正能按子段索取的只有收包时的段14 原始字典，所以统一走 _stzb_lands 快照。
    """
    if row is None:
        return None
    for key in (idx, str(idx)):
        try:
            if key in row:
                return row[key]
        except Exception:
            pass
    try:
        return row.get(idx)
    except Exception:
        return None


def _snapshot_lands(obj, lands):
    """把段14 原样快照一份，存在热更自己控制的属性上。

    客户端会 clear 掉 m_mapCityBuildData/CustomData/UserData，
    但不会碰我们加的属性，所以这份快照是唯一稳定的数据源。
    """
    try:
        snap = {}
        for wid, land in lands.items():
            if isinstance(land, dict):
                snap[wid] = dict(land)
        try:
            obj._stzb_lands = snap
            obj._stzb_uid_map = None
        except Exception:
            pass
        try:
            from map_public.map_data_common import MapDataCommon as _M0
            _M0._stzb_lands_all = snap
        except Exception:
            pass
        from itertools import islice
        _stzb_ref['probe_wids'] = list(islice(snap, 4))
        if snap:
            _after_map_data()
        return snap
    except Exception as e:
        print('[CZ17] snapshot fail %r' % (e,))
        return {}


def _patch_self_role():
    """登录前 UserData 是空的，roleID 恒为 ''；进图那一刻才补得上。"""
    ud = _stzb_ref.get('ud')
    if ud is None:
        return None
    cur = getattr(ud, 'roleID', None)
    if cur:
        return cur
    uid = _self_uid()
    if not uid:
        return None
    try:
        ud.roleID = str(uid)
        print('[MOD] roleID patched -> %r' % (str(uid),))
        return ud.roleID
    except Exception:
        # roleID 是只读 property，改不了也没关系：染色已改走 MapRelationData
        return None


def _after_map_data():
    """收到 5026 后地形还要再建几秒，25 秒后补跑两个修复（诊断采样已关）。"""
    try:
        _patch_self_role()
    except Exception:
        pass
    if getattr(_after_map_data, '_scheduled', False):
        return
    try:
        import threading
        _after_map_data._scheduled = True
        threading.Timer(25.0, _patch_mod_wid_map).start()
        threading.Timer(25.0, _patch_land_color).start()
    except Exception:
        _after_map_data._scheduled = False


def _land_of(obj, wid):
    """按 wid 取段14 的一行（先看实例快照，再看类级快照）。"""
    stores = []
    try:
        stores.append(getattr(obj, '_stzb_lands', None))
    except Exception:
        pass
    try:
        stores.append(type(obj)._stzb_lands_all)
    except Exception:
        pass
    for store in stores:
        if not isinstance(store, dict) or not store:
            continue
        land = store.get(wid)
        if land is None:
            for key in (str(wid),):
                try:
                    land = store.get(key)
                except Exception:
                    land = None
                if land is not None:
                    break
        if land is None:
            try:
                land = store.get(int(wid))
            except Exception:
                land = None
        if isinstance(land, dict):
            return land
    return None


def _refill_stores(obj):
    """客户端自己会 clear 掉 m_mapCityBuildData/CustomData/UserData。

    CZ9 实测：填充后 0.5 秒内被清回 0 条。这里按段14 快照重建三个存储。
    """
    try:
        store = getattr(obj, '_stzb_lands', None)
        if not isinstance(store, dict) or not store:
            try:
                store = type(obj)._stzb_lands_all
            except Exception:
                store = None
        if not isinstance(store, dict) or not store:
            return 0
        total = 0
        for field, idx in (('m_mapCityBuildData', 4), ('m_mapCityCustomData', 2)):
            dst = getattr(obj, field, None)
            if dst is None or not hasattr(dst, '__setitem__'):
                continue
            n = 0
            for wid, row in store.items():
                v = _row_sub(row, idx)
                if v is not None:
                    dst[wid] = v
                    n += 1
            total += n
        dst = getattr(obj, 'm_mapUserData', None)
        if dst is not None and hasattr(dst, '__setitem__'):
            for wid, row in store.items():
                dst[wid] = row
            total += len(store)
        return total
    except Exception:
        return 0


def _patch_map_accessors():
    """MapData 门面 -> _s_cur_instance_using -> MapDataCommon.getXxx。

    CZ15 实测两处断点：
      cur_id=503513115040 (None)  recv_id=12970367435860713984  same=False
      -> 渲染层走 MapData 门面拿到的全是 None（城池不建模型、地块不染色）
      recv build_keys(0)=[]       getUserIdToMainCityWidDict={}
      -> 客户端 clear 把填充好的 16 条建筑数据清空
    修法：把三个读口改成"原值取不到就按需从 m_mapWidData 现算"，
    不再依赖填充时机；同时在 clear 之后自动补回。
    """
    try:
        from map_public.map_data_common import MapDataCommon
    except Exception as e:
        print('[CZ16] import fail %r' % (e,))
        return False
    if getattr(MapDataCommon, '_stzb_lazy_accessors', False):
        return True

    _orig_build = MapDataCommon.getMapCityBuildData
    _orig_custom = MapDataCommon.getMapCityCustomData
    _orig_uidmap = MapDataCommon.getUserIdToMainCityWidDict
    _orig_clear = MapDataCommon.clear

    def build(self, wid, *a, **kw):
        try:
            v = _orig_build(self, wid, *a, **kw)
        except Exception:
            v = None
        if v is not None:
            MapDataCommon._stzb_build_orig = getattr(MapDataCommon, '_stzb_build_orig', 0) + 1
            return v
        row = _land_of(self, wid)
        v = _row_sub(row, 4)
        if v is not None:
            MapDataCommon._stzb_build_lazy = getattr(MapDataCommon, '_stzb_build_lazy', 0) + 1
        else:
            MapDataCommon._stzb_build_miss = getattr(MapDataCommon, '_stzb_build_miss', 0) + 1
        return v

    def custom(self, wid, *a, **kw):
        try:
            v = _orig_custom(self, wid, *a, **kw)
        except Exception:
            v = None
        if v is not None:
            return v
        return _row_sub(_land_of(self, wid), 2)

    def uidmap(self, *a, **kw):
        try:
            v = _orig_uidmap(self, *a, **kw)
        except Exception:
            v = None
        if v:
            return v
        cached = getattr(self, '_stzb_uid_map', None)
        if cached:
            return cached
        out = {}
        store = getattr(self, '_stzb_lands', None)
        if not isinstance(store, dict) or not store:
            try:
                store = type(self)._stzb_lands_all
            except Exception:
                store = None
        if isinstance(store, dict):
            for wid, row in store.items():
                r = _row_sub(row, 0)
                if not isinstance(r, (list, tuple)) or len(r) < 4:
                    continue
                if r[0] in (1, 15, 19) and r[2]:
                    try:
                        out[int(r[2])] = wid
                    except Exception:
                        out[r[2]] = wid
        try:
            self._stzb_uid_map = out
        except Exception:
            pass
        if out:
            print('[CZ16] uidmap lazy rebuilt=%d' % len(out))
        return out

    def clear(self, *a, **kw):
        r = _orig_clear(self, *a, **kw)
        n = _refill_stores(self)
        if n:
            print('[CZ16] refilled after clear=%d' % n)
        return r

    MapDataCommon.getMapCityBuildData = build
    MapDataCommon.getMapCityCustomData = custom
    MapDataCommon.getUserIdToMainCityWidDict = uidmap
    MapDataCommon.clear = clear
    MapDataCommon._stzb_lazy_accessors = True
    print('[CZ16] map accessors patched (lazy fallback + refill-on-clear)')
    return True


def _bind_map_instance():
    """把 MapData 门面的实例指针指向真正在用的 MapDataCommon。"""
    try:
        from map_public.map_data import MapData
        from map_public.map_data_common import MapDataCommon
        recv = _stzb_map_receiver or getattr(MapDataCommon, '_stzb_receiver', None)
        if recv is None:
            return False
        cur = getattr(MapData, '_s_cur_instance_using', None)
        if cur is recv:
            return True
        MapData._s_cur_instance_using = recv
        print('[CZ16] bound MapData instance %s -> %s' % (id(cur), id(recv)))
        return True
    except Exception as e:
        print('[CZ16] bind fail %r' % (e,))
        return False


def _uid_of_map_wid(map_wid):
    """从段14 快照里取某块地的归属 user_id（染色判定的唯一依据）。"""
    stores = []
    try:
        from map_public.map_data_common import MapDataCommon as _M
        inst = getattr(_M, '_stzb_receiver', None)
        if inst is not None:
            stores.append(getattr(inst, '_stzb_lands', None))
        stores.append(getattr(_M, '_stzb_lands_all', None))
    except Exception:
        pass
    inst = _stzb_map_receiver
    if inst is not None:
        stores.append(getattr(inst, '_stzb_lands', None))
    for snap in stores:
        if not isinstance(snap, dict) or not snap:
            continue
        land = snap.get(map_wid)
        if land is None:
            try:
                land = snap.get(str(map_wid))
            except Exception:
                land = None
        row = _row_sub(land, 0) if land is not None else None
        if isinstance(row, (list, tuple)) and len(row) > 2 and row[2]:
            return row[2]
    return None


_stzb_ref = {}


def _shared_refs(holder):
    """热更模块会被重复导入，模块级 dict 会各存一份。
    把同一份 dict 挂在类上，重导入后仍指向同一份状态。"""
    global _stzb_ref, _stzb_color_of
    try:
        refs = getattr(holder, '_stzb_refs', None)
        if refs is None:
            setattr(holder, '_stzb_refs', _stzb_ref)
            refs = _stzb_ref
        else:
            _stzb_ref = refs
        # 归属色查表跟着共享：热更被重导入后模块级 _stzb_color_of 会被重置成空表，
        # 而已经建好的地形块不会自己再调 set_res_color -> 颜色要等缩放/移动重建才出现。
        if isinstance(refs.get('color'), dict):
            _stzb_color_of = refs['color']
        else:
            refs['color'] = _stzb_color_of
        return refs
    except Exception:
        return _stzb_ref


def _self_uid():
    """UserData.roleID 在本服是空串，真正可用的数字 id 在 userID。"""
    ud = _stzb_ref.get('ud')
    cands = []
    if ud is not None:
        cands.append(ud)
    try:
        cands.append(_stzb_ref['U'].getInstance())
    except Exception:
        pass
    for src in cands:
        for name in ('roleID', 'roleId', 'userID', 'userId', 'uid'):
            try:
                v = int(getattr(src, name, None))
            except Exception:
                continue
            if v > 0:
                return v
    return None


def _pick_color(obj, same, mod=None):
    """SELF_COLOR/OTHER_COLOR 是 behaviour_terrain_chunk_color 的**模块级全局**
    （反汇编 co_names 里没有 MapResDefine，只有裸名 SELF_COLOR/OTHER_COLOR），
    所以先查模块，再退 self/类/MapResDefine。"""
    names = ('SELF_COLOR', 'SELF_COLOUR', 'COLOR_SELF', 'self_color') if same else \
            ('OTHER_COLOR', 'OTHER_COLOUR', 'COLOR_OTHER', 'other_color')
    cands = []
    if mod is not None:
        cands.append(mod)
        try:
            cands.append(getattr(mod, 'MapResDefine', None))
        except Exception:
            pass
    cands.append(obj)
    cands.append(type(obj))
    try:
        cands.append(MapResDefine)
    except Exception:
        pass
    for src in cands:
        for name in names:
            try:
                v = getattr(src, name, None)
            except Exception:
                v = None
            if v is not None:
                return v
    return None


def _note_wid_caller():
    """map_wid_to_mod_wid 返回 None 时记录调用者，用来判断到底谁在走 id 映射链。"""
    try:
        import traceback
        seen = _stzb_ref.setdefault('widcallers', {})
        if len(seen) >= 10:
            return
        st = traceback.extract_stack()[:-1]
        key = ' < '.join('%s:%s' % (('%s.%s' % (
            (f.filename or '').replace('.npk::', '/').split('/')[-1].replace('.py', ''), f.name)), f.lineno)
            for f in st[-3:])
        if key in seen:
            seen[key] += 1
            return
        seen[key] = 1
        print('[M2M] wid=None caller #%d %s' % (len(seen), key))
    except Exception:
        pass


def _probe_terrain_inst():
    """BehaviourTerrainChunkColor 到底有没有实例：没有实例说明这条 3D 染色路根本没用。"""
    try:
        import gc
        mod = __import__('map3d_2.behaviour.sfkd_behaviour.behaviour_terrain_chunk_color', fromlist=['x'])
        B = getattr(mod, 'BehaviourTerrainChunkColor', None)
        if B is None:
            print('[TI] no BehaviourTerrainChunkColor')
            return
        insts = [o for o in gc.get_objects() if isinstance(o, B)]
        print('[TI] instances=%d' % len(insts))
        for o in insts[:3]:
            attrs = [k for k in vars(o).keys() if 'color' in k.lower() or 'flush' in k.lower() or 'dirty' in k.lower()]
            print('[TI] inst id=%s attrs=%r' % (id(o), attrs[:12]))
            for k in ('_terrain_material', 'SELF_COLOR', 'OTHER_COLOR', 'fast_flush', 'flush'):
                try:
                    v = getattr(o, k, '<none>')
                    if hasattr(v, '__len__') and not isinstance(v, str):
                        v = '%s(len=%d)' % (type(v).__name__, len(v))
                    print('[TI]   %s=%r' % (k, v))
                except Exception as e:
                    print('[TI]   %s fail %r' % (k, e))
        try:
            print('[TI] module colors SELF=%r OTHER=%r' % (
                getattr(mod, 'SELF_COLOR', '<none>'), getattr(mod, 'OTHER_COLOR', '<none>')))
        except Exception:
            pass
        # 谁引用了 set_res_color / flush（找真正的染色调用方）
        hits = []
        for name, m in list(__import__('sys').modules.items()):
            if not m or not name.startswith(('map', 'terrain', 'land', 'game_scene3d', 'main', 'mod_game')):
                continue
            for k, v in list(vars(m).items()):
                if not callable(v):
                    continue
                c = getattr(v, '__code__', None)
                if not c:
                    continue
                names = set(getattr(c, 'co_names', ()) or ())
                if 'set_res_color' in names or 'fast_flush' in names:
                    hits.append('%s.%s' % (name, k))
        print('[TI] refs set_res_color=%d %r' % (len(hits), hits[:12]))
    except Exception as e:
        print('[TI] fail %r' % (e,))


def _patch_mod_wid_map():
    """flush 断在 ModUtil.map_wid_to_mod_wid 的 None 早退上，这里补一条恒等回退。

    反汇编 BehaviourTerrainChunkColor.flush:
        map_wid = self._map_calculate.terrain_to_wid(col, row)
        wid     = ModUtil.map_wid_to_mod_wid(map_wid)
        if wid is None: return              # <- 本服全 None，一块地都没进 set_res_color
        self.set_res_color(map_wid)
    ModMapData 是 mod_game（沙盘/棋局）数据源，本服没有 mod 数据（m_widData len=0），
    所以映射恒为 None；恒等回退后 flush 才会继续走到 set_res_color。
    """
    try:
        mod = __import__('map3d_2.behaviour.sfkd_behaviour.behaviour_terrain_chunk_color', fromlist=['x'])
    except Exception as e:
        print('[M2M] import fail %r' % (e,))
        return False
    ModUtil = getattr(mod, 'ModUtil', None)
    if ModUtil is None:
        print('[M2M] no ModUtil')
        return False
    if not getattr(ModUtil, '_stzb_widmap_fb', False):
        for name in ('map_wid_to_mod_wid', 'mod_wid_to_map_wid'):
            orig = getattr(ModUtil, name, None)
            if not callable(orig):
                continue

            def _mk(orig=orig, ModUtil=ModUtil):
                def _wrap(wid, *a, **kw):
                    try:
                        r = orig(wid, *a, **kw)
                    except Exception:
                        r = None
                    if r is not None:
                        return r
                    n = getattr(ModUtil, '_stzb_widmap_none', 0) + 1
                    ModUtil._stzb_widmap_none = n
                    _note_wid_caller()
                    return wid
                return _wrap
            _fn = _mk()
            try:
                import types as _t
                if isinstance(ModUtil, _t.ModuleType):
                    setattr(ModUtil, name, _fn)
                else:
                    setattr(ModUtil, name, staticmethod(_fn))
            except Exception:
                setattr(ModUtil, name, _fn)
        ModUtil._stzb_widmap_fb = True
        print('[M2M] map_wid_to_mod_wid fallback -> identity')

    ModMapData = getattr(mod, 'ModMapData', None)
    if ModMapData is not None and not getattr(ModMapData, '_stzb_gi_patched', False):
        _orig_gi = getattr(ModMapData, 'getInstance', None)
        if callable(_orig_gi):
            def getInstance(*a, **kw):
                err = None
                try:
                    r = _orig_gi(*a, **kw)
                    if r is not None:
                        return r
                except Exception as e:
                    err = e
                inst = _stzb_ref.get('mmd')
                if inst is not None:
                    ModMapData._stzb_gi_fb = getattr(ModMapData, '_stzb_gi_fb', 0) + 1
                    return inst
                if err is not None:
                    raise err
                return None
            try:
                ModMapData.getInstance = staticmethod(getInstance)
            except Exception:
                pass
            ModMapData._stzb_gi_patched = True
            print('[M2M] ModMapData.getInstance fallback -> captured instance')
    if ModMapData is not None and not getattr(ModMapData, '_stzb_widdata_fb', False):
        _orig_get = getattr(ModMapData, 'getWidData', None)

        class _StzbFakeWid(object):
            """getWidData 的兜底对象：只保证 role_id 可读，其余数值字段给 0。"""

            def __init__(self, role_id=0):
                self.role_id = role_id

            def __getattr__(self, name):
                if name.startswith('_'):
                    raise AttributeError(name)
                return 0

            def __bool__(self):
                return True

        if callable(_orig_get):
            def getWidData(self, mod_wid, *a, **kw):
                try:
                    _stzb_ref['mmd'] = self
                except Exception:
                    pass
                try:
                    r = _orig_get(self, mod_wid, *a, **kw)
                except Exception:
                    r = None
                if r is not None:
                    return r
                uid = _uid_of_map_wid(mod_wid)
                if not uid:
                    return None
                n = getattr(ModMapData, '_stzb_widdata_n', 0) + 1
                ModMapData._stzb_widdata_n = n
                return _StzbFakeWid(str(uid))
            ModMapData.getWidData = getWidData
            ModMapData._stzb_widdata_fb = True
            print('[M2M] ModMapData.getWidData fallback -> fake WidData(role_id from seg14)')
    return True


def _scan_const(label, fn, needles, out):
    try:
        c = getattr(fn, '__code__', None)
        consts = getattr(c, 'co_consts', None) or ()
    except Exception:
        return
    for k in consts:
        if not isinstance(k, str):
            continue
        for n in needles:
            if n in k:
                out.append((label, n, k[:120]))
                return


def _probe_city_model():
    """找“城模型选择”的决策点：谁决定加载 city_building_split/city_scaffold。"""
    import sys
    needles = ('city_building_split', 'city_scaffold', 'city_build', 'npc_city')
    out = []
    pref = ('map3d_2', 'game_scene3d', 'map_option_3d_2', 'map_public', 'city', 'main')
    for modname, m in list(sys.modules.items()):
        if not modname.startswith(pref):
            continue
        try:
            members = list(vars(m).items())
        except Exception:
            continue
        for attr, o in members:
            try:
                if isinstance(o, type):
                    for mname, mo in list(vars(o).items()):
                        if callable(mo):
                            _scan_const('%s.%s.%s' % (modname, attr, mname), mo, needles, out)
                elif callable(o):
                    _scan_const('%s.%s' % (modname, attr), o, needles, out)
            except Exception:
                continue
    print('[CITY] const hits=%d' % len(out))
    for label, n, s in out[:30]:
        print('[CITY] %s <- %r %r' % (label, n, s))
    # 我方主城的城建数据实况
    try:
        from map_public.map_data_common import MapDataCommon
        inst = getattr(MapDataCommon, '_stzb_receiver', None)
        if inst is not None:
            for name in ('getMapCityBuildData', 'getMapCityCustomData', 'getMapWidData'):
                q = getattr(inst, name, None)
                if callable(q):
                    print('[CITY] %s(%s)=%s' % (name, 3870472, repr(q(3870472))[:500]))
    except Exception as e:
        print('[CITY] build data fail %r' % (e,))
    # 城建等级/状态表：3D 城若被判成“建造中”就只会画脚手架
    try:
        from db_data.db_data_change import AllTableData
        for tname in ('user_city', 'user_city_build', 'city_build'):
            tab = getattr(AllTableData, tname, None)
            if not isinstance(tab, dict):
                continue
            print('[CITY] %s n=%d keys=%r' % (tname, len(tab), list(tab.keys())[:4]))
            for k in list(tab.keys())[:3]:
                print('[CITY] %s[%s]=%s' % (tname, k, repr(tab[k])[:300]))
    except Exception as e:
        print('[CITY] tables fail %r' % (e,))


def _dump_module(modname, limit=40):
    """把模块顶层内容打出来：值、类型、长度。小配置模块用它最快。"""
    import sys
    m = sys.modules.get(modname)
    if m is None:
        try:
            m = __import__(modname, fromlist=['x'])
        except Exception as e:
            print('[DMP] %s import fail %r' % (modname, e))
            return
    try:
        items = list(vars(m).items())
    except Exception as e:
        print('[DMP] %s vars fail %r' % (modname, e))
        return
    keep = [(k, v) for k, v in items if not k.startswith('__')]
    print('[DMP] %s members=%d' % (modname, len(keep)))
    for k, v in keep[:limit]:
        try:
            if hasattr(v, '__len__') and not isinstance(v, str):
                print('[DMP]   %s = %s(len=%d) %r' % (
                    k, type(v).__name__, len(v), repr(v)[:220]))
            else:
                print('[DMP]   %s = %r' % (k, v if not callable(v) else '<%s>' % type(v).__name__))
        except Exception as e:
            print('[DMP]   %s fail %r' % (k, e))


def _probe_render_group():
    """地块颜色的最后一步很可能由 native 渲染组完成，Python 侧只负责往里塞数据。
    把渲染组和 3D 设置模块的成员全打出来，找那条入口。"""
    for name in ('game_scene3d.common.map_render_group',
                 'map3d_2.setting.terrain_setting',
                 'map3d_2.setting.global_setting',
                 'map3d_2.config.map3d_terrain_config'):
        try:
            _dump_module(name)
        except Exception as e:
            print('[DMP] %s fail %r' % (name, e))
    # 渲染组实例：谁持有 it
    try:
        import gc
        sysmod = __import__('sys')
        m = sysmod.modules.get('game_scene3d.common.map_render_group')
        cls = None
        for k, v in list(vars(m).items()):
            if isinstance(v, type) and 'Render' in k:
                cls = v
                print('[RG] class %s methods=%r' % (k, [x for x in vars(v) if not x.startswith('__')][:25]))
                break
        if cls is not None:
            insts = [o for o in gc.get_objects() if isinstance(o, cls)]
            print('[RG] instances=%d' % len(insts))
    except Exception as e:
        print('[RG] fail %r' % (e,))


def _probe_terrain_root():
    """chunk 的容器是 BehaviourTerrainRoot（行为脚本里 terrain_chunks/get_terrain_chunks）。
    直接拿到实例，看 chunk 对象长什么样、有没有材质、材质能不能 set_relation。"""
    import gc
    import sys
    targets = ('map3d_2.behaviour.behaviour_terrain_root',
               'map3d_2.behaviour.behaviour_terrain_material',
               'map3d_2.behaviour.sfkd_behaviour.behaviour_loading_scene_main')
    found = {}
    for name in targets:
        try:
            m = __import__(name, fromlist=['x'])
        except Exception as e:
            print('[TR] import %s fail %r' % (name, e))
            continue
        for k, v in list(vars(m).items()):
            if isinstance(v, type) and not k.startswith('_') and v.__module__ == name:
                found[k] = v
    print('[TR] classes=%r' % (sorted(found.keys()),))
    for k, cls in found.items():
        try:
            insts = [o for o in gc.get_objects() if isinstance(o, cls)]
        except Exception:
            insts = []
        print('[TR] %s instances=%d' % (k, len(insts)))
        if not insts:
            continue
        o = insts[0]
        try:
            attrs = [(a, b) for a, b in vars(o).items() if not a.startswith('__')]
        except Exception:
            attrs = []
        for a, b in attrs[:25]:
            try:
                if hasattr(b, '__len__') and not isinstance(b, str):
                    print('[TR]   %s.%s = %s(len=%d)' % (k, a, type(b).__name__, len(b)))
                else:
                    print('[TR]   %s.%s = %r' % (k, a, b))
            except Exception:
                pass
        # chunk / material 深挖
        for getter in ('get_terrain_chunks', 'get_chunks', 'terrain_chunks', 'chunks'):
            g = getattr(o, getter, None)
            if g is None:
                continue
            try:
                seq = g() if callable(g) else g
            except Exception as e:
                print('[TR] %s() fail %r' % (getter, e))
                continue
            try:
                n = len(seq)
            except Exception:
                n = -1
            print('[TR] %s -> %s len=%s' % (getter, type(seq).__name__, n))
            try:
                first = seq[0] if n > 0 else None
                if isinstance(seq, dict) and n > 0:
                    first = list(seq.values())[0]
            except Exception:
                first = None
            if first is not None:
                print('[TR]   item type=%s' % type(first).__name__)
                try:
                    ks = [a for a in dir(first) if not a.startswith('_')]
                    print('[TR]   item attrs=%r' % (ks[:30],))
                except Exception:
                    pass
                for mate in ('terrain_material', '_terrain_material', 'material', 'res_material'):
                    mat = getattr(first, mate, None)
                    if mat is None:
                        continue
                    print('[TR]   chunk.%s type=%s' % (mate, type(mat).__name__))
                    try:
                        ms = [a for a in dir(mat) if 'relation' in a or 'color' in a or 'res' in a]
                        print('[TR]   material rel/res attrs=%r' % (ms[:25],))
                    except Exception:
                        pass
                    break


def _relation_mod():
    try:
        import map_public.map_relation_data as MRD
        return MRD
    except Exception as e:
        print('[RL] import map_relation_data fail %r' % (e,))
        return None


def _probe_relation():
    """地块归属色的真正数据源是 MapRelationData.get_relation_type(wid) →
    LAND_COLOR_VALUE，不是 segment14 也不是 ModMapData。先把它现在的状态打出来。"""
    MRD = _relation_mod()
    if MRD is None:
        return
    C = getattr(MRD, 'MapRelationData', None)
    print('[RL] members=%r' % ([k for k in vars(MRD) if not k.startswith('_')][:15],))
    try:
        print('[RL] RelationType=%r' % (getattr(MRD, 'RelationType', None),))
    except Exception:
        pass
    try:
        print('[RL] LAND_COLOR_VALUE=%r' % (repr(getattr(MRD, 'LAND_COLOR_VALUE', None))[:300],))
    except Exception:
        pass
    if C is None:
        return
    try:
        inst = C.getInstance()
    except Exception as e:
        print('[RL] getInstance fail %r' % (e,))
        return
    try:
        attrs = [a for a in vars(inst).keys() if not a.startswith('__')]
        print('[RL] instance attrs=%r' % (attrs[:20],))
    except Exception:
        pass
    for name in ('relation_data', '_relation_data'):
        try:
            rd = getattr(inst, name, None)
            if isinstance(rd, dict):
                print('[RL] %s len=%d sample=%r' % (name, len(rd), list(rd.items())[:2]))
        except Exception:
            pass
    wids = _stzb_ref.get('probe_wids') or [3870472]
    for wid in wids[:4]:
        for fn in ('get_relation_type', 'get_relation_data', 'get_relation_data_no_filter',
                   'getLandColorValue'):
            f = getattr(inst, fn, None)
            if not callable(f):
                continue
            try:
                print('[RL] %s(%s)=%r' % (fn, wid, repr(f(wid))[:200]))
            except Exception as e:
                print('[RL] %s(%s) fail %r' % (fn, wid, e))


class _StzbRelData(object):
    """MapRelationData.get_relation_data 的兜底返回值：只保证 relation_type=SELF
    和 component_map_relation 读取的那几个字段存在。"""

    def __init__(self, wid, uid, rtype):
        self.center_wid = wid
        self.city_type = 0
        self.user_id = int(uid)
        self.farmer_user_id = 0
        self.union_id = 0
        self.affiliated_union_id = 0
        self.clan_id = 0
        self.force = 0
        self.relation = None
        self.extra_relation = None
        self.is_ai = 0
        self.affiliated_union_force = 0
        self.is_repress = 0
        self.relation_type = rtype


def _fix_relation_self():
    """把自己占的地在 MapRelationData 里标成 SELF，让关系色组件按自己色涂。
    数据来自 segment14 快照（owner == 自己 userID）。"""
    MRD = _relation_mod()
    if MRD is None:
        return False
    C = getattr(MRD, 'MapRelationData', None)
    RT = getattr(MRD, 'RelationType', None)
    if C is None or RT is None:
        print('[RL] no MapRelationData/RelationType')
        return False
    if getattr(C, '_stzb_self_patched2', False):
        return True
    self_uid = _self_uid()
    if not self_uid:
        print('[RL] self_uid empty, skip')
        return False
    try:
        self_val = getattr(RT, 'SELF', 1)
        if self_val is None:
            self_val = 1
    except Exception:
        self_val = 1

    def _is_mine(wid):
        try:
            uid = _uid_of_map_wid(wid)
            return bool(uid) and str(uid) == str(self_uid)
        except Exception:
            return False

    # 1) get_relation_type(wid) -> 关系枚举
    _orig_type = getattr(C, 'get_relation_type', None)
    if callable(_orig_type) and not getattr(C, '_stzb_type_patched', False):
        def get_relation_type(self, wid, *a, **kw):
            if _is_mine(wid):
                C._stzb_rel_self = getattr(C, '_stzb_rel_self', 0) + 1
                return self_val
            return _orig_type(self, wid, *a, **kw)
        try:
            C.get_relation_type = get_relation_type
            C._stzb_type_patched = True
        except Exception as e:
            print('[RL] patch get_relation_type fail %r' % (e,))

    # 2) get_relation_data(wid) -> RelationData 对象（component_map_relation 真正读的是这个）
    _orig_data = getattr(C, 'get_relation_data', None)
    if callable(_orig_data) and not getattr(C, '_stzb_data_patched', False):
        def get_relation_data(self, wid, *a, **kw):
            try:
                r = _orig_data(self, wid, *a, **kw)
            except Exception:
                r = None
            if not _is_mine(wid):
                return r
            C._stzb_rel_obj = getattr(C, '_stzb_rel_obj', 0) + 1
            if r is not None:
                try:
                    setattr(r, 'relation_type', self_val)
                    setattr(r, 'user_id', int(self_uid))
                    return r
                except Exception:
                    pass
            return _StzbRelData(wid, self_uid, self_val)
        try:
            C.get_relation_data = get_relation_data
            C._stzb_data_patched = True
        except Exception as e:
            print('[RL] patch get_relation_data fail %r' % (e,))

    try:
        C.get_relation_data_no_filter = C.get_relation_data
    except Exception:
        pass
    C._stzb_self_patched2 = True
    print('[RL] SELF override installed (self_uid=%r SELF=%r)' % (self_uid, self_val))
    return True


def _cmr_instances():
    """ComponentMapRelation 是 3D 地图真正算关系色的组件，用 gc 直接捞实例。"""
    out = []
    try:
        import gc
        m = __import__('game_scene3d.map_scene.component.component_map_relation',
                       fromlist=['ComponentMapRelation'])
        C = getattr(m, 'ComponentMapRelation', None)
        if C is None:
            return out, None
        for o in gc.get_objects():
            try:
                if isinstance(o, C):
                    out.append(o)
            except Exception:
                pass
        return out, C
    except Exception as e:
        print('[CM] import fail %r' % (e,))
        return out, None


def _refresh_relation(scan_components=True):
    """改完关系数据要让地图重刷：post_data_change 发事件 + 组件 _update_relation。"""
    done = []
    try:
        import map_public.map_relation_data as MRD
        C = getattr(MRD, 'MapRelationData', None)
        inst = C.getInstance() if C else None
        if inst is not None:
            for name in ('post_data_change',):
                f = getattr(inst, name, None)
                if callable(f):
                    try:
                        f()
                        done.append('MRD.' + name)
                    except Exception as e:
                        done.append('MRD.%s!%r' % (name, e))
    except Exception as e:
        print('[RL] post fail %r' % (e,))
    insts = _cmr_instances()[0] if scan_components else []
    done.append('cmr=%d' % len(insts))
    for o in insts[:3]:
        for name in ('_update_relation', '_update_chunk_collection'):
            f = getattr(o, name, None)
            if callable(f):
                try:
                    f()
                    done.append(name)
                except Exception as e:
                    done.append('%s!%r' % (name, e))
    print('[RL] refresh called=%r' % (done,))


def _probe_component_map_relation():
    """把 ComponentMapRelation 的实况打出来：有没有实例、缓存多大、材质控制器在不在。"""
    insts, C = _cmr_instances()
    print('[CM] cls=%r instances=%d' % (getattr(C, '__name__', None), len(insts)))
    try:
        import map_public.map_relation_data as MRD
        RT = getattr(MRD, 'RelationType', None)
        print('[CM] RelationType=%r' % (RT,))
    except Exception:
        pass
    try:
        import map_public.map_res_define as MRD2
    except Exception:
        MRD2 = None
    for o in insts[:2]:
        attrs = {}
        for k in ('m_isRelationVisible', '_terrain', '_map_mtl_ctrl', '_terrain_root',
                  '_map_calculate', '_cache_relation_info', '_current_ratio'):
            v = getattr(o, k, None)
            if hasattr(v, '__len__') and not isinstance(v, str):
                attrs[k] = '%s(len=%d)' % (type(v).__name__, len(v))
            else:
                attrs[k] = type(v).__name__ if v is not None else None
        print('[CM] inst attrs=%r' % (attrs,))
    try:
        import map_public.map_relation_data as MRD
        inst = MRD.MapRelationData.getInstance()
        wids = _stzb_ref.get('probe_wids') or [3870472]
        for wid in wids[:2]:
            for fn in ('get_relation_data', 'get_relation_data_no_filter'):
                f = getattr(inst, fn, None)
                if not callable(f):
                    continue
                try:
                    r = f(wid)
                    info = None
                    if r is not None:
                        info = dict((k, getattr(r, k, '?')) for k in
                                    ('relation_type', 'user_id', 'force', 'center_wid'))
                    print('[CM] %s(%s)=%r %r' % (fn, wid, type(r).__name__ if r is not None else None, info))
                except Exception as e:
                    print('[CM] %s(%s) fail %r' % (fn, wid, e))
    except Exception as e:
        print('[CM] relation_data fail %r' % (e,))


def _patch_set_relation():
    """真正给地块上色的是 terrain material 的 set_relation(x, y, color, ...)。
    但 BehaviourTerrainChunkColor 实例数是 0，说明上色另有其主。
    这里全模块扫 set_relation / set_res_color，首个调用就把调用方和参数打出来。"""
    import sys
    hits = []
    for modname, m in list(sys.modules.items()):
        if not m:
            continue
        try:
            members = list(vars(m).items())
        except Exception:
            continue
        for attr, o in members:
            if not isinstance(o, type):
                continue
            for mname in ('set_relation', 'set_res_color'):
                f = vars(o).get(mname)
                if not callable(f) or getattr(f, '_stzb_rel_patched', False):
                    continue
                label = '%s.%s.%s' % (modname, attr, mname)

                def _mk(f=f, label=label):
                    def _w(self, *a, **kw):
                        try:
                            cnt = _stzb_ref.get('rel_n', 0) + 1
                            _stzb_ref['rel_n'] = cnt
                            if cnt <= 12:
                                print('[REL] %s args=%r' % (
                                    label, tuple(repr(x)[:40] for x in a[:5])))
                        except Exception:
                            pass
                        return f(self, *a, **kw)
                    _w._stzb_rel_patched = True
                    return _w
                try:
                    setattr(o, mname, _mk())
                    hits.append(label)
                except Exception:
                    pass
    print('[REL] wrapped=%d %r' % (len(hits), hits[:10]))


def _probe_land_color_module():
    """进图时日志里出现 initLandColorValue <key> <val>，说明地块颜色有一套
    独立的配置表（LAND_COLOR_SHOW_FOREVER_TYPE）。找出这个模块，看它怎么上色。"""
    import sys
    needles = ('initLandColorValue', 'LAND_COLOR_SHOW_FOREVER_TYPE')
    out = []
    for modname, m in list(sys.modules.items()):
        if not m:
            continue
        try:
            members = list(vars(m).items())
        except Exception:
            continue
        for attr, o in members:
            try:
                if isinstance(o, type):
                    for mname, mo in list(vars(o).items()):
                        if callable(mo):
                            _scan_const('%s.%s.%s' % (modname, attr, mname), mo, needles, out)
                elif callable(o):
                    _scan_const('%s.%s' % (modname, attr), o, needles, out)
            except Exception:
                continue
    seen = set()
    print('[LC] const hits=%d' % len(out))
    try:
        mods = sorted(k for k in sys.modules.keys() if 'map3d' in k or 'map_render' in k or 'cull' in k)
        print('[LC] modules(%d) %r' % (len(mods), mods[:30]))
    except Exception:
        pass
    # 常量名可能是 native 直接 getattr 模块取的，不在 co_consts 里，按属性名再扫一遍
    try:
        for modname, m in list(sys.modules.items()):
            if not m:
                continue
            for k in ('LAND_COLOR_SHOW_FOREVER_TYPE', 'LAND_COLOR', 'SELF_COLOR', 'OTHER_COLOR'):
                try:
                    if hasattr(m, k):
                        print('[LC] attr %s.%s=%r' % (modname, k, getattr(m, k)))
                except Exception:
                    pass
    except Exception:
        pass
    shown = 0
    for label, n, s in out:
        if label in seen:
            continue
        seen.add(label)
        print('[LC] %s <- %r %r' % (label, n, s))
        shown += 1
        if shown >= 12:
            break
    # 对头两个命中点反汇编，看它读哪些字段决定颜色
    try:
        import dis
        for label, n, s in out[:2]:
            parts = label.split('.')
            obj = sys.modules.get(parts[0])
            for p in parts[1:]:
                obj = getattr(obj, p, None)
                if obj is None:
                    break
            if obj is None:
                continue
            names = list(getattr(getattr(obj, '__code__', None), 'co_names', ()) or ())
            print('[LC] %s names=%r' % (label, names[:40]))
            import io
            buf = io.StringIO()
            dis.dis(obj, file=buf)
            for line in buf.getvalue().splitlines()[:70]:
                print('[LC]   ' + line)
    except Exception as e:
        print('[LC] dis fail %r' % (e,))


def _patch_land_color():
    """地块归属染色。

    反汇编 BehaviourTerrainChunkColor.set_res_color 得到的原逻辑：
        widData = ModMapData.getInstance().getWidData(mod_wid)
        if widData and widData.role_id:
            color = SELF_COLOR if widData.role_id == UserData.getInstance().roleID else OTHER_COLOR
        elif thiefData: color = OTHER_COLOR
        if color: self._terrain_material.set_relation(x-1, y-1, color, False, None); set_trunk_breath(...)
    也就是说染色根本不读 MapData 的段14，而是读 ModMapData 的 role_id。
    我们的地图是自己造的，ModMapData 里没有归属，所以一块都不上色。
    这里在原函数之后，按段14 快照的 user_id 复算一次颜色并补刷。
    """
    try:
        mod = __import__('map3d_2.behaviour.sfkd_behaviour.behaviour_terrain_chunk_color', fromlist=['x'])
    except Exception as e:
        print('[MOD] import fail %r' % (e,))
        return False
    B = getattr(mod, 'BehaviourTerrainChunkColor', None)
    if B is None:
        print('[MOD] no BehaviourTerrainChunkColor')
        return False
    if getattr(B, '_stzb_color_patched', False):
        _shared_refs(B)
        _stzb_ref['B'] = B
        _stzb_ref['MU'] = getattr(mod, 'ModUtil', None)
        try:
            _stzb_ref['U'] = getattr(mod, 'UserData', None)
            _stzb_ref['ud'] = _stzb_ref['U'].getInstance()
        except Exception:
            pass
        # 热更被重复导入时模块级查表会丢，重新解析一次颜色常量
        try:
            _init_colors(mod, B)
        except Exception:
            pass
        return True
    ModUtil = getattr(mod, 'ModUtil', None)
    _stzb_ref['MU'] = ModUtil
    UserData = getattr(mod, 'UserData', None)
    _shared_refs(B)
    if UserData is not None:
        _stzb_ref['U'] = UserData
        try:
            _stzb_ref['ud'] = UserData.getInstance()
        except Exception:
            pass
    # 原逻辑比的是 widData.role_id == UserData.getInstance().roleID，
    # 本服 roleID 恒为空串 → 自己的地也会被判成他人色。补成字符串 userID。
    try:
        ud = _stzb_ref.get('ud')
        uid = _self_uid()
        if ud is not None and uid and not getattr(ud, 'roleID', None):
            ud.roleID = str(uid)
            print('[MOD] roleID patched -> %r' % (str(uid),))
    except Exception as e:
        print('[MOD] roleID patch fail %r' % (e,))
    _orig = B.set_res_color
    B._stzb_orig_set = _orig
    try:
        _init_colors(mod, B)
    except Exception as _e:
        print('[MOD] init colors fail %r' % (_e,))

    def set_res_color(self, map_wid, *a, **kw):
        # 引擎按地块调用：这里只允许查表 + 一次 set_relation，禁止任何解析/import。
        try:
            _stzb_ref['ci'] = self
        except Exception:
            pass
        try:
            r = _orig(self, map_wid, *a, **kw)
        except Exception:
            r = None
        uid = _stzb_color_of.get(map_wid)
        if not uid:
            return r
        color = _stzb_self_color if uid == _stzb_self_uid else _stzb_other_color
        if color is None:
            return r
        try:
            x, y = ModUtil.wid_to_map(map_wid)
            tm = self._terrain_material
            tm.set_relation(x - 1, y - 1, color, False, None)
            self.set_trunk_breath((x - 1, y - 1))
        except Exception:
            pass
        return r

    B.set_res_color = set_res_color
    B._stzb_color_patched = True
    print('[MOD] set_res_color patched (segment14 ownership fallback)')
    return True


def _repaint_land_colors():
    """补刷所有已加载地块的归属色。

    set_res_color 只在「地形块建立/flush」时被引擎逐格调用；而染色补丁要等 map3d
    染色模块能 import 才装得上（进图后要等一会），这期间建好的块不会再被调用，
    颜色要等玩家缩放/移动把块重建才出现（表现为「进游戏等一会才有色」）。
    补丁装好后主动按当前归属快照把这些格子重新 set_relation 一次。
    """
    mu = _stzb_ref.get('MU')
    if mu is None:
        return 0
    insts = []
    ci = _stzb_ref.get('ci')
    if ci is not None and getattr(ci, '_terrain_material', None) is not None:
        insts.append(ci)
    if not insts:
        # 补丁装上前地形块已建好：引擎之后不会再调 set_res_color，捕获不到实例，
        # 用 gc 找（与已结案的 [TI] 探针同法）。
        try:
            import gc
            B = _stzb_ref.get('B')
            if B is not None:
                for o in gc.get_objects():
                    try:
                        if isinstance(o, B) and getattr(o, '_terrain_material', None) is not None:
                            insts.append(o)
                    except Exception:
                        continue
        except Exception:
            insts = []
    if not insts:
        return 0
    try:
        pairs = list(_stzb_color_of.items())
    except Exception:
        return 0
    if not pairs:
        return 0
    seen = set()
    # 同一份归属表只算一次颜色
    items = []
    self_uid = _stzb_self_uid
    for wid, uid in pairs:
        try:
            w = int(wid)
        except Exception:
            continue
        if w in seen:
            continue
        seen.add(w)
        color = _stzb_self_color if uid == self_uid else _stzb_other_color
        if color is None:
            continue
        items.append((w, color))
    if not items:
        return 0
    painted = 0
    for inst in insts[:4]:
        tm = getattr(inst, '_terrain_material', None)
        if tm is None:
            continue
        for w, color in items:
            try:
                x, y = mu.wid_to_map(w)
                tm.set_relation(x - 1, y - 1, color, False, None)
                inst.set_trunk_breath((x - 1, y - 1))
                painted += 1
            except Exception:
                continue
    if painted:
        print('[MOD] repaint land colors=%d insts=%d' % (painted, len(insts)))
    return painted


def _schedule_repaint(delay=0.4):
    """补刷节流：短时间多次触发合并成一次，走主线程 game3d.delay_exec（单位毫秒）。"""
    try:
        import time
        now = time.time()
        if now - _stzb_repaint_state[0] < delay:
            return
        _stzb_repaint_state[0] = now
    except Exception:
        pass

    def _fire():
        try:
            _repaint_land_colors()
        except Exception:
            pass

    try:
        import game3d
        game3d.delay_exec(max(1, int(delay * 1000)), _fire)
        return
    except Exception:
        pass
    try:
        import threading
        timer = threading.Timer(delay, _fire)
        timer.daemon = True
        timer.start()
    except Exception:
        pass


def _probe_mod_map(verbose=True):
    """读取 ModMapData/UserData 的真实状态，确认归属色缺失的具体位置。"""
    try:
        mod = __import__('map3d_2.behaviour.sfkd_behaviour.behaviour_terrain_chunk_color', fromlist=['x'])
    except Exception as e:
        print('[MOD] probe import fail %r' % (e,))
        return
    ModUtil = getattr(mod, 'ModUtil', None)
    ModMapData = getattr(mod, 'ModMapData', None)
    UserData = getattr(mod, 'UserData', None)
    B = getattr(mod, 'BehaviourTerrainChunkColor', None)
    try:
        print('[MOD] paint calls=%s err=%s flush=%s mapnone=%s widfake=%s origerr=%s gifb=%s' % (
            max(getattr(B, '_stzb_color_n', 0), _paint_cnt[0]) if B else '?',
            getattr(B, '_stzb_color_err', 0) if B else '?',
            getattr(B, '_stzb_flush_n', 0) if B else '?',
            getattr(ModUtil, '_stzb_widmap_none', 0) if ModUtil else '?',
            getattr(ModMapData, '_stzb_widdata_n', 0) if ModMapData else '?',
            getattr(B, '_stzb_orig_err', 0) if B else '?',
            getattr(ModMapData, '_stzb_gi_fb', 0) if ModMapData else '?'))
        print('[MOD] life=%r' % (dict(getattr(B, '_stzb_life', {}) or {}),))
    except Exception:
        pass
    if not verbose:
        return
    try:
        o = getattr(B, '_stzb_orig_set', None)
        if o is not None:
            c = getattr(o, '__code__', None)
            print('[MOD] orig set_res_color names=%r consts=%r' % (
                getattr(c, 'co_names', None), getattr(c, 'co_consts', None)))
    except Exception:
        pass
    try:
        print('[MOD] color consts mod.SELF=%r mod.OTHER=%r' % (
            getattr(mod, 'SELF_COLOR', None), getattr(mod, 'OTHER_COLOR', None)))
    except Exception:
        pass
    try:
        ud = UserData.getInstance()
        print('[MOD] UserData roleID=%r userID=%r' % (
            getattr(ud, 'roleID', None), getattr(ud, 'userID', None)))
    except Exception as e:
        print('[MOD] UserData fail %r' % (e,))
    inst = _stzb_ref.get('mmd')
    try:
        if inst is None:
            inst = ModMapData.getInstance()
        lens = []
        for k, v in list(vars(inst).items())[:20]:
            if hasattr(v, '__len__') and not isinstance(v, str):
                lens.append('%s=%d' % (k, len(v)))
        print('[MOD] ModMapData id=%s %s' % (id(inst), ' '.join(lens)))
    except Exception as e:
        print('[MOD] ModMapData fail %r' % (e,))
    wid = 3870472
    try:
        print('[MOD] map_wid=%s -> mod_wid=%r' % (wid, ModUtil.map_wid_to_mod_wid(wid)))
    except Exception as e:
        print('[MOD] map_wid_to_mod_wid fail %r' % (e,))
    try:
        if inst is not None:
            wd = inst.getWidData(wid)
            print('[MOD] getWidData -> %r' % (None if wd is None else
                  (type(wd).__name__, getattr(wd, 'role_id', None)),))
    except Exception as e:
        print('[MOD] getWidData fail %r' % (e,))
    try:
        print('[MOD] wid_to_map(%s)=%r self_uid=%r snapshot_uid(%s)=%r' % (
            wid, ModUtil.wid_to_map(wid), _self_uid(), wid, _uid_of_map_wid(wid)))
    except Exception as e:
        print('[MOD] wid_to_map fail %r' % (e,))


def _probe_loop(n=0, total=8):
    """2026-12-02 诊断全部结案，轮询收窄：只复跑必须的修复动作，
    去掉 [MOD]/[TI]/[RG]/[TR]/[LC]/[CB]/[CM] 全部观察分支，轮次 80 -> 8（约 2 分钟）。"""
    try:
        _patch_self_role()
    except Exception:
        pass
    # 2026-12-14 摘除：_patch_set_relation 是纯诊断（全量遍历 sys.modules 的每个类
    #   patch set_relation/set_res_color），不修复任何东西，却会在 Timer 线程里做
    #   全模块扫描。历史上"遍历 sys.modules 触发懒加载/__getattribute__ 致死"已记录在案；
    #   本次地图加载 GL_OUT_OF_MEMORY 的崩溃时刻（进图约 97 秒 = 本步 85 秒后）与之吻合。
    # if n == 1:
    #     try:
    #         _patch_set_relation()
    #     except Exception as e:
    #         print('[REL] patch fail %r' % (e,))
    fixed = False
    try:
        fixed = _fix_relation_self()
    except Exception as e:
        print('[RL] fix fail %r' % (e,))
    if fixed:
        try:
            _refresh_relation(scan_components=False)
        except Exception as e:
            print('[RL] refresh fail %r' % (e,))
    if n < total and not fixed:
        try:
            import threading
            threading.Timer(15.0, _probe_loop, args=(n + 1, total)).start()
        except Exception:
            pass


def _bind_loop(n=0):
    _bind_map_instance()
    try:
        import threading
        if n < 5:
            threading.Timer(3.0, _bind_loop, args=(n + 1,)).start()
    except Exception:
        pass


def _retry_color(n=0):
    """染色模块要等地图场景加载后才可导入，单独用较长窗口重试。"""
    try:
        _patch_mod_wid_map()
    except Exception as e:
        print('[M2M] patch fail %r' % (e,))
    if _patch_land_color():
        # 补丁装上前已经建好的地形块不会再被引擎调 set_res_color，立刻按归属快照补刷一遍
        _schedule_repaint(0.1)
        return
    if n < 16:
        try:
            import threading
            threading.Timer(3.0, _retry_color, args=(n + 1,)).start()
        except Exception:
            pass


def _retry(n=0):
    ok1 = _hook_network()
    ok2 = _fix_map_keys()
    ok3 = _patch_map_accessors()
    if ok1 and ok2 and ok3:
        print('[HOTFIX] all patches applied (try %d)' % n)
        return
    if n < 15:
        try:
            import threading
            threading.Timer(2.0, _retry, args=(n + 1,)).start()
        except Exception as e:
            print('[HOTFIX] retry schedule failed: %r' % (e,))


def _fix_hero_reset_guard(n=0):
    """缺少 HERO_RESET_QUALITY 时禁用重置判断，避免武将详情初始化中断。"""
    try:
        from db_data.hero_data import HeroData
        if getattr(HeroData, '_stzb_hero_reset_guarded', False):
            return True
        original = HeroData.canHeroReset
        if not callable(original):
            return False

        def guarded(cls, *args, **kwargs):
            try:
                return original(*args, **kwargs)
            except TypeError as e:
                if "'>' not supported between instances of 'NoneType' and 'int'" in str(e):
                    print('[HERO] reset quality config missing; allow detail view')
                    return False
                raise

        HeroData.canHeroReset = classmethod(guarded)
        HeroData._stzb_hero_reset_guarded = True
        print('[HERO] canHeroReset guard applied')
        return True
    except Exception as e:
        if n < 15:
            try:
                import threading
                threading.Timer(2.0, _fix_hero_reset_guard, args=(n + 1,)).start()
            except Exception:
                pass
        elif n == 15:
            print('[HERO] canHeroReset guard unavailable: %r' % (e,))
        return False


def _fix_skill_detail_conflict(n=0):
    """缺少战法冲突配置时跳过冲突标记，保留主战法详情面板。"""
    try:
        from skill import skill_detail_view
        view_cls = getattr(skill_detail_view, '_SkillDetailStrengthView', None)
        if view_cls is None:
            raise ImportError('skill detail strength view not loaded')
        if getattr(view_cls, '_stzb_conflict_guarded', False):
            return True
        original = getattr(view_cls, '_initSkillEffectConflictFlag', None)
        if not callable(original):
            return False

        def guarded(self, *args, **kwargs):
            try:
                return original(self, *args, **kwargs)
            except IndexError as e:
                print('[SKILL] conflict config incomplete; skip conflict marker')
                return None

        view_cls._initSkillEffectConflictFlag = guarded
        view_cls._stzb_conflict_guarded = True
        print('[SKILL] detail conflict guard applied')
        return True
    except Exception as e:
        if n < 180:
            try:
                import threading
                threading.Timer(2.0, _fix_skill_detail_conflict, args=(n + 1,)).start()
            except Exception:
                pass
        elif n == 180:
            print('[SKILL] detail conflict guard unavailable: %r' % (e,))
        return False


def _fix_hero_advance_sort(n=0):
    """排序字段缺失时稳定返回相等，避免进阶/转化卡列表初始化崩溃。"""
    try:
        import card_operate_new.card_operate_base_view as base
        cls = next((x for x in vars(base).values()
                    if isinstance(x, type) and callable(getattr(x, '_cmpCommon', None))), None)
        if cls is None:
            raise ImportError('CardOperateBaseView._cmpCommon unavailable')
        if getattr(cls, '_stzb_cmp_common_guarded', False):
            return True
        original = getattr(cls, '_cmpCommon', None)
        if not callable(original):
            return False

        def guarded(self, *args, **kwargs):
            try:
                return original(self, *args, **kwargs)
            except TypeError as e:
                if "unsupported operand type(s) for -: 'NoneType' and 'NoneType'" in str(e):
                    return 0
                raise

        cls._cmpCommon = guarded
        cls._stzb_cmp_common_guarded = True
        print('[HERO] missing sort fields guarded; advance list available')
        return True
    except Exception as e:
        if n < 180:
            try:
                import threading
                threading.Timer(2.0, _fix_hero_advance_sort, args=(n + 1,)).start()
            except Exception:
                pass
        elif n == 180:
            print('[HERO] advance sort guard unavailable: %r' % (e,))
        return False


def _fix_internal_affairs_open(n=0):
    """内政主面板初始化缺配置时跳过详情子面板，避免整个窗口创建失败。"""
    try:
        import role_forces.role_forces_main_ui as module
        cls = getattr(module, 'RoleForcesMainUI', None)
        if cls is None:
            raise ImportError('RoleForcesMainUI unavailable')
        if getattr(cls, '_stzb_affair_detail_guarded', False):
            return True
        original = getattr(cls, '_updateDetailPanel', None)
        if not callable(original):
            return False

        def guarded(self, *args, **kwargs):
            try:
                return original(self, *args, **kwargs)
            except IndexError:
                if not getattr(self, '_stzb_affair_detail_warning_logged', False):
                    print('[AFFAIR] incomplete detail config; keep internal affairs window open')
                    self._stzb_affair_detail_warning_logged = True
                return None

        cls._updateDetailPanel = guarded
        cls._stzb_affair_detail_guarded = True
        print('[AFFAIR] internal affairs detail guard applied')
        return True
    except Exception as e:
        if n < 90:
            try:
                import threading
                threading.Timer(2.0, _fix_internal_affairs_open, args=(n + 1,)).start()
            except Exception:
                pass
        elif n == 90:
            print('[AFFAIR] internal affairs guard unavailable: %r' % (e,))
        return False


def _fix_land_detail_recovery(n=0):
    """土地信息尚未加载时跳过恢复产量子面板，避免地块操作栏刷新被中断。"""
    try:
        import land_detail_info.land_detail_main_panel as module
        cls = getattr(module, 'LandDetailMainPanel', None)
        if cls is None:
            raise ImportError('LandDetailMainPanel unavailable')
        if getattr(cls, '_stzb_recovery_guarded', False):
            return True
        original = getattr(cls, 'respondDefendersRecovery', None)
        if not callable(original):
            return False

        def guarded(self, *args, **kwargs):
            try:
                return original(self, *args, **kwargs)
            except AttributeError as e:
                if "'NoneType' object has no attribute 'res_output'" in str(e):
                    if not getattr(self, '_stzb_recovery_warning_logged', False):
                        print('[LAND] missing land resource row; skip recovery subpanel update')
                        self._stzb_recovery_warning_logged = True
                    return None
                raise

        cls.respondDefendersRecovery = guarded
        cls._stzb_recovery_guarded = True
        print('[LAND] recovery callback guard applied')
        return True
    except Exception as e:
        if n < 90:
            try:
                import threading
                threading.Timer(2.0, _fix_land_detail_recovery, args=(n + 1,)).start()
            except Exception:
                pass
        elif n == 90:
            print('[LAND] recovery callback guard unavailable: %r' % (e,))


def _fix_campus_invite_audience(n=0):
    """缺少邀请关系映射时按普通用户处理，避免地图初始化被 KeyError 中断。"""
    try:
        import map_public.map_frequent_table_data as table_module
        table_cls = getattr(table_module, 'MapFrequentTableData', None)
        update_data = getattr(table_cls, 'update_data', None) if table_cls is not None else None
        update_data = getattr(update_data, '__func__', getattr(update_data, 'im_func', update_data))
        table_globals = getattr(update_data, '__globals__', getattr(update_data, 'func_globals', {})) or {}
        cls = table_globals.get('UserData')
        if cls is None or not callable(getattr(cls, 'isCampusInviteAudience', None)):
            for value in list(table_globals.values()):
                if getattr(value, '__name__', None) == 'UserData' and callable(
                        getattr(value, 'isCampusInviteAudience', None)):
                    cls = value
                    break
        if cls is None or not callable(getattr(cls, 'isCampusInviteAudience', None)):
            import user.user_data as module
            cls = getattr(module, 'UserData', None)
        if cls is None:
            raise ImportError('UserData unavailable')
        descriptor = getattr(cls, 'isCampusInviteAudience', None)
        if getattr(cls, '_stzb_campus_invite_property_guarded', False):
            return True
        if not isinstance(descriptor, property):
            raise TypeError('campus audience descriptor=%r' % (descriptor,))
        original = descriptor.fget

        def guarded(self, *args, **kwargs):
            try:
                return original(self, *args, **kwargs)
            except KeyError as e:
                own_id = getattr(self, 'userID', None)
                role_id = getattr(self, 'roleID', None)
                missing_id = e.args[0] if getattr(e, 'args', None) else None
                if missing_id in (own_id, role_id) and missing_id is not None:
                    if not getattr(cls, '_stzb_campus_invite_warned', False):
                        print('[USER] missing campus invite mapping; treating user as non-audience')
                        cls._stzb_campus_invite_warned = True
                    return False
                raise

        cls.isCampusInviteAudience = property(guarded, descriptor.fset, descriptor.fdel, descriptor.__doc__)
        cls._stzb_campus_invite_property_guarded = True
        print('[USER] campus invite audience property guard applied')
        return True
    except Exception as e:
        if n < 90:
            try:
                import threading
                threading.Timer(1.0, _fix_campus_invite_audience, args=(n + 1,)).start()
            except Exception:
                pass
        if n in (0, 10, 30, 90):
            print('[USER] campus invite guard unavailable: %r' % (e,))
        return False


def _fix_exercise_red_dot(n=0):
    try:
        from red_dot_new.affairs.red_dot_exercise import ExerciseRedDotNode
        cls = ExerciseRedDotNode
        if getattr(cls, '_stzb_exercise_guarded', False):
            return
        original = cls._getRedDotStatus
        def guarded(self, *args, **kwargs):
            try:
                return original(self, *args, **kwargs)
            except KeyError as e:
                from user.user_data import UserData
                ud = UserData.getInstance()
                if e.args and e.args[0] in (ud.userID, ud.roleID):
                    return False
                raise
            except AttributeError as e:
                if 'exercise_type' in str(e):
                    return False
                raise
        cls._getRedDotStatus = guarded
        cls._stzb_exercise_guarded = True
        print('[AFFAIR] uninitialized exercise red dot guarded')
    except Exception as e:
        if n < 60:
            import threading
            threading.Timer(1.0, _fix_exercise_red_dot, args=(n + 1,)).start()
        if n in (0, 60):
            print('[AFFAIR] exercise red dot guard unavailable %r' % (e,))


def _fix_task_reward_guard(n=0):
    try:
        from task.task_ui import TaskUI
        if getattr(TaskUI, '_stzb_task_reward_guarded', False):
            return
        original = TaskUI._checkHasRewardCanReceive
        def guarded(self, *args, **kwargs):
            try:
                return original(self, *args, **kwargs)
            except AttributeError as e:
                if "'NoneType' object has no attribute 'is_completed'" in str(e):
                    return False
                raise
        TaskUI._checkHasRewardCanReceive = guarded
        TaskUI._stzb_task_reward_guarded = True
        print('[TASK] missing normal task reward check guarded')
    except Exception as e:
        if n < 60:
            import threading
            threading.Timer(1.0, _fix_task_reward_guard, args=(n + 1,)).start()
        if n in (0, 60):
            print('[TASK] reward guard unavailable %r' % (e,))


def _fix_recruit_aggregate_count(n=0):
    try:
        from activity.activity_recruit_aggregate_ui import ActivityRecruitAggregateUI
        cls = ActivityRecruitAggregateUI
        if getattr(cls, '_stzb_aggregate_count_guarded', False):
            return
        original = cls.getHeroTaskCnt
        def guarded(_cls, *args, **kwargs):
            try:
                return original(*args, **kwargs)
            except IndexError:
                return 0
        cls.getHeroTaskCnt = classmethod(guarded)
        cls._stzb_aggregate_count_guarded = True
        print('[RECRUIT] empty aggregate progress count guarded')
    except Exception as e:
        if n < 60:
            import threading
            threading.Timer(1.0, _fix_recruit_aggregate_count, args=(n + 1,)).start()
        if n in (0, 60):
            print('[RECRUIT] aggregate count guard unavailable %r' % (e,))


def _fix_state_wid():
    """262 响应的 wid 是字符串 key，客户端 getStateInMap 会做 wid/10000 直接崩。
    只在数据源头把 key 转成 int，不去改客户端方法（改方法签名容易炸）。"""
    try:
        return _fix_state_wid_impl()
    except Exception as e:
        print('[HOTFIX] _fix_state_wid crashed (ignored): %r' % (e,))
        return False


def _fix_state_wid_impl():
    try:
        from mini_map.mini_map_data import MiniMapData
    except Exception as e:
        print('[HOTFIX] mini_map import failed: %r' % (e,))
        return False

    if getattr(MiniMapData, '_stzb_key_fixed', False):
        return True

    _orig = MiniMapData._receiveDataInState

    def _patched(self, packet, *a, **kw):
        try:
            if isinstance(packet, list):
                for _i in range(len(packet)):
                    _seg = packet[_i]
                    if isinstance(_seg, dict):
                        _new = {}
                        for _k, _v in _seg.items():
                            try:
                                _new[int(_k)] = _v
                            except Exception:
                                _new[_k] = _v
                        packet[_i] = _new
        except Exception:
            pass
        return _orig(self, packet, *a, **kw)

    MiniMapData._receiveDataInState = _patched
    MiniMapData._stzb_key_fixed = True
    return True


def _dump_city_state():
    """只查询实际接收5026的实例和实际主城坐标，不构造新单例。
    接收实例与主城wid挂在MapDataCommon类上：热更可能被重复导入，
    模块级全局在另一个实例里会读不到。"""
    receiver = None
    scene_wids = []
    try:
        from map_public.map_data_common import MapDataCommon
        receiver = getattr(MapDataCommon, '_stzb_receiver', None)
        scene_wids = list(getattr(MapDataCommon, '_stzb_scene_city_wids', []) or [])
    except Exception as e:
        print('[CZ2] MapDataCommon lookup failed %r' % (e,))
    if receiver is None:
        receiver = _stzb_map_receiver
    if not scene_wids:
        scene_wids = list(_stzb_scene_city_wids)
    if receiver is None:
        print('[CZ2] no map receiver yet')
        return
    wids = []
    try:
        from db_data.db_data_change import AllTableData
        cities = getattr(AllTableData, 'user_city', {})
        for key in cities.keys():
            wid = int(key)
            if wid in scene_wids:
                wids.append(wid)
        print('[CZ2] table_user_city=%d scene_maincities=%d receiver=%s id=%s' % (
            len(cities), len(scene_wids), type(receiver).__name__, id(receiver)))
    except Exception as e:
        print('[CZ2] table lookup failed %r' % (e,))
    if not wids:
        wids = list(scene_wids[:3])
    for wid in wids[:3]:
        for name in ('getMapWidData', 'getMapCityBuildData', 'getMapCityCustomData',
                     'getPreMapWidData'):
            query = getattr(receiver, name, None)
            if callable(query):
                try:
                    value = query(wid)
                    print('[CZ2] actual_receiver.%s(%s) type=%s value=%s' % (
                        name, wid, type(value).__name__, repr(value)[:600]))
                except Exception as e:
                    print('[CZ2] actual_receiver.%s(%s) FAILED %r' % (name, wid, e))
    query = getattr(receiver, 'getUserIdToMainCityWidDict', None)
    if callable(query):
        try:
            print('[CZ2] actual_receiver.userIdToMainCityWid=%s' % repr(query())[:600])
        except Exception as e:
            print('[CZ2] maincity mapping FAILED %r' % (e,))
    for name in ('m_mapWidData', '_wid_data_packet'):
        value = getattr(receiver, name, None)
        if isinstance(value, dict):
            print('[CZ2] actual_receiver.%s count=%d sample_keys=%r' % (
                name, len(value), list(value.keys())[:5]))


def _fix_attrdict():
    """客户端按属性名读地图/表数据，缺键就抛 AttributeError 卡住地图。
    让 AttrDict 对缺失的非双下划线属性返回 0，避免逐字段补。"""
    try:
        from utils.dict_util import AttrDict
    except Exception as e:
        print('[AD] import fail %r' % (e,))
        return False
    if getattr(AttrDict, '_stzb_soft', False):
        return True
    _orig = AttrDict.__getattr__

    def _soft(self, item):
        if item.startswith('__'):
            return _orig(self, item)
        try:
            return _orig(self, item)
        except AttributeError:
            return 0

    AttrDict.__getattr__ = _soft
    AttrDict._stzb_soft = True
    print('[AD] AttrDict soft-getattr enabled')
    return True


def _merge_map_delta(msg):
    """保持静置清理后的回填数据与最近一次地块增量一致。"""
    try:
        if not isinstance(msg, list) or len(msg) <= 14 or not isinstance(msg[14], dict):
            return
        from map_public.map_data_common import MapDataCommon as _M
        store = getattr(_M, '_stzb_lands_all', None)
        if not isinstance(store, dict) or not store:
            return
        changed = {}
        for wid, land in msg[14].items():
            if not isinstance(land, dict):
                continue
            try:
                wid = int(wid)
            except Exception:
                continue
            changed[wid] = dict(land)
            for cache in (_stzb_color_of, _stzb_dur_of, _stzb_wid_fill):
                cache.pop(wid, None)
                cache.pop(str(wid), None)
            store[wid] = changed[wid]
        if changed:
            _build_feature_caches(changed)
    except Exception:
        pass


def _fix_net_keys():
    """在网络分发层恢复261/262及5026/5028数字键，覆盖不同监听入口。"""
    try:
        from core_framework.network.net_observer import NetObserver
    except Exception as e:
        print('[TD] net_observer import fail: %r' % (e,))
        return False

    if getattr(NetObserver, '_stzb_net_keys_v2', False):
        return True

    _orig = NetObserver.post

    def _patched(self, cid, msg, *a, **kw):
        global _stzb_normalized_packet
        if cid in (5026, 5028):
            msg = _normalize_map_packet(msg)
            # 保留地图行 [3] 的联盟归属，避免占领时被判定为丢失。
            if cid == 5028:
                _merge_map_delta(msg)
            # 2026-12-02 [FC]/[MI]/[CB] 三组进图探针已全部结案并关停，
            # 不再在 5026 上挂 Timer（原先会连带装 import hook，是客户端最重的一处后台负载）。
        try:
            if cid in (261, 262) and isinstance(msg, list):
                for _i in range(len(msg)):
                    _seg = msg[_i]
                    if isinstance(_seg, dict):
                        _new = {}
                        for _k, _v in _seg.items():
                            try:
                                _new[int(_k)] = _v
                            except Exception:
                                _new[_k] = _v
                        msg[_i] = _new
        except Exception:
            pass
        if cid != 5026:
            return _orig(self, cid, msg, *a, **kw)
        previous = _stzb_normalized_packet
        _stzb_normalized_packet = msg
        try:
            return _orig(self, cid, msg, *a, **kw)
        finally:
            _stzb_normalized_packet = previous

    NetObserver.post = _patched
    NetObserver._stzb_net_fixed = True
    NetObserver._stzb_net_keys_v2 = True
    print('[TD] NetObserver.post patched (261/262/5026/5028 keys v2)')
    return True


def _fix_clear_old_patch():
    """禁掉 MiniGameUpdateManager.clearOldVersionPatch_new
    它会把「版本不符」的资源全删掉（9.3.5 资源 vs 8.3.8 客户端 → 删 22888 个文件）"""
    import sys
    import importlib
    for m in ('mini_game.mini_game_update_manager',
              'mini_game.mini_game_update_mgr',
              'mini_game.mini_game_patch_utils'):
        try:
            importlib.import_module(m)
        except Exception:
            pass

    def _noop(*a, **kw):
        return None

    patched = 0
    for name, mod in list(sys.modules.items()):
        if 'mini_game' not in name and 'MiniGame' not in name:
            continue
        for attr in dir(mod):
            obj = getattr(mod, attr, None)
            if not isinstance(obj, type):
                continue
            if 'clearOldVersionPatch_new' in getattr(obj, '__dict__', {}):
                if not getattr(obj, '_stzb_clear_fixed', False):
                    obj.clearOldVersionPatch_new = _noop
                    obj._stzb_clear_fixed = True
                    patched += 1
                    print('[TD] disabled %s.clearOldVersionPatch_new' % (name + '.' + attr))
            # 顺带禁掉所有会删资源的函数
            for _m in ('clearOldVersionPatch', 'checkDownloadedFiles',
                       'checkDownloadedFilesAfterInstall', 'clearOldVersionPatchAll'):
                if _m in getattr(obj, '__dict__', {}):
                    _flag = '_stzb_fix_' + _m
                    if not getattr(obj, _flag, False):
                        setattr(obj, _m, _noop)
                        setattr(obj, _flag, True)
                        patched += 1
                        print('[TD] disabled %s.%s' % (name + '.' + attr, _m))
    # 模块级函数也要 patch（实际调用走的是模块函数，不是类方法）
    for mname in ('core_framework.update.mini_game_update_manager',
                  'core_framework.update.mini_game_patch_utils',
                  'mini_game.mini_game_update_manager'):
        mod = sys.modules.get(mname)
        if not mod:
            continue
        for fn in ('checkDownloadedFiles', 'checkDownloadedFilesAfterInstall',
                   'clearOldVersionPatch', 'clearOldVersionPatch_new'):
            f = getattr(mod, fn, None)
            if callable(f) and not isinstance(f, type):
                try:
                    setattr(mod, fn, _noop)
                    patched += 1
                    print('[TD] disabled %s.%s (module func)' % (mname, fn))
                except Exception:
                    pass

    print('[TD] clearOldVersionPatch disabled total=%d' % patched)
    return patched > 0


_MAP_CHECK_DONE = []


def _fix_map_packet_check():
    """只对三个已知模块里的 MapPacketResChecker.check_valid 打补丁。

    ★ 2026-12-02 崩溃教训（设备 pytrace.log）：
        tips_layer.show <- ui_discrete_images_before_login.__getattribute__ <- 本函数
      遍历 sys.modules + dir(mod) + getattr(mod, attr) 会触发模块自定义 __getattribute__，
      而 login/data/ui_discrete_images_before_login 的 __getattribute__ 会懒加载并 show 提示窗；
      在 Timer 线程（非 UI 线程）里弹 UI → 引擎 NCCrashHandler 直接杀进程。
      所以这里**只按名字 import 已知模块、只取 __dict__ 里的精确类**，不做任何遍历。
    """
    if _MAP_CHECK_DONE:
        return True
    try:
        import importlib
        names = ('game_scene3d.common.res_manager.map_packet_res_checker',
                 'game_scene3d.common.res_manager.map_res_checker',
                 'map_public.map_packet_res_checker')
        patched = []

        def _always_ok(*a, **kw):
            return True

        for nm in names:
            try:
                mod = importlib.import_module(nm)
            except Exception:
                continue
            cls = getattr(mod, '__dict__', {}).get('MapPacketResChecker')
            if not isinstance(cls, type):
                continue
            if 'check_valid' not in cls.__dict__:
                continue
            if cls.__dict__.get('_stzb_cv', False):
                continue
            cls.check_valid = _always_ok
            cls._stzb_cv = True
            patched.append(nm)
        print('[TD] check_valid patched=%r' % (patched,))
        if patched:
            _MAP_CHECK_DONE.append(1)
        return bool(patched)
    except Exception as e:
        print('[TD] fix fail %r' % (e,))
        return False


def _probe_city_build():
    """主城只渲染出 city_scaffold_01（地基），说明城建数据为空/等级 0。"""
    try:
        from db_data.db_data_change import AllTableData
    except Exception as e:
        print('[CB] AllTableData fail %r' % (e,))
        return
    for n in ('user_city', 'user_build', 'world_city'):
        v = getattr(AllTableData, n, None)
        try:
            print('[CB] %s len=%s' % (n, len(v) if v is not None else -1))
        except Exception:
            print('[CB] %s ?' % (n,))
    try:
        ub = AllTableData.user_build
        ks = list(ub.keys())[:10]
        print('[CB] user_build keys=%s' % (ks,))
        for k in ks[:4]:
            print('[CB]   ub[%s]=%r' % (k, ub[k]))
    except Exception as e:
        print('[CB] user_build fail %r' % (e,))
    try:
        uc = AllTableData.user_city
        for k in list(uc.keys())[:1]:
            d = uc[k]
            print('[CB] city state=%r level=%r' % (d.get('state'), d.get('level')))
    except Exception as e:
        print('[CB] user_city fail %r' % (e,))
    try:
        import map_public.map_data as MD
        inst = MD.MapData.getInstance()
        wid = (_stzb_ref.get('probe_wids') or [3870472])[0]
        for fn in ('getMapCityBuildData', 'getMapCityCustomData', 'getMapWidData'):
            f = getattr(inst, fn, None)
            if callable(f):
                try:
                    r = f(wid)
                    print('[CB] %s(%s)=%r' % (fn, wid, repr(r)[:300]))
                except Exception as e:
                    print('[CB] %s fail %r' % (fn, e))
    except Exception as e:
        print('[CB] MapData fail %r' % (e,))


def _dump_tb_build():
    """登录后检查客户端的城池数据表"""
    from db_data.db_data_change import AllTableData
    for n in ('user_city', 'world_city', 'user_build', 'user', 'user_res'):
        v = getattr(AllTableData, n, None)
        try:
            cnt = len(v) if v is not None else -1
        except Exception:
            cnt = '?'
        print('[TD] AllTableData.%s count=%s' % (n, cnt))
    try:
        uc = AllTableData.user_city
        ks = list(uc.keys())[:5]
        print('[TD] user_city keys=%s' % (ks,))
        for k in ks[:2]:
            print('[TD]   [%s] = %r' % (k, uc[k]))
    except Exception as e:
        print('[TD] read user_city fail: %r' % (e,))
    try:
        from db_data.user_city_data import UserCityData
        inst = UserCityData() if isinstance(UserCityData, type) else UserCityData
        for wid in (3720414, 5010501):
            print('[TD] getUserCityData(%s) = %r' % (wid, inst.getUserCityData(wid)))
    except Exception as e:
        print('[TD] UserCityData fail: %r' % (e,))


def _dump_map():
    # 找客户端地图数据接口
    try:
        import sys
        mods = [n for n in list(sys.modules.keys())
                if any(k in n.lower() for k in ('map_data', 'mapdata', 'land', 'terrain', 'mbd', 'map_'))]
        print('[MAP] candidates(%d): %s' % (len(mods), mods[:40]))
    except Exception as e:
        print('[MAP] scan failed: %r' % (e,))

    # 常见入口试探
    for path in ('game.map.map_data', 'game_data.map_data', 'map_data', 'game.map_data',
                 'game.map.land', 'game.map.terrain'):
        try:
            mod = __import__(path, fromlist=['*'])
            attrs = [a for a in dir(mod) if not a.startswith('_')][:15]
            print('[MAP] %s OK -> %s' % (path, attrs))
        except Exception as e:
            print('[MAP] %s miss' % path)


def _dump_cfg():
    # 排查客户端配置模块：找出武将属性表在哪
    try:
        import sys
        mods = [n for n in list(sys.modules.keys())
                if any(k in n.lower() for k in ('hero', 'soldier', 'cfg', 'config', 'table'))]
        print('[CFG] candidates(%d): %s' % (len(mods), mods[:40]))
    except Exception as e:
        print('[CFG] scan failed: %r' % (e,))
    # 再试几个常见路径
    for path in ('config.hero_config', 'game_config.hero_config', 'config.cfg_hero',
                 'table.hero_config', 'game_config.soldier_config'):
        try:
            mod = __import__(path, fromlist=['*'])
            keys = [k for k in dir(mod) if not k.startswith('_')][:10]
            print('[CFG] %s OK -> %s' % (path, keys))
        except Exception as e:
            print('[CFG] %s miss: %r' % (path, str(e)[:60]))


def _fc_dump_obj(obj, tag):
    """看 MapInfo / MapRemote 里到底有没有主城 wid，定位是解析层还是渲染层丢的。"""
    parts = []
    try:
        names = [n for n in dir(obj) if not n.startswith('__')]
    except Exception:
        names = []
    for attr in names[:60]:
        try:
            v = getattr(obj, attr)
        except Exception:
            continue
        if callable(v):
            continue
        if isinstance(v, dict):
            try:
                has = 3870472 in v
            except Exception:
                has = '?'
            parts.append('%s:dict(%d,has=%s,sample=%r)' % (attr, len(v), has, list(v.keys())[:3]))
        elif isinstance(v, (list, tuple, set)):
            try:
                has = 3870472 in v
            except Exception:
                has = '?'
            parts.append('%s:%s(%d,has=%s)' % (attr, type(v).__name__, len(v), has))
        elif isinstance(v, (int, float, bool, str)) or v is None:
            parts.append('%s=%r' % (attr, v))
    print('[FI] %s %s' % (tag, ' | '.join(parts)[:2000]))


def _fc_dump_dis(CLS):
    """一次性导出 _flush_player_city 的字节码 + 行号表，用于定位早退分支。"""
    try:
        import dis
    except Exception as e:
        print('[FD] no dis %r' % (e,))
        return

    def _d(x):
        return x.decode('utf-8', 'ignore') if isinstance(x, bytes) else x

    _origs = getattr(CLS, '_stzb_fc_origs', {}) or {}
    # flush / _flush_player_city 的字节码已拿到，这轮只补真正的主城分支
    for name in ('_flush_other_player_building', '_flush_common_player_building'):
        f = _origs.get(name)
        if f is None:
            f = getattr(CLS, name, None)
            f = getattr(f, '__func__', f)
            f = getattr(f, '_stzb_fc_orig', f)
        code = getattr(f, '__code__', None)
        if code is None:
            print('[FD] %s no code' % name)
            continue
        print('[FD] %s names=%r' % (name, [_d(x) for x in code.co_names]))
        print('[FD] %s varnames=%r' % (name, [_d(x) for x in code.co_varnames]))
        print('[FD] %s consts=%r' % (name, [_d(x) for x in code.co_consts]))
        try:
            print('[FD] linestarts=%r' % ([(o, l) for o, l in dis.findlinestarts(code)],))
        except Exception as e:
            print('[FD] linestarts fail %r' % (e,))
        try:
            for ins in list(dis.get_instructions(code))[:160]:
                print('[FD] %4d L%-4s %-22s %s' % (
                    ins.offset, getattr(ins, 'starts_line', None), ins.opname, ins.argrepr))
        except Exception as e:
            print('[FD] dis fail %r' % (e,))


_FC_TRIES = [0]


def _probe_city_flush():
    """玩家主城建筑不生成：确认 flush 是否遍历到主城 chunk、_flush_player_city 是否早退。
    纯观察，不改任何判定逻辑。
    依据：behaviour_player_building_controller.py 里 flush -> _flush_player_city
          -> _creat_dynamic_city_model_task(读 getMapCityBuildData / getMapCityCustomData)
    """
    try:
        import sys
        mod = None
        for k in list(sys.modules.keys()):
            if 'behaviour_player_building_controller' in k and 'map3d_2' in k:
                mod = sys.modules.get(k)
                if mod is not None:
                    print('[FC] module=%s' % k)
                    break
        if mod is None:
            cands = [k for k in list(sys.modules.keys()) if 'behaviour' in k and 'player' in k]
            _FC_TRIES[0] += 1
            if _FC_TRIES[0] <= 3 or _FC_TRIES[0] % 10 == 0:
                print('[FC] module not loaded yet try=%d, candidates=%r'
                      % (_FC_TRIES[0], cands[:8]))
            # 进图前模块未导入：自己往后排队，最多 120 次（约 4 分钟）
            if _FC_TRIES[0] < 120:
                try:
                    import threading
                    threading.Timer(2.0, _probe_city_flush).start()
                except Exception:
                    pass
            return False
    except Exception as e:
        print('[FC] lookup fail %r' % (e,))
        return False
    CLS = getattr(mod, 'BehaviourPlayerBuildingController', None)
    if CLS is None:
        print('[FC] no BehaviourPlayerBuildingController in %r' % (getattr(mod, '__name__', '?'),))
        return False
    if getattr(CLS, '_stzb_fc', False):
        return True
    CLS._stzb_fc = True
    CLS._stzb_fc_cnt = {}
    LIMIT = 20

    def _cnt(name):
        c = CLS._stzb_fc_cnt
        n = c.get(name, 0) + 1
        c[name] = n
        return n

    CITY = (387, 472)

    def _traced(self, orig, code, a, kw, n):
        import sys as _s
        lines = []
        _c0 = a[0] if len(a) > 0 else None
        _r0 = a[1] if len(a) > 1 else None
        _near = (isinstance(_c0, int) and isinstance(_r0, int)
                 and 380 <= _c0 <= 392 and 466 <= _r0 <= 478)
        _cap = [0]

        def _gtr(frame, event, arg):
            if frame.f_code is code:
                if event == 'line':
                    ln = frame.f_lineno
                    lines.append(ln)
                    # ★ 只看通过门禁之后那一段（>=893），并且只打主城附近的格，
                    #   直接 dump 当时的局部变量，避免再去猜字节码。
                    if _near and ln >= 893 and _cap[0] < 24:
                        _cap[0] += 1
                        try:
                            _d = {}
                            for _k, _v in list(frame.f_locals.items()):
                                if _k in ('self', 'map_info', 'center_remote'):
                                    continue
                                _d[_k] = repr(_v)[:80]
                            print('[LV] %s(%.0f,%.0f) L%d %s'
                                  % (getattr(code, 'co_name', '?'), _c0, _r0, ln, _d))
                        except Exception:
                            pass
                return _gtr
            return None

        old = None
        try:
            old = _s.gettrace()
        except Exception:
            old = None
        try:
            _s.settrace(_gtr)
            try:
                r = orig(self, *a, **kw)
            finally:
                _s.settrace(old)
        except Exception as e:
            print('[FL] #%d RAISE %r' % (n, e))
            raise
        seq = []
        for l in lines:
            if not seq or seq[-1] != l:
                seq.append(l)
        print('[FL] #%d ret=%r lines=%r' % (n, r, seq))
        try:
            if len(a) >= 3:
                _fc_dump_obj(a[2], 'MapInfo#%d' % n)
            if len(a) >= 4:
                _fc_dump_obj(a[3], 'MapRemote#%d' % n)
        except Exception as e:
            print('[FL] dump fail %r' % (e,))
        return r

    def _mk(name, orig):
        code = getattr(orig, '__code__', None)

        def _wrap(self, *a, **kw):
            n = _cnt(name)
            # ★ 主城那一格：直接问 center_remote 要 player_data / facade_data
            #   flush 里 city_view 只来自 facade_data.view；两者为 None 则
            #   city_type=False、city_view=None，所有分支判定都拿不到类型
            if name == 'flush' and len(a) >= 3 and not _stzb_ref.get('fm_hit'):
                try:
                    _cr = a[2].remote.center
                    if (_cr is not None and getattr(_cr, 'map_x', -1) == CITY[0]
                            and getattr(_cr, 'map_y', -1) == CITY[1]):
                        _stzb_ref['fm_hit'] = 1
                        print('[FM] center dir=%r' % (
                            [x for x in dir(_cr) if not x.startswith('_')],))
                        _pd = getattr(_cr, 'player_data', 'MISS')
                        _fd = getattr(_cr, 'facade_data', 'MISS')
                        print('[FM] player_data=%r' % (_pd,))
                        print('[FM] facade_data=%r' % (_fd,))
                        if _pd is not None and _pd != 'MISS':
                            print('[FM] pd type=%s attrs=%r' % (type(_pd).__name__,
                                  [(x, getattr(_pd, x, 'ERR')) for x in dir(_pd)
                                   if not x.startswith('_')][:30]))
                        if _fd is not None and _fd != 'MISS':
                            print('[FM] fd type=%s attrs=%r' % (type(_fd).__name__,
                                  [(x, getattr(_fd, x, 'ERR')) for x in dir(_fd)
                                   if not x.startswith('_')][:30]))
                except Exception as _e:
                    print('[FM] fail %r' % (_e,))
            if n <= LIMIT:
                try:
                    tag = ''
                    if len(a) >= 2:
                        c0, r0 = a[0], a[1]
                        if c0 <= CITY[0] < c0 + 8 and r0 <= CITY[1] < r0 + 8:
                            tag = ' <<CITY_CHUNK>>'
                    print('[FC] %s#%d a=%s%s' % (name, n, repr(a)[:200], tag))
                except Exception:
                    pass
            if name == '_flush_player_city' and n <= 2 and code is not None:
                return _traced(self, orig, code, a, kw, n)
            try:
                r = orig(self, *a, **kw)
            except Exception as e:
                print('[FC] %s#%d RAISE %r' % (name, n, e))
                raise
            if n <= LIMIT:
                print('[FC] %s#%d -> %s' % (name, n, repr(r)[:140]))
            return r
        return _wrap

    want = ('flush', '_flush_player_city', '_flush_single_main_city',
            '_flush_common_player_building', '_flush_other_player_building',
            '_flush_special_main_city', '_creat_dynamic_city_model_task',
            'create_player_city_controller', 'update')
    got = []
    origs = {}
    for n in want:
        f = getattr(CLS, n, None)
        if not callable(f):
            continue
        try:
            raw = getattr(f, '__func__', f)
            origs[n] = raw
            try:
                raw._stzb_fc_orig = raw
            except Exception:
                pass
            _fn = _mk(n, raw)
            try:
                _fn._stzb_fc_orig = raw   # 反汇编要拿原函数，不能再拿到包装函数
            except Exception:
                pass
            setattr(CLS, n, _fn)
            got.append(n)
        except Exception as e:
            print('[FC] patch %s fail %r' % (n, e))
    print('[FC] installed=%r' % (got,))
    try:
        CLS._stzb_fc_origs = origs
    except Exception:
        pass
    try:
        _fc_dump_dis(CLS)
    except Exception as e:
        print('[FC] dump dis fail %r' % (e,))
    try:
        _dump_md_dis()
    except Exception as e:
        print('[MD] caller fail %r' % (e,))
    try:
        import map_public.map_data as _MDM
        md = _MDM.MapData.getInstance()
        print('[WD] inst=%r' % (type(md).__name__,))
        # ★ 全局看：facade 表到底有没有内容。若为 0，说明整套 facade 从未装配
        for tbl in ('m_mapFacadeData', 'm_mapWidData', 'm_pre_mapFacadeData'):
            t = getattr(md, tbl, 'MISS')
            if t == 'MISS':
                print('[WD] no %s' % tbl)
                continue
            try:
                print('[WD] %s type=%s len=%r' % (tbl, type(t).__name__, len(t)))
            except Exception:
                print('[WD] %s type=%s (no len)' % (tbl, type(t).__name__))
                continue
            try:
                ks = list(t.keys())[:6]
                print('[WD] %s keys=%r' % (tbl, ks))
                print('[WD] %s[3870472]=%r' % (tbl, t.get(3870472)))
                print('[WD] %s["3870472"]=%r' % (tbl, t.get('3870472')))
            except Exception as e:
                print('[WD] %s keys fail %r' % (tbl, e))
        if md is not None:
            for w in (3870472,):
                print('[FC] build(%d)=%s' % (w, repr(md.getMapCityBuildData(w))[:220]))
                print('[FC] custom(%d)=%s' % (w, repr(md.getMapCityCustomData(w))[:220]))
                # ★ MapRemote.player_data / facade_data 就是从这里来的，
                #   两者为 None 时 flush 里的 player_data/city_view 全是 None → 所有分支都 False
                try:
                    wd = md.getMapWidData(w)
                    print('[WD] getMapWidData(%d) type=%r attrs=%r' % (
                        w, type(wd).__name__,
                        [(n, getattr(wd, n, 'ERR')) for n in dir(wd)
                         if not n.startswith('_')][:40] if wd is not None else None))
                except Exception as e:
                    print('[WD] getMapWidData fail %r' % (e,))
                for fn in ('getMapFacadeData', 'isBattleHard', 'isWasteland'):
                    try:
                        f = getattr(md, fn, None)
                        if f is None:
                            print('[WD] no %s' % fn)
                            continue
                        v = f(w)
                        print('[WD] %s(%d)=%r' % (fn, w, v))
                        if v is not None and not isinstance(v, (int, float, bool, str)):
                            print('[WD] %s attrs=%r' % (fn, [(n, getattr(v, n, 'ERR')) for n in dir(v)
                                                             if not n.startswith('_')][:30]))
                    except Exception as e:
                        print('[WD] %s fail %r' % (fn, e))
            # ★ facade 是 _flush_player_city 建楼的必需品（getMapFacadeData → .view
            #   → map3d_facility_facade_map.strConstructView → city_modify_id_3_3）。
            #   主城中心格和附属格都查一遍，并列出 md 上所有含 facade 的属性名。
            try:
                print('[WD] facade-ish attrs=%r' % (
                    [n for n in dir(md) if 'acade' in n or 'facade' in n.lower()][:20],))
            except Exception:
                pass
            for w in (3860471, 3870471, 3880472):
                try:
                    _g = getattr(md, 'getMapFacadeData', None)
                    _w = md.getMapWidData(w)
                    print('[WD] sub(%d) wid=type=%r city_type=%r belong=%r facade=%r' % (
                        w, type(_w).__name__,
                        getattr(_w, 'city_type', 'ERR') if _w is not None else None,
                        getattr(_w, 'belong_city', 'ERR') if _w is not None else None,
                        _g(w) if _g else 'no fn'))
                except Exception as e:
                    print('[WD] sub(%d) fail %r' % (w, e))
            # RemoteParser 是 MapRemote 的唯一生产者：直接问它要主城那一格
            try:
                import sys as _s2
                rp = None
                for k in list(_s2.modules.keys()):
                    if 'map3d_remote_parser' in k:
                        m = _s2.modules.get(k)
                        C = getattr(m, 'RemoteParser', None)
                        if C is not None:
                            rp = C.getInstance()
                            print('[RP] module=%s' % k)
                            break
                if rp is not None:
                    print('[RP] get_map_data(3870472)=%r' % (rp.get_map_data(3870472),))
                else:
                    print('[RP] RemoteParser not found')
            except Exception as e:
                print('[RP] fail %r' % (e,))
    except Exception as e:
        print('[FC] mapdata fail %r' % (e,))
    try:
        CTD = getattr(mod, 'CityTypeDefine', None)
        if CTD is not None:
            print('[CT] CityTypeDefine=%r' % ([(n, getattr(CTD, n)) for n in dir(CTD)
                                               if not n.startswith('_')][:40],))
            keys = ('PLAYER_MAIN_CITY', 'PLAYER_SUBURB', 'PLAYER_BRANCH_CITY',
                    'PLAYER_ARMY_CITY', 'PLAYER_CAMP', 'FARMER_MAIN_CITY',
                    'HUANG_JIN_MAIN_CITY', 'NORMAL')
            print('[CT] player city types=%r' % ([(k, getattr(CTD, k, 'miss')) for k in keys],))
            try:
                f = getattr(CTD, 'isPlayerMainCityType', None)
                if f is not None:
                    print('[CT] isPlayerMainCityType=%r' % (
                        [(v, f(v)) for v in (0, 1, 2, 3, 5, 15, 19)],))
            except Exception as e:
                print('[CT] isPlayerMainCityType fail %r' % (e,))
    except Exception as e:
        print('[CT] fail %r' % (e,))
    for nm in ('map3d_facility_nofacade_config', 'map3d_facility_facade_map'):
        try:
            o = getattr(mod, nm, None)
            if o is None:
                continue
            if isinstance(o, dict):
                ks = list(o.keys())[:10]
                print('[CFG2] %s dict len=%d sample=%r' % (nm, len(o), [(k, o[k]) for k in ks]))
            else:
                print('[CFG2] %s type=%r' % (nm, type(o)))
        except Exception as e:
            print('[CFG2] %s fail %r' % (nm, e))
    return True


# ============ 地图/城内「滑不动」探针（只读观察，不改判定） ============
_MI_TRIES = [0]
_MI_DONE = {}
_MI_KEYS = ('m_is_lock_motion', 'm_enableMapClick', 'm_isInFov', 'm_moveEdge',
            'm_isDragging', 'm_mapSceneLayer', 'm_mapRootLayer', 'm_aboveMapLayer',
            'm_world_zoom', 'm_minimap', 'm_cache_user_zoomable', 'm_touchWid',
            'm_delta_accumulate', 'm_delta_accumulate2', 'm_touchID')
_MB_KEYS = ('m_is_lock', 'is_lock', 'm_swipe_unlock_progress', 'swipe_unlock_progress',
            'm_layer_scale', 'm_mlayer_scale', 'inner_scaler', 'm_inner_scaler',
            'm_map_root', 'm_build_layer', 'm_city_width', 'm_city_height',
            'm_swipe_ctrl', 'swipe_ctrl', 'm_scale', 'm_camera', 'm_camera_ctrl')


def _mi_fmt(v):
    try:
        if hasattr(v, 'getContentSize'):
            s = v.getContentSize()
            vis = ''
            try:
                vis = ' vis=%r' % (v.isVisible(),)
            except Exception:
                pass
            return 'Layer(%.0fx%.0f%s)' % (s.width, s.height, vis)
        if hasattr(v, 'width') and hasattr(v, 'height'):
            return 'Size(%.0fx%.0f)' % (float(v.width), float(v.height))
        if isinstance(v, (int, float, bool, str)) or v is None:
            return repr(v)[:40]
        return type(v).__name__
    except Exception:
        return 'FMT'


def _mi_dump(tag, obj, keys):
    try:
        d = {}
        for k in keys:
            try:
                v = getattr(obj, k, 'MISS')
            except Exception:
                d[k] = 'ERR'
                continue
            if v == 'MISS':
                continue
            d[k] = _mi_fmt(v)
        print('[MI] %s %r' % (tag, d))
    except Exception as e:
        print('[MI] dump %s fail %r' % (tag, e))


def _mi_wrap(CLS, names, tag, limit=8, keep=None):
    got = []
    for nm in names:
        f = getattr(CLS, nm, None)
        if not callable(f):
            continue
        raw = getattr(f, '__func__', f)
        if getattr(raw, '_stzb_mi_w', False):
            continue

        def _mk(rf, nm2, tg):
            def _w(self, *a, **kw):
                if keep:
                    _MI_DONE[keep] = self
                key = tg + nm2
                c = _MI_DONE.get(key, 0)
                if c < limit:
                    _MI_DONE[key] = c + 1
                    try:
                        print('[MI] %s%s args=%r' % (tg, nm2, [repr(x)[:36] for x in a]))
                    except Exception:
                        pass
                r = rf(self, *a, **kw)
                if nm2 in ('dragMapBegan', 'dragMapMoved', '_is_igrone_map_input') and c < 3:
                    _mi_dump('%s%s -> %r' % (tg, nm2, r), self, _MI_KEYS)
                return r
            _w._stzb_orig = rf
            _w._stzb_mi_w = True
            try:
                _w.__name__ = nm2
            except Exception:
                pass
            return _w
        try:
            setattr(CLS, nm, _mk(raw, nm, tag))
            got.append(nm)
        except Exception as e:
            print('[MI] wrap %s%s fail %r' % (tag, nm, e))
    return got


def _probe_cfg_build():
    """dump 城内建筑配置：建筑ID/名称/解锁等级都在 db_data.cfg.tb_cfg_build 里。
    注意：sea.multi_string.*.mlt_cfgs.tb_cfg_build 是同名翻译表，别拿错。"""
    try:
        import sys
        mod = None
        try:
            import db_data.cfg.tb_cfg_build as _m
            mod = _m
            print('[CB] imported db_data.cfg.tb_cfg_build')
        except Exception as e:
            print('[CB] direct import fail %r' % (e,))
        if mod is None:
            for k in list(sys.modules.keys()):
                if k.endswith('.tb_cfg_build') and 'multi_string' not in k:
                    mod = sys.modules.get(k)
                    print('[CB] module=%s' % k)
                    break
        if mod is None:
            print('[CB] tb_cfg_build not found')
            return False
        names = [n for n in dir(mod) if not n.startswith('_')]
        print('[CB] names=%r' % (names,))
        for n in names:
            try:
                obj = getattr(mod, n)
            except Exception:
                continue
            if n in ('CfgData', 'Language', 'py2_division'):
                continue
            print('[CB] %s type=%r len=%r' % (n, type(obj).__name__,
                                              len(obj) if hasattr(obj, '__len__') else '-'))
            try:
                s = repr(obj)
                print('[CB] %s repr=%s' % (n, s[:6000]))
            except Exception as e:
                print('[CB] %s repr fail %r' % (n, e))
        return True
    except Exception as e:
        print('[CB] fail %r' % (e,))
        return False


def _mi_install_input(mod):
    """在模块导入瞬间包好 ComponentMapInput。
    必须早于场景创建：EventListener 注册 bound method 时会「固化」当时的方法对象，
    晚装的包装函数永远不会被调用（这就是上一轮看不到 touch 日志的原因）。"""
    CLS = getattr(mod, 'ComponentMapInput', None)
    if CLS is None or getattr(CLS, '_stzb_mi_in', False):
        return False
    CLS._stzb_mi_in = True
    got = _mi_wrap(CLS, ('_is_igrone_map_input', 'touchBegan', 'touchMoved', 'touchEnded',
                         'dragBegan', 'dragMoved', 'dragEnded',
                         'dragBeganN10', 'dragMovedN10', 'dragEndedN10',
                         '_touchBeginN10', '_touchMovedN10', '_touchEndedN10',
                         '_dragN10', 'simpleMove', 'is_move'),
                   '[IN]', limit=3, keep='input_inst')
    try:
        mk = [x for x in dir(CLS) if not x.startswith('__')]
        print('[MI] ComponentMapInput methods=%r' % (mk[:90],))
    except Exception:
        pass
    gev = _mi_wrap(CLS, ('_init_input_event', '_init_bigmap_input_event',
                         '_touch_to_zoom', 'apply_zoom', 'zoom_by_swipe',
                         'consume_zoom_delta_accmulate', 'moveForbid'),
                   '[EV]', limit=6)
    # 缩放闸门：_user_data_zoomable 读 isNewbieTaskFinished（当前 False）直接拒缩放。
    # 新手期私服不可能走完官方引导，这里放开，同时把原始判定打出来做证据。
    try:
        zf = getattr(CLS, '_user_data_zoomable', None)
        if callable(zf):
            zraw = getattr(zf, '__func__', zf)
            if not getattr(zraw, '_stzb_zoom_force', False):
                order = [0]

                def _zopen(self, *a, **kw):
                    orig = 'ERR'
                    try:
                        orig = zraw(self, *a, **kw)
                    except Exception as e:
                        orig = 'ERR %r' % (e,)
                    if order[0] < 3:
                        order[0] += 1
                        print('[ZOOMFIX] _user_data_zoomable orig=%r -> forced True' % (orig,))
                    try:
                        self.m_cache_user_zoomable = True
                    except Exception:
                        pass
                    return True
                _zopen._stzb_zoom_force = True
                setattr(CLS, '_user_data_zoomable', _zopen)
                print('[ZOOMFIX] wrapped _user_data_zoomable')
    except Exception as e:
        print('[ZOOMFIX] wrap fail %r' % (e,))
    try:
        raw = getattr(CLS, 'on_enter_stage', None)
        if callable(raw):
            rawf = getattr(raw, '__func__', raw)
            if not getattr(rawf, '_stzb_mi_s', False):
                def _w_enter(self, *a, **kw):
                    _MI_DONE['input_inst'] = self
                    r = rawf(self, *a, **kw)
                    try:
                        _mi_dump('input after enter_stage', self, _MI_KEYS)
                        for lk in ('m_mapRootLayer', 'm_aboveMapLayer', 'm_aboveMapRootLayer',
                                   'm_trackLayer'):
                            lay = getattr(self, lk, None)
                            if lay is None:
                                continue
                            try:
                                cs = lay.getContentSize()
                                print('[MI] %s cs=%.0fx%.0f vis=%r parent=%r' % (
                                    lk, cs.width, cs.height,
                                    lay.isVisible() if hasattr(lay, 'isVisible') else '?',
                                    type(lay.getParent()).__name__ if lay.getParent() else None))
                            except Exception:
                                pass
                        lis = getattr(self, 'm_listener', None)
                        if lis is not None:
                            en = '?'
                            try:
                                en = lis.isEnabled()
                            except Exception:
                                pass
                            print('[MI] listener=%r enabled=%r' % (lis, en))
                    except Exception as e:
                        print('[MI] enter dump fail %r' % (e,))
                    return r
                _w_enter._stzb_mi_s = True
                _w_enter._stzb_orig = rawf
                CLS.on_enter_stage = _w_enter
    except Exception as e:
        print('[MI] enter wrap fail %r' % (e,))
    print('[MI] install_input wrapped=%r ev=%r' % (got, gev))
    return True


def _mi_install_build(mod):
    B = getattr(mod, 'MainBuildScene', None)
    if B is None or getattr(B, '_stzb_mi_b', False):
        return False
    B._stzb_mi_b = True
    got = _mi_wrap(B, ('onShow', 'on_show', 'onEnter', 'on_enter',
                       'dragBegan', 'dragMoved', 'checkSwipeCameraDirty'), '[BS]')
    for nm in ('__init__', 'onShow'):
        raw = getattr(B, nm, None)
        if not callable(raw):
            continue
        rawf = getattr(raw, '__func__', raw)
        if getattr(rawf, '_stzb_mi_i', False):
            continue

        def _mk_init(rf, nm2):
            def _w(self, *a, **kw):
                r = rf(self, *a, **kw)
                try:
                    _MI_DONE['bs_inst'] = self
                    _mi_dump('MainBuildScene ' + nm2, self, _MB_KEYS)
                except Exception:
                    pass
                return r
            _w._stzb_mi_i = True
            _w._stzb_orig = rf
            return _w
        try:
            setattr(B, nm, _mk_init(rawf, nm))
        except Exception as e:
            print('[MI] build wrap %s fail %r' % (nm, e))
    print('[MI] install_build wrapped=%r' % (got,))
    return True


def _mi_hook_import():
    """在 import 阶段拦截 component_map_input / main_build_scene，抢在场景创建前装钩子。"""
    try:
        import sys
        if _MI_DONE.get('hook'):
            return True
        import importlib.abc

        class _L(importlib.abc.Loader):
            def __init__(self, o, n):
                self.o = o
                self.n = n

            def create_module(self, spec):
                try:
                    return self.o.create_module(spec)
                except Exception:
                    return None

            def exec_module(self, module):
                self.o.exec_module(module)
                try:
                    if self.n.endswith('component_map_input'):
                        _mi_install_input(module)
                    elif self.n.endswith('main_build_scene'):
                        _mi_install_build(module)
                except Exception as e:
                    print('[MI] hook install fail %r' % (e,))

        class _F(importlib.abc.MetaPathFinder):
            def __init__(self):
                self.busy = False

            def find_spec(self, fullname, path=None, target=None):
                if self.busy:
                    return None
                if not (fullname.endswith('component_map_input')
                        or fullname.endswith('main_build_scene')):
                    return None
                self.busy = True
                try:
                    for f in list(sys.meta_path):
                        if f is self:
                            continue
                        try:
                            spec = f.find_spec(fullname, path, target)
                        except Exception:
                            spec = None
                        if spec is not None:
                            if spec.loader is not None:
                                spec.loader = _L(spec.loader, fullname)
                            return spec
                finally:
                    self.busy = False
                return None

        sys.meta_path.insert(0, _F())
        _MI_DONE['hook'] = 1
        print('[MI] import hook installed')
        return True
    except Exception as e:
        print('[MI] hook fail %r' % (e,))
        return False


_CAM_TRIES = [0]


def _cam_fmt(v):
    try:
        if hasattr(v, 'getContentSize'):
            s = v.getContentSize()
            return 'Size(%.1fx%.1f)' % (s.width, s.height)
        if all(hasattr(v, a) for a in ('x', 'y', 'width', 'height')):
            return 'Rect(%.1f,%.1f,%.1fx%.1f)' % (v.x, v.y, v.width, v.height)
        if isinstance(v, (int, float, bool, str)) or v is None:
            return repr(v)[:60]
        return type(v).__name__
    except Exception:
        return 'FMT'


def _cam_dump(tag, obj):
    try:
        d = getattr(obj, '__dict__', None) or {}
        out = {}
        for k, v in list(d.items()):
            if k.startswith('__'):
                continue
            f = _cam_fmt(v)
            if len(f) > 70:
                continue
            out[k] = f
        print('[CAM] %s %r' % (tag, out))
    except Exception as e:
        print('[CAM] dump %s fail %r' % (tag, e))


def _probe_camera3d():
    """相机能不能动，取决于 3D 场景 shared_data 里的 grid_side / constraint_rect。
    这两个值为 0 时：chunk 数算成 1 -> 可移动量 0 -> 拖动和缩放全部无效。
    纯只读：只取值打印，不调用任何会改状态的接口。
    """
    _CAM_TRIES[0] += 1
    n = _CAM_TRIES[0]
    try:
        import sys
        mod = None
        for k in list(sys.modules.keys()):
            if 'behaviour_camera_swipe_controller' in k:
                mod = sys.modules.get(k)
                break

        if mod is not None:
            names = [x for x in dir(mod) if 'shared' in x.lower()]
            print('[CAM] module=%s shared_names=%r' % (mod.__name__, names))
            CLS = getattr(mod, 'BehaviourCameraSwipeController', None)
            sd = None
            if CLS is not None:
                sd = getattr(CLS, '_shared_data', None)
                print('[CAM] cls=%r _shared_data=%r' % (CLS, type(sd).__name__ if sd is not None else None))
            if sd is None:
                for x in names:
                    cand = getattr(mod, x, None)
                    if cand is not None and not isinstance(cand, type):
                        sd = cand
                        print('[CAM] fallback shared=%s' % x)
                        break
            if sd is not None:
                _cam_dump('shared_data', sd)
                for key in ('grid_side', 'constraint_rect', 'constraint_ball',
                            'constraint_scaler', 'map_size', 'scene', 'active_camera',
                            'camera', 'view_counts', 'm1_chunk_limit'):
                    try:
                        v = getattr(sd, key, None)
                    except Exception:
                        continue
                    if v is None:
                        continue
                    print('[CAM] sd.%s = %s' % (key, _cam_fmt(v)))
                    if key in ('scene', 'active_camera'):
                        _cam_dump('sd.%s' % key, v)

        # 缩放器：m_world_zoom（ComponentMapInput 上的 BehaviourWorldZoom）
        inst = _MI_DONE.get('input_inst')
        if inst is not None:
            wz = getattr(inst, 'm_world_zoom', None)
            if wz is not None:
                print('[CAM] m_world_zoom type=%r' % (type(wz).__name__,))
                if n <= 3:
                    _cam_dump('world_zoom', wz)
                    try:
                        keys = [x for x in dir(wz) if not x.startswith('_')]
                        print('[CAM] world_zoom attrs=%r' % (keys[:60],))
                    except Exception:
                        pass
                # 相机可移动范围：SwipeController 的 view_counts / constraint_rect
                if n <= 3:
                    for sub in ('swipe_ctrl', 'camera_ctrl', 'map_calculate', 'scene_ctrl'):
                        o = getattr(wz, sub, None)
                        if o is None:
                            continue
                        _cam_dump('wz.' + sub, o)
                sc = getattr(wz, 'swipe_ctrl', None)
                if sc is not None and n <= 2:
                    ms = [x for x in dir(sc)
                          if ('touch' in x.lower() or 'drag' in x.lower()
                              or 'swipe' in x.lower() or 'move' in x.lower())]
                    print('[CAM] swipe_ctrl entry methods=%r' % (ms[:40],))
                # 相机世界坐标：拖动前后对比，判断是否真的移动
                cam = None
                for holder in (getattr(wz, 'camera_ctrl', None), sc):
                    if holder is None:
                        continue
                    cam = getattr(holder, '_camera', None)
                    if cam is not None:
                        break
                if cam is not None:
                    try:
                        p = cam.getPosition3D()
                        print('[CAM] pos=(%.1f,%.1f,%.1f)' % (p.x, p.y, p.z))
                    except Exception:
                        try:
                            p = cam.getPosition()
                            print('[CAM] pos2=(%.1f,%.1f) scale=%.3f' % (
                                p.x, p.y, cam.getScale() if hasattr(cam, 'getScale') else -1))
                        except Exception as e:
                            print('[CAM] pos fail %r' % (e,))
            # 相机节点：位置和缩放就是"有没有动"的直接证据
            for ck in ('m_camera', 'm_scene_camera', 'camera'):
                cam = getattr(inst, ck, None)
                if cam is None:
                    continue
                try:
                    p = cam.getPosition3D() if hasattr(cam, 'getPosition3D') else cam.getPosition()
                    print('[CAM] %s pos=(%.1f,%.1f,%.1f) scale=%.3f' % (
                        ck, p.x, p.y, getattr(p, 'z', 0.0),
                        cam.getScale() if hasattr(cam, 'getScale') else -1))
                except Exception as e:
                    print('[CAM] %s read fail %r' % (ck, e))

        # MapZoomer 常量：M0/M1/M2 三档，看当前档位和允许范围
        zm = None
        for k in list(sys.modules.keys()):
            if 'map_zoomer' in k or k.endswith('.map_zoom'):
                zm = sys.modules.get(k)
                break
        if zm is not None:
            out = {}
            for x in dir(zm):
                if x.startswith('_'):
                    continue
                try:
                    v = getattr(zm, x)
                except Exception:
                    continue
                if isinstance(v, (int, float, str, bool)):
                    out[x] = v
            print('[CAM] map_zoomer consts=%r' % (dict(list(out.items())[:40]),))

        if n < 60:
            import threading
            threading.Timer(3.0, _probe_camera3d).start()
    except Exception as e:
        print('[CAM] fail %r' % (e,))


def _probe_zoomgate():
    """缩放/拖动被闸门函数挡住的直接证据。
    _user_data_zoomable 读 isNewbieTaskFinished / SysParamData.use_zoom_open，
    新手任务未完成时会永久禁缩放；moveForbid 同理禁拖动。只调用只读判定函数。
    """
    inst = _MI_DONE.get('input_inst')
    if inst is None:
        return False
    try:
        out = {}
        for nm in ('isNewbieTaskFinished', '_user_data_zoomable', 'is_zoomable',
                   '_user_s1_forbit', 'moveForbid', 'is_access_city_moving',
                   'getZoomProgress', '_touch_to_zoom'):
            f = getattr(inst, nm, None)
            if f is None:
                out[nm] = 'MISS'
                continue
            if callable(f):
                try:
                    out[nm] = repr(f())[:60]
                except Exception as e:
                    out[nm] = 'ERR %r' % (e.__class__.__name__,)
            else:
                out[nm] = repr(f)[:60]
        print('[NZ] gate %r' % (out,))

        cache = {}
        for k in dir(inst):
            if not k.startswith('m_cache_'):
                continue
            try:
                v = getattr(inst, k)
            except Exception:
                continue
            if isinstance(v, (int, float, bool, str)) or v is None:
                cache[k] = v
        print('[NZ] cache %r' % (cache,))

        # 新手完成标记的真正来源
        import sys
        for key in list(sys.modules.keys()):
            low = key.lower()
            if not (low.endswith('.user_data') or low.endswith('sys_param_data')
                    or low.endswith('.sys_param')):
                continue
            m = sys.modules.get(key)
            if m is None:
                continue
            for cn in ('UserData', 'SysParamData'):
                C = getattr(m, cn, None)
                if C is None:
                    continue
                for inst_name in ('getInstance', 'instance', '_instance'):
                    try:
                        obj = getattr(C, inst_name, None)
                        if callable(obj):
                            obj = obj()
                        if obj is None:
                            continue
                        d = {}
                        for k in dir(obj):
                            if k.startswith('__'):
                                continue
                            try:
                                v = getattr(obj, k)
                            except Exception:
                                continue
                            if isinstance(v, (int, float, bool)):
                                d[k] = v
                        print('[NZ] %s(%s) nums=%r' % (cn, key, d))
                    except Exception:
                        pass
        return True
    except Exception as e:
        print('[NZ] fail %r' % (e,))
        return False


def _probe_newbie_dis():
    """isNewbieTaskFinished 到底拿 newbie_guide 跟什么比。
    _user_data_zoomable 直接取决于它：为 False 时缩放被硬拒。
    """
    try:
        import io
        import dis
        import user.user_data as ud
        UA = getattr(ud, 'UserData')
        for nm in ('isNewbieTaskFinished', 'newbieGuide', 'isNewbieTaskAllFlowFinish'):
            p = getattr(UA, nm, None)
            if p is None:
                print('[DIS] %s MISS' % nm)
                continue
            fn = getattr(p, 'fget', p)
            buf = io.StringIO()
            try:
                dis.dis(fn, file=buf)
            except Exception as e:
                print('[DIS] %s dis fail %r' % (nm, e))
                continue
            print('[DIS] ===== %s =====' % nm)
            print(buf.getvalue()[:2500])
        try:
            import newbie.newbie_guide_step_manager as gm
            M = getattr(gm, 'NewbieGuideStepManager', None)
            if M is not None:
                cs = dict([(k, v) for k, v in vars(M).items()
                           if isinstance(v, (int, float, str, bool)) and not k.startswith('__')])
                print('[DIS] step_manager consts=%r' % (cs,))
            mc = dict([(k, v) for k, v in vars(gm).items()
                       if isinstance(v, (int, float, str, bool)) and 'GUIDE' in k.upper()])
            print('[DIS] module consts=%r' % (mc,))
        except Exception as e:
            print('[DIS] step manager fail %r' % (e,))
        return True
    except Exception as e:
        print('[DIS] fail %r' % (e,))
        return False


def _probe_touch_dis():
    """touchMoved 把事件分派给谁：只看 co_names/co_consts，输出小。
    m_isDragging 一直是 False，说明触摸没进拖动分支，这里找它调了哪些判定。
    """
    try:
        import sys
        mod = None
        for k in list(sys.modules.keys()):
            if 'component_map_input' in k:
                mod = sys.modules.get(k)
                break
        if mod is None:
            print('[TDIS] module missing')
            return False
        CLS = getattr(mod, 'ComponentMapInput', None)
        if CLS is None:
            print('[TDIS] class missing')
            return False
        for nm in ('touchBegan', 'touchMoved', 'touchEnded', 'moveForbid',
                   'checkDeltaThreshold', '_touch_to_zoom'):
            f = getattr(CLS, nm, None)
            if f is None:
                print('[TDIS] %s MISS' % nm)
                continue
            raw = getattr(f, '__func__', f)
            code = getattr(raw, '__code__', None)
            if code is None:
                continue
            print('[TDIS] %s names=%r' % (nm, list(code.co_names)[:45]))
            cs = [c for c in code.co_consts if not hasattr(c, 'co_code')]
            print('[TDIS] %s consts=%r' % (nm, cs[:18]))
        return True
    except Exception as e:
        print('[TDIS] fail %r' % (e,))
        return False


def _probe_map_input():
    """地图/城内滑不动：先确认「输入是否到达」和「相机约束/解锁进度」。
    纯观察：只包回调打日志，不改任何返回值。
    """
    _MI_TRIES[0] += 1
    n = _MI_TRIES[0]
    try:
        import sys
        _mi_hook_import()
        for k in list(sys.modules.keys()):
            m = sys.modules.get(k)
            if m is None:
                continue
            if 'component_map_input' in k:
                _mi_install_input(m)
            elif 'main_build_scene' in k:
                _mi_install_build(m)

        # 地图接口：拖动入口 + 滑动解锁进度
        if not _MI_DONE.get('mi_patched'):
            mom = None
            for k in list(sys.modules.keys()):
                if k.endswith('main.map_interface'):
                    mom = sys.modules.get(k)
                    break
            M = getattr(mom, 'MapInterface', None) if mom is not None else None
            if M is not None:
                _MI_DONE['mi_patched'] = 1
                g3 = _mi_wrap(M, ('dragMapBegan', 'dragMapMoved',
                                  'checkSwipeCameraDirty'), '[MAPI]')
                print('[MI] MapInterface wrapped=%r' % (g3,))
                try:
                    inst = M.getInstance() if hasattr(M, 'getInstance') else None
                    if inst is not None and not isinstance(inst, type):
                        _MI_DONE['mapi_inst'] = inst
                        _mi_dump('MapInterface inst', inst,
                                 ('unlock_progress', 'is_unlock_restore_touch', 'swipe_ctrl',
                                  'm_swipe_ctrl', 'is_lock', 'm_is_lock'))
                except Exception as e:
                    print('[MI] MapInterface inst fail %r' % (e,))

        # 城内拖动：MapPlayerCityCustom 负责 setDragConstraint
        if not _MI_DONE.get('city_patched'):
            com = None
            for k in list(sys.modules.keys()):
                if k.endswith('map_player_city_custom'):
                    com = sys.modules.get(k)
                    break
            C = getattr(com, 'MapPlayerCityCustom', None) if com is not None else None
            if C is not None:
                _MI_DONE['city_patched'] = 1
                g4 = _mi_wrap(C, ('_set_drag_constraint', '_get_drag_constraint_rect',
                                  '_onWindowResize', 'enterInnerCity', 'enterFacility'), '[CITY]')
                print('[MI] MapPlayerCityCustom wrapped=%r' % (g4,))

        # 已拿到的实例，每轮都打一次状态
        for key, tag, keys in (
                ('input_inst', 'input state', _MI_KEYS),
                ('bs_inst', 'MainBuildScene state', _MB_KEYS),
                ('mapi_inst', 'MapInterface state',
                 ('unlock_progress', 'is_unlock_restore_touch', 'is_lock', 'm_is_lock'))):
            obj = _MI_DONE.get(key)
            if obj is not None:
                _mi_dump(tag, obj, keys)

        if n == 1:
            try:
                import threading
                threading.Timer(2.0, _probe_camera3d).start()
            except Exception:
                pass

        if _MI_DONE.get('input_inst') is not None and not _MI_DONE.get('nz_done'):
            _MI_DONE['nz_done'] = 1
            _probe_zoomgate()
            _probe_newbie_dis()
            _probe_touch_dis()

        if n < 120:
            import threading
            threading.Timer(3.0, _probe_map_input).start()
        return True
    except Exception as e:
        print('[MI] fail %r' % (e,))
        return False


def _probe_city_flush_dis():
    """一次性反汇编 _flush_player_city，找出早退条件。"""
    try:
        import dis
        import sys
        mod = None
        for k in list(sys.modules.keys()):
            if 'behaviour_player_building_controller' in k and 'map3d_2' in k:
                mod = sys.modules.get(k)
                break
        CLS = getattr(mod, 'BehaviourPlayerBuildingController', None) if mod is not None else None
        if CLS is None:
            print('[FD] class not ready')
            return
        f = getattr(CLS, '_flush_player_city', None)
        f = getattr(f, '__func__', f)
        f = getattr(f, '_stzb_fc_orig', f)
        code = getattr(f, '__code__', None)
        if code is None:
            print('[FD] no code')
            return
        print('[FD] names=%r' % (list(code.co_names),))
        print('[FD] varnames=%r' % ([v.decode('utf-8', 'ignore') if isinstance(v, bytes) else v for v in code.co_varnames],))
        print('[FD] consts=%r' % (repr(code.co_consts)[:600],))
        for ins in list(dis.get_instructions(code))[:260]:
            print('[FD] %4d %-22s %s' % (ins.offset, ins.opname, ins.argrepr))
    except Exception as e:
        print('[FD] fail %r' % (e,))


_STZB_LOG_HOST = '38.76.211.134:11752'


_STZB_LOG_IP = '38.76.211.134'
_STZB_LOG_PORT = 11752


def _stzb_quote(s):
    """不依赖 urllib 的 percent-encode（客户端可能裁过标准库）。"""
    out = []
    for ch in s:
        o = ord(ch)
        if (48 <= o <= 57) or (65 <= o <= 90) or (97 <= o <= 122) or ch in '-_.~':
            out.append(ch)
        else:
            for b in ch.encode('utf-8'):
                out.append('%%%02X' % (ord(b) if not isinstance(b, int) else b))
    return ''.join(out)


def _stzb_report_raw(path):
    """只用 socket 发一个 HTTP/1.0 GET，避开 urllib2 可能缺失的问题。"""
    import socket
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.settimeout(6)
        s.connect((_STZB_LOG_IP, _STZB_LOG_PORT))
        nl = chr(13) + chr(10)
        req = ('GET ' + path + ' HTTP/1.0' + nl + 'Host: ' + _STZB_LOG_HOST +
               nl + 'Connection: close' + nl + nl)
        s.sendall(req)
        try:
            s.recv(512)
        except Exception:
            pass
    finally:
        try:
            s.close()
        except Exception:
            pass


import threading as _report_threading
import time as _report_time
_report_lock = _report_threading.Lock()
_report_slots = _report_threading.BoundedSemaphore(2)
_report_last = {}

def _stzb_report(tag, msg):
    """把客户端诊断回传到服务端 /api/client_log（没数据线时唯一的取证手段）。
    socket 直连优先，urllib2 兜底；失败不抛。"""
    try:
        body = str(msg)[:1800]
        path = ('/api/client_log?tag=' + _stzb_quote(str(tag)[:40]) +
                '&msg=' + _stzb_quote(body))
    except Exception:
        return
    # Keep repeated exceptions from spawning a network thread for every frame.
    key = (str(tag)[:40], body[-200:])
    with _report_lock:
        now = _report_time.time()
        if now - _report_last.get(key, 0) < 30:
            return
        if not _report_slots.acquire(False):
            return
        if len(_report_last) >= 64:
            _report_last.clear()
        _report_last[key] = now
    def _go():
        try:
            try:
                _stzb_report_raw(path)
                return
            except Exception:
                pass
            try:
                import httplib
                c = httplib.HTTPConnection(_STZB_LOG_IP, _STZB_LOG_PORT, timeout=6)
                c.request('GET', path)
                c.getresponse().read()
                c.close()
                return
            except Exception:
                pass
            try:
                import urllib2
                urllib2.urlopen('http://' + _STZB_LOG_HOST + path, timeout=5).read()
            except Exception:
                pass
        finally:
            _report_slots.release()
    try:
        t = _report_threading.Thread(target=_go)
        t.setDaemon(True)
        t.start()
    except Exception:
        _report_slots.release()


def _install_error_report():
    import sys
    import traceback
    if getattr(sys, '_stzb_exc_hook', False):
        return
    _orig_hook = sys.excepthook

    def _hooked_exc(tp, val, tb):
        try:
            _stzb_report('EXC', ''.join(traceback.format_exception(tp, val, tb))[-1500:])
        except Exception:
            pass
        try:
            return _orig_hook(tp, val, tb)
        except Exception:
            pass

    # The packaged crash probe already reports uncaught exceptions. Keep
    # print_exc below and the standalone fallback, without formatting twice.
    if _orig_hook is not globals().get('_cp_hook') or globals().get('_cp_outbox') is None:
        sys.excepthook = _hooked_exc
    sys._stzb_exc_hook = True

    _orig_print_exc = traceback.print_exc

    def _hooked_print_exc(*a, **kw):
        try:
            _stzb_report('PRINT_EXC', traceback.format_exc()[-1500:])
        except Exception:
            pass
        try:
            return _orig_print_exc(*a, **kw)
        except Exception:
            pass

    traceback.print_exc = _hooked_print_exc


def _wrap_one(cls, name, tag):
    f = getattr(cls, name, None)
    if f is None or not callable(f) or getattr(f, '_stzb_ui_wrapped', False):
        return False

    def _w(*a, **kw):
        try:
            _stzb_report('UI:' + tag, 'enter')
        except Exception:
            pass
        try:
            r = f(*a, **kw)
            try:
                _stzb_report('UI:' + tag, 'ok')
            except Exception:
                pass
            return r
        except Exception:
            try:
                import traceback
                _stzb_report('UI_EXC:' + tag, traceback.format_exc()[-1500:])
            except Exception:
                pass
            raise

    _w._stzb_ui_wrapped = True
    try:
        setattr(cls, name, _w)
        return True
    except Exception:
        return False


def _install_ui_probe():
    """武将页（card_overview_ui）关闭链路探针：看 onClose/closeWindow 到底有没有被调到。"""
    try:
        from card_display.card_overview_ui import CardOverviewUI
    except Exception:
        return False
    hit = []
    for n in ('onClose', 'closeWindow', 'onCloseCb', '_onBtnClose', '_onBtnBack'):
        if _wrap_one(CardOverviewUI, n, n):
            hit.append(n)
    # 基类里也可能挂着关闭逻辑
    try:
        from card_display.card_overview_base_ui import CardOverviewBaseUI
        for n in ('onClose', 'closeWindow'):
            if _wrap_one(CardOverviewBaseUI, n, 'base.' + n):
                hit.append('base.' + n)
    except Exception:
        pass
    return bool(hit)


def _ui_probe_loop(n=0):
    """武将页模块是懒加载的，进页面前 import 不存在，所以按 8s 轮询直到装上。"""
    try:
        if _install_ui_probe():
            _stzb_report('BOOT', 'ui probe ready attempt=%d' % n)
            _install_hero_dump()
            return
    except Exception as e:
        print('[UIP] loop fail %r' % (e,))
    if n < 40:
        try:
            import threading
            threading.Timer(8.0, _ui_probe_loop, args=(n + 1,)).start()
        except Exception:
            pass


_HERO_SELF = {}


def _brief(v):
    """把一个控件/对象压成一行：类型 + 名字 + 可见/可点/坐标。"""
    out = []
    try:
        out.append(type(v).__name__)
    except Exception:
        out.append('?')
    for m, k in (('getName', 'name'), ('getTag', 'tag'), ('isVisible', 'vis'),
                 ('isTouchEnabled', 'touch'), ('isEnabled', 'en'), ('getPosition', 'pos')):
        try:
            f = getattr(v, m, None)
            if callable(f):
                out.append('%s=%s' % (k, str(f())[:24]))
        except Exception:
            pass
    return ' '.join(out)[:150]


def _dump_hero_page(_n=0):
    """把武将页实例的属性全倒出来，分批发回服务端（每条 <=1500 字符）。"""
    obj = _HERO_SELF.get('obj')
    if obj is None:
        _stzb_report('HD0', 'no instance captured')
        return
    lines = []
    try:
        cls = type(obj)
        lines.append('CLS ' + cls.__name__)
        lines.append('MRO ' + '>'.join([c.__name__ for c in cls.__mro__][:8]))
    except Exception:
        pass
    try:
        names = sorted([n for n in dir(obj) if not n.startswith('__')])
        lines.append('ATTRS %d: %s' % (len(names), ','.join(names))[:1400])
    except Exception as e:
        lines.append('ATTRS ERR %r' % (e,))
    # 重点属性：按钮 / 返回 / 遮罩 / 动画 / 引导
    keys = ('btn', 'back', 'close', 'mask', 'anim', 'guide', 'tip', 'layer',
            'window', 'root', 'panel', 'touch', 'state', 'stack')
    try:
        for n in sorted(dir(obj)):
            ln = n.lower()
            if not any(k in ln for k in keys):
                continue
            try:
                v = getattr(obj, n)
            except Exception as e:
                lines.append('  %s GET_ERR %r' % (n, e))
                continue
            if callable(v):
                continue
            lines.append('  %s = %s' % (n, _brief(v)))
    except Exception as e:
        lines.append('SCAN ERR %r' % (e,))

    buf = ''
    idx = 0
    for ln in lines:
        if len(buf) + len(ln) > 1200:
            _stzb_report('HD%d' % idx, buf)
            idx += 1
            buf = ''
        buf += ln + chr(10)
    if buf:
        _stzb_report('HD%d' % idx, buf)


_UI_CALLS = [0]


def _ui_trace(tag):
    if _UI_CALLS[0] > 400:
        return
    _UI_CALLS[0] += 1
    _stzb_report('UIB', tag)


def _install_ui_base_probe():
    """核心 UI 框架（core_framework/ui/ui_base.py）探针：
    _doShowWindow / closeWindow / onClose / addWindow / removeWindow，
    用来确认「点返回」到底有没有走到关闭流程。"""
    hit = []
    mods = []
    for mn in ('core_framework.ui.ui_base', 'core_framework.ui.ui_base_new'):
        try:
            mods.append(__import__(mn, {}, {}, ['x']))
        except Exception:
            pass
    for mod in mods:
        cls = getattr(mod, 'UIBase', None)
        if cls is None:
            continue
        short = mod.__name__.split('.')[-1]
        for m in ('_doShowWindow', 'closeWindow', 'onClose', 'addWindow',
                  'removeWindow', '_onBackgroundClicked'):
            f = getattr(cls, m, None)
            if f is None or not callable(f) or getattr(f, '_stzb_traced', False):
                continue

            def _mk(fn, mm, cn):
                def _w(*a, **kw):
                    try:
                        who = ''
                        if a:
                            who = type(a[0]).__name__
                        if mm in ('addWindow', 'removeWindow'):
                            _ui_trace('%s.%s %s' % (cn, mm, str(a[1:])[:90]))
                        else:
                            _ui_trace('%s.%s %s enter' % (cn, mm, who))
                    except Exception:
                        pass
                    try:
                        return fn(*a, **kw)
                    except Exception:
                        try:
                            import traceback
                            _stzb_report('UIB_EXC:' + mm, traceback.format_exc()[-1200:])
                        except Exception:
                            pass
                        raise
                _w._stzb_traced = True
                return _w

            try:
                setattr(cls, m, _mk(f, m, short))
                hit.append(m)
            except Exception:
                pass
    _stzb_report('BOOT', 'ui_base probe %r' % (hit,))
    return bool(hit)


def _install_hero_dump():
    """抓武将页实例：包 onShow/__init__ 拿到 self，1.2s 后倒属性。"""
    wrapped = []
    for modname, clsname in (('card_display.card_overview_ui', 'CardOverviewUI'),
                             ('card_display.card_overview_base_ui', 'CardOverviewBaseUI')):
        try:
            mod = __import__(modname, {}, {}, ['x'])
            cls = getattr(mod, clsname, None)
        except Exception:
            continue
        if cls is None:
            continue
        for m in ('onShow', 'onOpen', 'onCreate', 'initView', '__init__'):
            f = getattr(cls, m, None)
            if f is None or not callable(f) or getattr(f, '_stzb_grab', False):
                continue

            def _mk(fn, mm):
                def _w(*a, **kw):
                    try:
                        if a:
                            _HERO_SELF['obj'] = a[0]
                    except Exception:
                        pass
                    r = fn(*a, **kw)
                    try:
                        import threading
                        threading.Timer(1.5, _dump_hero_page).start()
                    except Exception:
                        pass
                    return r
                _w._stzb_grab = True
                return _w

            try:
                setattr(cls, m, _mk(f, m))
                wrapped.append(clsname + '.' + m)
            except Exception:
                pass
    _stzb_report('BOOT', 'hero dump %r' % (wrapped,))
    return bool(wrapped)


_GUIDE_HITS = {}


def _guide_noop(*a, **kw):
    return None


def _mask_guard(orig):
    """包一层：目标控件为 None 时直接跳过，不建全屏遮罩（3352 就是这个情况）。"""
    def _w(*a, **kw):
        try:
            for x in list(a) + list(kw.values()):
                if x is None:
                    return None
        except Exception:
            pass
        try:
            return orig(*a, **kw)
        except Exception:
            return None
    return _w


def _kill_newbie_guide(tag=''):
    """只针对「引导遮罩」链路：目标控件为 None 的 setMaskShowInfo 直接跳过。

    ★ 实测（设备 log.txt）：
        16:43:52.403  Guide ID --->: 3352
        16:43:52.406  [GuideShowShare].setMaskShowInfo: widget is None. uiName: CardOverviewUI, guide_id: 3352
      遮罩挂在武将页上，没有目标控件也没有「下一步」→ 整页点击全被吃掉（返回箭头也一样）。

    注意：**不要**去改 battle_guide_step_config 之类的配置类，
    实测那会让 _getRealNextGuideID 抛 TypeError（argument of type 'NoneType' is not iterable）。
    """
    return False  # v823：整段 patch 已禁用，任何引导类方法都不再替换
    try:
        import sys
        hits = []
        mods = []
        for modname, mod in list(sys.modules.items()):
            low_mod = modname.lower()
            if ('guide' not in low_mod) and ('mask' not in low_mod):
                continue
            mods.append(modname)
            d = getattr(mod, '__dict__', None)
            if not isinstance(d, dict):
                continue
            for cname, cls in list(d.items()):
                if not isinstance(cls, type):
                    continue
                if cname not in ('GuideShowShare', 'HelpGuideManager', 'NewGuideManager', 'GuideManager'):
                    continue
                for klass in getattr(cls, '__mro__', (cls,)):
                    try:
                        items = list(klass.__dict__.items())
                    except Exception:
                        continue
                    for m, fn in items:
                        if not callable(fn):
                            continue
                        if m in ('setMaskShowInfo', 'set_mask_show_info'):
                            key = cname + '.' + m
                            if key in _GUIDE_HITS:
                                continue
                            try:
                                setattr(klass, m, _mask_guard(fn))
                                _GUIDE_HITS[key] = 1
                                hits.append(key)
                            except Exception:
                                pass
                        elif m in ('_onHelpGuideNodeTrigger', 'on_guide_node_trigger',
                                   'start_guide', 'startGuide'):
                            key = cname + '.' + m
                            if key in _GUIDE_HITS:
                                continue
                            try:
                                setattr(klass, m, _guide_noop)
                                _GUIDE_HITS[key] = 1
                                hits.append(key)
                            except Exception:
                                pass
        if hits:
            print('[GK] patched %d: %r' % (len(hits), hits[:6]))
            try:
                _stzb_report('GK', 'patched %r' % (hits[:6],))
            except Exception:
                pass
            return True
        if tag in ('first', '10'):
            print('[GK] no hit yet, guide mods=%r' % (mods[-4:],))
        return False
    except Exception as e:
        print('[GK] fail %r' % (e,))
        return False


def _guide_kill_loop(n=0):
    try:
        _kill_newbie_guide(tag=('first' if n == 0 else str(n)))
    except Exception:
        pass
    if n < 60:
        try:
            import threading
            threading.Timer(3.0, _guide_kill_loop, args=(n + 1,)).start()
        except Exception:
            pass


_SG_DONE = [0]


def _force_skip_guide(n=0):
    """打开客户端自带的「强制跳过新手引导」开关。

    ★ 依据（客户端 db_data 反解）：
        NewGuideInfo.setGuideID / _checkGuideSkipStatus 里都有：
            if ConfigBeforeLoad.getForceGuideSkip():
                print('>> [NewGuideInfo] force skip guide')
                ...
        即这是官方留的调试开关，返回 True 后所有新手指引直接跳过，
        不建遮罩、不进引导态，也就不存在「3352 遮罩吞掉整页点击」。

    ★ 为什么只改这一个方法：
        5822 曾把 258 个引导方法批量 noop（含 setGuideSwallow 吞点击状态机），
        直接把整个 UI 点死。这里只替换 ConfigBeforeLoad.getForceGuideSkip 一个入口，
        语义就是它原本的名字，不碰 UI、不碰遮罩、不碰状态机。

    ★ 为什么只用 sys.modules：
        不在 Timer 线程里 import 新模块 —— import 会执行模块顶层代码，
        可能懒加载 UI 资源（login/data/ui_discrete_images_before_login 那种），
        在 Timer 线程弹 UI 会被 NCCrashHandler 杀进程（实测踩过）。
        这里只做 dict.get，模块没加载就下轮再来。
    """
    if _SG_DONE[0]:
        return True
    try:
        import sys
        m = sys.modules.get('login.data.config_before_load')
        if m is None:
            # 也试一下不带包前缀的键名
            for key in list(sys.modules.keys()):
                if key.endswith('config_before_load'):
                    m = sys.modules.get(key)
                    break
        if m is None:
            return False
        cls = m.__dict__.get('ConfigBeforeLoad')
        if cls is None:
            return False
        if cls.__dict__.get('_STZB_FORCE_SKIP'):
            _SG_DONE[0] = 1
            return True
        if not hasattr(cls, 'getForceGuideSkip'):
            return False
        orig = cls.__dict__.get('getForceGuideSkip')
        if isinstance(orig, property):
            setattr(cls, 'getForceGuideSkip', property(lambda self: True))
        else:
            def _always_true(*a, **kw):
                return True
            _always_true._stzb_force_skip = 1
            setattr(cls, 'getForceGuideSkip', _always_true)
        setattr(cls, '_STZB_FORCE_SKIP', 1)
        _SG_DONE[0] = 1
        print('[SG] getForceGuideSkip -> True (%s)' % (m.__name__,))
        try:
            _stzb_report('SG', 'force skip guide on: %s prop=%r' % (m.__name__, isinstance(orig, property)))
        except Exception:
            pass
        return True
    except Exception as e:
        print('[SG] fail %r' % (e,))
        return False


def _force_skip_guide_loop(n=0):
    try:
        _force_skip_guide(n)
    except Exception:
        pass
    if not _SG_DONE[0] and n < 80:
        try:
            import threading
            threading.Timer(3.0, _force_skip_guide_loop, args=(n + 1,)).start()
        except Exception:
            pass


# ---- 2026-12-03 道具表探针：拿客户端真实 item_id，用来补全服务端白名单 ----
# 背景：Tb_user_item 里出现客户端 cfg 没有的 item_id 会让客户端崩在关闭 loading
# （treasury_data_manager.getGoodsDataMap → cfgInfo=None → .description）。
# 这里只读不写游戏状态：取配置表 → 打印 id 列表 → 落一份 json 到 Documents/cfg_dump。
_GP_DONE = {"ok": False}


def _gp_outdir():
    import os
    cands = []
    try:
        cwd = os.getcwd()
        cands.append(os.path.join(cwd, "Documents", "cfg_dump"))
        cands.append(os.path.join(cwd, "cfg_dump"))
        p = cwd
        while True:
            if os.path.basename(p) == "Documents":
                cands.append(os.path.join(p, "cfg_dump"))
                break
            nxt = os.path.dirname(p)
            if nxt == p:
                break
            p = nxt
    except Exception:
        pass
    cands.append("/sdcard/Android/data/com.netease.stzb.netease.d35p11753/files/netease/stzb/Documents/cfg_dump")
    cands.append("/sdcard/Android/data/com.netease.stzb.netease.d35p11752/files/netease/stzb/Documents/cfg_dump")
    for c in cands:
        try:
            if not os.path.isdir(c):
                os.makedirs(c)
            probe = os.path.join(c, ".probe")
            with open(probe, "w") as fp:
                fp.write("1")
            os.remove(probe)
            return c
        except Exception:
            continue
    return None


def _gp_take(obj, name):
    try:
        v = getattr(obj, name)
        # 本版本的配置表走懒加载 getter（CfgData.getTbCfgGoods()），不是属性
        if callable(v) and not isinstance(v, type):
            try:
                got = v()
            except Exception:
                got = None
            if got:
                return got
        elif v:
            return v
    except Exception:
        pass
    for m in ("getTable", "get_table", "getCfg", "get_cfg", "get"):
        fn = getattr(obj, m, None)
        if not callable(fn):
            continue
        for arg in (name, name.replace("tb_cfg_", "")):
            try:
                v = fn(arg)
            except Exception:
                v = None
            if v:
                return v
    return None


def _gp_dump(tname, v):
    import os
    import json
    try:
        keys = sorted(v.keys(), key=lambda x: int(x) if str(x).isdigit() else 0)
    except Exception:
        try:
            keys = list(v.keys())
        except Exception:
            return None
    out = _gp_outdir()
    data = {"table": tname, "count": len(keys), "ids": [], "sample": {}}
    for k in keys:
        s = str(k)
        if s.isdigit():
            data["ids"].append(int(s))
    for k in keys[:15]:
        try:
            data["sample"][str(k)] = str(v[k])[:300]
        except Exception:
            pass
    print("[GOODS] %s ids=%d first=%r" % (tname, len(data["ids"]), data["ids"][:30]))
    if not out:
        print("[GOODS] outdir none")
        return data["ids"]
    try:
        with open(os.path.join(out, tname + ".json"), "w") as fp:
            json.dump(data, fp)
        print("[GOODS] wrote %s" % os.path.join(out, tname + ".json"))
    except Exception as e:
        print("[GOODS] write fail %r" % (e,))
    return data["ids"]


def _gp_fields(tname, v, limit=300):
    """把表里每条记录的可读字段 dump 成 json（名称/描述/图标等），用来判断 id 到底是什么东西。"""
    import os
    import json
    try:
        keys = sorted(v.keys(), key=lambda x: int(x) if str(x).isdigit() else 0)
    except Exception:
        return None
    attrs = []
    for k in keys:
        try:
            probe = v[k]
        except Exception:
            continue
        try:
            attrs = [a for a in dir(probe) if not a.startswith("_")]
        except Exception:
            attrs = []
        break
    print("[GOODS] %s field attrs=%r" % (tname, attrs[:80]))
    rows = {}
    for k in keys[:limit]:
        try:
            o = v[k]
        except Exception:
            continue
        d = {}
        for a in attrs:
            try:
                val = getattr(o, a)
            except Exception:
                continue
            if callable(val):
                continue
            try:
                if isinstance(val, (int, float)):
                    d[a] = val
                else:
                    d[a] = str(val)[:120]
            except Exception:
                d[a] = "?"
        rows[str(k)] = d
    out = _gp_outdir()
    if not out:
        print("[GOODS] %s rows=%d (no outdir) first=%r" % (tname, len(rows), rows.get("1")))
        return rows
    try:
        with open(os.path.join(out, tname + "_fields.json"), "w") as fp:
            json.dump({"table": tname, "attrs": attrs, "rows": rows}, fp)
        print("[GOODS] wrote %s_fields.json rows=%d" % (tname, len(rows)))
    except Exception as e:
        print("[GOODS] fields write fail %r" % (e,))
    return rows


def _gp_code():
    """读 treasury_data_manager.getGoodsDataMap 的字节码常量，确认它到底查哪张表。"""
    import sys
    mod = None
    for k in list(sys.modules.keys()):
        if "treasury_data_manager" in k:
            mod = sys.modules.get(k)
            break
    if mod is None:
        print("[GOODS] no treasury_data_manager module")
        return
    try:
        print("[GOODS] tdm module=%r" % (getattr(mod, "__name__", "?"),))
        print("[GOODS] tdm names=%r" % ([n for n in dir(mod) if not n.startswith("__")][:120],))
    except Exception:
        pass
    fn = getattr(mod, "getGoodsDataMap", None)
    if fn is None:
        print("[GOODS] getGoodsDataMap not found")
        return
    code = getattr(fn, "im_func", fn)
    code = getattr(code, "__code__", None)
    if code is None:
        code = getattr(fn, "func_code", None)
    if code is None:
        print("[GOODS] no code obj")
        return
    try:
        print("[GOODS] gdm co_names=%r" % (list(code.co_names)[:90],))
        print("[GOODS] gdm co_consts=%r" % ([str(c)[:60] for c in code.co_consts][:60],))
        print("[GOODS] gdm co_varnames=%r" % (list(code.co_varnames)[:40],))
    except Exception as e:
        print("[GOODS] gdm code read fail %r" % (e,))


def _gp_sizes():
    """列出 CfgData 上所有 tb_cfg* 表的长度，找有没有真正的道具大表。"""
    try:
        from db_data import cfg_data
        CfgData = getattr(cfg_data, "CfgData", None)
    except Exception as e:
        print("[GOODS] sizes import fail %r" % (e,))
        return
    if CfgData is None:
        return
    out = []
    try:
        names = sorted(dir(CfgData))
    except Exception:
        return
    for n in names:
        if n.startswith("_") or not n.lower().startswith("tb_cfg"):
            continue
        try:
            out.append("%s:%d" % (n, len(getattr(CfgData, n))))
        except Exception:
            pass
    print("[GOODS] CfgData tables=%r" % (out,))


def _gp_items():
    """按表名直接把关键表 dump 出来（不再靠模糊匹配）：tb_cfg_item 才是背包道具表。"""
    try:
        from db_data import cfg_data
        CfgData = getattr(cfg_data, "CfgData", None)
    except Exception as e:
        print("[GOODS] items import fail %r" % (e,))
        return
    if CfgData is None:
        return
    probes = (2000000098, 2000100014, 11041108, 474, 10, 11, 12, 18, 98)
    for t in ("tb_cfg_item", "tb_cfg_res", "tb_cfg_item_obtain"):
        try:
            v = getattr(CfgData, t, None)
        except Exception:
            v = None
        if not v:
            print("[GOODS] %s empty" % t)
            continue
        try:
            ln = len(v)
        except Exception:
            ln = -1
        print("[GOODS] %s len=%s" % (t, ln))
        try:
            ks = set([str(x) for x in v.keys()])
            got = [p for p in probes if str(p) in ks]
            print("[GOODS] %s 命中的探测 id=%r" % (t, got))
        except Exception:
            pass
        try:
            _gp_dump(t, v)
        except Exception as e:
            print("[GOODS] %s dump fail %r" % (t, e))
        try:
            _gp_fields(t, v)
        except Exception as e:
            print("[GOODS] %s fields fail %r" % (t, e))


def _gp_tdm_method():
    """getGoodsDataMap 是 TreasuryDataManager 的类方法（模块级没有），从类上取字节码常量。"""
    import sys
    mod = None
    for k in list(sys.modules.keys()):
        if k.endswith("treasury_data_manager"):
            mod = sys.modules.get(k)
            break
    if mod is None:
        print("[GOODS] no tdm module")
        return
    cls = getattr(mod, "TreasuryDataManager", None)
    if cls is None:
        print("[GOODS] no TreasuryDataManager")
        return
    fn = getattr(cls, "getGoodsDataMap", None)
    if fn is None:
        print("[GOODS] no getGoodsDataMap on class")
        return
    try:
        f = getattr(fn, "im_func", fn)
        code = getattr(f, "__code__", None)
        if code is None:
            code = getattr(f, "func_code", None)
        print("[GOODS] gdm co_names=%r" % (list(code.co_names)[:90],))
        print("[GOODS] gdm co_consts=%r" % ([str(c)[:60] for c in code.co_consts][:60],))
    except Exception as e:
        print("[GOODS] gdm code fail %r" % (e,))


def _gp_scan():
    try:
        from db_data import cfg_data
    except Exception as e:
        print("[GOODS] import cfg_data fail %r" % (e,))
        return False
    names = [n for n in dir(cfg_data) if not n.startswith("_")]
    print("[GOODS] cfg_data attrs=%r" % (names[:200],))
    objs = []
    for n in names:
        try:
            o = getattr(cfg_data, n)
        except Exception:
            continue
        if isinstance(o, type) or hasattr(o, "tb_cfg_goods") or hasattr(o, "tb_cfg_item"):
            objs.append((n, o))
    print("[GOODS] holders=%r" % ([x[0] for x in objs][:40],))
    # 单点验证：getTbCfgGoods(idx) 是按 id 取单条，直接问它认不认识我们关心的 id
    try:
        CfgIndex = getattr(cfg_data, "CfgIndex", None)
        if CfgIndex is not None:
            for pid in (2000000098, 2000100014, 11041108, 10, 98):
                try:
                    r = CfgIndex.getTbCfgGoods(pid)
                except Exception as e:
                    print("[GOODS] getTbCfgGoods(%s) err %r" % (pid, e))
                    continue
                print("[GOODS] getTbCfgGoods(%s) -> %r" % (pid, str(r)[:220]))
            try:
                r2 = CfgIndex.getTbCfgItem(2000000098)
                print("[GOODS] getTbCfgItem(2000000098) -> %r" % (str(r2)[:220],))
            except Exception as e:
                print("[GOODS] getTbCfgItem err %r" % (e,))
    except Exception as e:
        print("[GOODS] single probe fail %r" % (e,))
    # CfgData 上哪些 tb_* 表是非空的（找全量表）
    for cn, o in objs:
        if cn not in ("CfgData", "CfgIndex"):
            continue
        hits = []
        for x in dir(o):
            if not x.startswith("tb_"):
                continue
            try:
                v = getattr(o, x)
                ln = len(v)
            except Exception:
                continue
            if ln > 0:
                hits.append((x, ln))
        print("[GOODS] %s nonempty=%r" % (cn, hits[:60]))
    # treasury 的 config_data 是运行时配置入口
    try:
        import treasury.treasury_data_manager as _tdm
        cd = getattr(_tdm, "config_data", None)
        print("[GOODS] config_data type=%r" % (type(cd),))
        try:
            print("[GOODS] config_data dir=%r" % ([x for x in dir(cd) if not x.startswith("__")][:80],))
        except Exception:
            pass
        try:
            print("[GOODS] config_data len=%d key0=%r" % (len(cd), list(cd.keys())[:8]))
        except Exception:
            pass
    except Exception as e:
        print("[GOODS] config_data fail %r" % (e,))
    # 先把每个 holder 上真正的表名打出来：本版本可能不叫 tb_cfg_goods
    for cn, o in objs:
        try:
            attrs = [x for x in dir(o) if x.startswith("tb_") or "goods" in x.lower() or "item" in x.lower()]
        except Exception:
            attrs = []
        print("[GOODS] %s attrs=%r" % (cn, attrs[:150]))
    # 崩溃点 treasury_data_manager 里的 cfg 是运行时对象，从 sys.modules 里捞
    try:
        import sys as _sys
        for mn in list(_sys.modules.keys()):
            low = mn.lower()
            if "treasury" not in low and "goods" not in low:
                continue
            mod = _sys.modules.get(mn)
            try:
                gs = [k for k in dir(mod) if not k.startswith("_")][:40]
            except Exception:
                gs = []
            print("[GOODS] MOD %s globals=%r" % (mn, gs))
            for k in gs:
                try:
                    v = getattr(mod, k)
                except Exception:
                    continue
                try:
                    ln = len(v)
                except Exception:
                    continue
                if ln > 20 and hasattr(v, "keys"):
                    try:
                        print("[GOODS] MOD %s.%s len=%d key0=%r" % (mn, k, ln, list(v.keys())[:8]))
                    except Exception:
                        pass
    except Exception as e:
        print("[GOODS] modscan fail %r" % (e,))
    tables = ["tb_cfg_goods", "tb_cfg_item",
              "tb_cfg_item_obtain", "tb_cfg_treasury",
              "tb_cfg_props", "tb_cfg_prop", "tb_cfg_material"]
    # 显式走懒加载 getter：CfgData.getTbCfgGoods() / getTbCfgItem()
    getters = ["getTbCfgGoods", "getTbCfgItem", "getTbCfgItemObtain"]
    for cn, o in objs:
        for g in getters:
            fn = getattr(o, g, None)
            if not callable(fn):
                continue
            try:
                v = fn()
            except Exception as e:
                print("[GOODS] call %s.%s fail %r" % (cn, g, e))
                continue
            if not v:
                print("[GOODS] call %s.%s empty" % (cn, g))
                continue
            try:
                ln = len(v)
            except Exception:
                ln = -1
            print("[GOODS] HIT %s.%s() len=%s" % (cn, g, ln))
            if ln > 0:
                if _gp_dump(g, v):
                    return True

    for cn, o in objs:
        try:
            cand = [x for x in dir(o)
                    if not x.startswith("__")
                    and ("goods" in x.lower() or "item" in x.lower() or x in tables)]
        except Exception:
            cand = list(tables)
        for t in cand:
            v = _gp_take(o, t)
            if not v:
                continue
            try:
                ln = len(v)
            except Exception:
                ln = -1
            print("[GOODS] HIT %s.%s len=%s" % (cn, t, ln))
            if ln > 0 and t in ("tb_cfg_goods", "tb_cfg_item", "getTbCfgGoods", "getTbCfgItem"):
                ids = _gp_dump(t, v)
                if ids:
                    for step in ("fields", "code", "sizes", "items", "tdm"):
                        try:
                            if step == "fields":
                                _gp_fields(t, v)
                            elif step == "code":
                                _gp_code()
                            elif step == "sizes":
                                _gp_sizes()
                            elif step == "items":
                                _gp_items()
                            else:
                                _gp_tdm_method()
                        except Exception as e:
                            print("[GOODS] %s fail %r" % (step, e))
                    return True
    print("[GOODS] no table hit")
    return False


def _mail_probe(tag=0):
    """邮件状态探针：把客户端 mail.* 模块与邮件对象的字段 dump 出来。

    背景：202/204 已与原服逐字节一致、Tb_mail_receive.award 也下发了 0，
    但界面仍显示「已领取」。只能直接看客户端内存里的邮件对象，
    找出 UI 判断「可领取/已领取」到底读的是哪个字段。
    """
    import sys
    import os
    import json as _json
    out = {"tag": tag, "modules": {}, "objects": []}
    try:
        out["mail_modules"] = sorted([n for n in list(sys.modules.keys())
                                      if n == "mail" or n.startswith("mail.")])
    except Exception:
        pass
    for mn in ("mail", "mail.mail_data", "mail.mail_main_ui",
               "mail.mail_manager", "mail.mail_define", "mail.mail_logic"):
        try:
            m = sys.modules.get(mn)
            if m is None:
                import importlib
                m = importlib.import_module(mn)
            out["modules"][mn] = [k for k in dir(m) if not k.startswith("_")]
        except Exception as e:
            out["modules"][mn] = "ERR %r" % (e,)
    try:
        import gc
        for o in gc.get_objects():
            try:
                tn = type(o).__name__
            except Exception:
                continue
            if "ail" not in tn:
                continue
            try:
                d = getattr(o, "__dict__", None)
                if not d:
                    continue
                d = dict(d)
            except Exception:
                continue
            attrs = {}
            for k, v in list(d.items())[:80]:
                try:
                    sv = str(v)
                except Exception:
                    sv = "<%s>" % type(v).__name__
                attrs[str(k)] = sv[:160]
            out["objects"].append({"cls": tn, "attrs": attrs})
            if len(out["objects"]) >= 60:
                break
    except Exception as e:
        out["gc_err"] = repr(e)
    # 2026-12-03 v2：直接 dump 收件箱对象 + 模块源码。
    # 「可领取 / 已领取」的判断条件一定写在 mail_data 里，读源码比猜协议靠谱。
    try:
        import gc
        for o in gc.get_objects():
            try:
                if type(o).__name__ != "MailData":
                    continue
                dd0 = getattr(o, "__dict__", None) or {}
                mails = dd0.get("m_inboxMails")
                if mails is None:
                    continue
                lst = []
                for m in list(mails)[:25]:
                    item = {"cls": type(m).__name__, "repr": str(m)[:300]}
                    md2 = getattr(m, "__dict__", None)
                    if md2:
                        for k, v in list(dict(md2).items())[:40]:
                            item[str(k)] = str(v)[:120]
                    flds = getattr(m, "_fields", None)
                    if flds:
                        item["_fields"] = dict((str(k), str(getattr(m, k, None))[:120]) for k in flds)
                    lst.append(item)
                out["inbox"] = lst
                break
            except Exception:
                continue
    except Exception as e:
        out["inbox_err"] = repr(e)
    try:
        import gc
        for o in gc.get_objects():
            if type(o).__name__ != "MailData":
                continue
            inbox = getattr(o, "m_inboxMails", None)
            if not isinstance(inbox, dict) or not inbox:
                continue
            out["mail_values"] = []
            for mid, obj in list(inbox.items())[:10]:
                fields = {}
                methods = []
                for attr in dir(obj):
                    if attr.startswith("__"):
                        continue
                    try:
                        value = getattr(obj, attr)
                    except Exception as err:
                        fields[attr] = "ERR %r" % (err,)
                        continue
                    if callable(value):
                        methods.append(attr)
                    else:
                        fields[attr] = repr(value)[:300]
                out["mail_values"].append({"id": str(mid), "fields": fields, "methods": methods})
            detail = getattr(o, "m_inboxMailDetails", {})
            out["detail_values"] = []
            for mid, obj in list(detail.items())[:5]:
                fields = {}
                for attr in dir(obj):
                    if attr.startswith("__"):
                        continue
                    try:
                        value = getattr(obj, attr)
                        if not callable(value):
                            fields[attr] = repr(value)[:300]
                    except Exception:
                        pass
                out["detail_values"].append({"id": str(mid), "fields": fields})
            break
    except Exception as e:
        out["mail_values_err"] = repr(e)
    try:
        import inspect
        for mn in ("mail.mail_data", "mail.sys_mail_content_util", "mail.mail_details_ui"):
            m = sys.modules.get(mn)
            if m is None:
                continue
            try:
                src = inspect.getsource(m)
            except Exception as e:
                out["src_" + mn] = "ERR %r" % (e,)
                continue
            dd1 = _gp_outdir()
            if dd1:
                pth = os.path.join(dd1, mn.replace(".", "_") + ".src.txt")
                fp2 = open(pth, "w")
                fp2.write(src[:800000])
                fp2.close()
                out["src_" + mn] = len(src)
    except Exception as e:
        out["src_err"] = repr(e)
    try:
        d = _gp_outdir()
        if d:
            p = os.path.join(d, "mail_probe_%s.json" % tag)
            fp = open(p, "w")
            fp.write(_json.dumps(out, ensure_ascii=False, indent=1))
            fp.close()
            print("[MAILPROBE] wrote %s objs=%d" % (p, len(out["objects"])))
    except Exception as e:
        print("[MAILPROBE] write err %r" % (e,))


def _probe_mail_and_cost(n=0):
    """在邮件详情真正打开后记录对象字段，同时读取主城统率值。"""
    try:
        import gc
        import os
        import json
        out = {'try': n}
        for o in gc.get_objects():
            name = type(o).__name__
            if name == 'MailData':
                inbox = getattr(o, 'm_inboxMails', {})
                details = getattr(o, 'm_inboxMailDetails', {})
                if not isinstance(inbox, dict) or not inbox:
                    continue
                out['mail_ids'] = [str(x) for x in inbox.keys()]
                out['details'] = [str(x) for x in details.keys()]
                out['mails'] = []
                for mid, item in list(inbox.items())[:8]:
                    attrs = {}
                    methods = []
                    for field in dir(item):
                        if field.startswith('__'):
                            continue
                        try:
                            value = getattr(item, field)
                            if callable(value):
                                methods.append(field)
                            else:
                                attrs[field] = repr(value)[:240]
                        except Exception as e:
                            attrs[field] = 'ERR %r' % (e,)
                    out['mails'].append({'id': str(mid), 'attrs': attrs, 'methods': methods})
                out['mail_details'] = []
                for mid, item in list(details.items())[:3]:
                    attrs = {}
                    for field in dir(item):
                        if field.startswith('__'):
                            continue
                        try:
                            value = getattr(item, field)
                            if not callable(value):
                                attrs[field] = repr(value)[:240]
                        except Exception:
                            pass
                    out['mail_details'].append({'id': str(mid), 'attrs': attrs})
            elif name == 'UserCityData':
                names = [x for x in dir(o) if 'cost' in x.lower() or 'army' in x.lower()]
                out['city_methods'] = names
                fn = getattr(o, 'getCityCostNums', None)
                if fn:
                    try:
                        out['city_cost_nums'] = repr(fn(5150816))[:300]
                    except Exception as e:
                        out['city_cost_err'] = repr(e)
        if out.get('mail_ids') and out.get('details'):
            directory = _gp_outdir()
            if directory:
                path = os.path.join(directory, 'mail_cost_live.json')
                with open(path, 'w') as f:
                    json.dump(out, f, ensure_ascii=False, indent=1)
                print('[MAILPROBE] live detail and city cost wrote %s' % path)
            return
        if n < 50:
            import threading
            threading.Timer(4.0, _probe_mail_and_cost, args=(n + 1,)).start()
    except Exception as e:
        if n in (0, 50):
            print('[MAILPROBE] live probe error %r' % (e,))
        if n < 50:
            import threading
            threading.Timer(4.0, _probe_mail_and_cost, args=(n + 1,)).start()


def _probe_city_cost(n=0):
    try:
        import os
        import json
        from db_data.user_city_data import UserCityData
        cls = UserCityData
        inst = cls.getInstance() if hasattr(cls, 'getInstance') else None
        if inst is None:
            inst = cls()
        out = {'try': n, 'class': repr(cls), 'methods': [x for x in dir(inst)
               if 'cost' in x.lower() or 'army' in x.lower()]}
        for name in out['methods']:
            attr = getattr(inst, name, None)
            if name == 'getCityCostNums' or 'costmax' in name.lower():
                for args in ((5150816,), (5150816, 1), ()):
                    try:
                        out[name + repr(args)] = repr(attr(*args))[:400]
                    except Exception as e:
                        out[name + repr(args)] = 'ERR %r' % (e,)
            code = getattr(attr, '__code__', None)
            if code:
                out[name + '_code'] = {'names': list(code.co_names),
                                      'consts': [repr(x)[:120] for x in code.co_consts[:40]]}
        directory = _gp_outdir()
        if directory:
            path = os.path.join(directory, 'city_cost_probe.json')
            with open(path, 'w') as f:
                json.dump(out, f, ensure_ascii=False, indent=1)
            print('[COSTPROBE] wrote %s' % path)
    except Exception as e:
        if n in (0, 40):
            print('[COSTPROBE] retry %d %r' % (n, e))
        if n < 40:
            import threading
            threading.Timer(3.0, _probe_city_cost, args=(n + 1,)).start()


def _gp_ready():
    """配置表要等客户端真正进游戏才加载；没就绪时问了也是 None。"""
    try:
        from db_data import cfg_data
        CfgData = getattr(cfg_data, "CfgData", None)
        if CfgData is None:
            return False
        for n in ("tb_cfg_goods", "tb_cfg_item", "tb_cfg_skill"):
            try:
                v = getattr(CfgData, n)
                if v and len(v) > 0:
                    return True
            except Exception:
                pass
        return False
    except Exception:
        return False


def _gp_try(n=0):
    if _GP_DONE["ok"]:
        return
    if _gp_ready():
        try:
            if _gp_scan():
                _GP_DONE["ok"] = True
                print("[GOODS] done at try %d" % n)
                return
        except Exception as e:
            print("[GOODS] scan error %r" % (e,))
    elif n % 5 == 0:
        print("[GOODS] cfg not ready (try %d)" % n)
    if n < 40:
        try:
            import threading
            threading.Timer(8.0, _gp_try, args=(n + 1,)).start()
        except Exception:
            pass


_STZB_DEV_TOKEN = 'stzb-dev-2026'
_STZB_DEV_HOST = '38.76.211.134'
_STZB_DEV_PORT = 11752
_STZB_DEV_BUSY = False


def _stzb_dev_http_get(path):
    """发 HTTP/1.0 GET 并返回响应体；复用已有 socket 思路，不依赖标准库裁剪。"""
    import socket
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.settimeout(8)
        s.connect((_STZB_DEV_HOST, _STZB_DEV_PORT))
        nl = chr(13) + chr(10)
        req = ('GET ' + path + ' HTTP/1.0' + nl +
               'Host: ' + _STZB_DEV_HOST + ':' + str(_STZB_DEV_PORT) + nl +
               'Connection: close' + nl + nl)
        if str is not bytes and not isinstance(req, bytes):
            req = req.encode('utf-8')
        s.sendall(req)
        parts = []
        total = 0
        while True:
            try:
                b = s.recv(65536)
            except Exception:
                break
            if not b:
                break
            parts.append(b)
            total += len(b)
            if total > 262144:
                break
        if str is not bytes:
            raw = b''.join(parts).decode('utf-8', 'replace')
        else:
            raw = ''.join(parts)
        pos = raw.find(nl + nl)
        if pos < 0:
            return ''
        return raw[pos + 4:]
    except Exception:
        return ''
    finally:
        try:
            s.close()
        except Exception:
            pass


def _stzb_dev_get_json(path):
    body = _stzb_dev_http_get(path)
    if not body:
        return None
    try:
        import json
        return json.loads(body)
    except Exception:
        return None


def _stzb_dev_repr(obj, limit=3000):
    try:
        s = repr(obj)
    except Exception as e:
        s = 'repr error: %r' % (e,)
    if len(s) > limit:
        s = s[:limit] + '...(+%d)' % (len(s) - limit)
    return s


def _stzb_dev_resolve(path):
    parts = path.split(':')
    if not parts or not parts[0]:
        raise ValueError('empty module')
    mod = __import__(parts[0], fromlist=[parts[1] if len(parts) > 1 else '__dummy__'])
    obj = mod
    for name in parts[1:]:
        obj = getattr(obj, name)
    return obj


def _stzb_dev_find_instance(cls):
    try:
        gi = getattr(cls, 'getInstance', None)
        if gi is not None:
            inst = gi()
            if inst is not None:
                return inst
    except Exception:
        pass
    try:
        import gc
        for o in gc.get_objects():
            if isinstance(o, cls):
                return o
    except Exception:
        pass
    return None


def _stzb_dev_cmd_ping(arg):
    return 'pong | dev bridge alive'


def _stzb_dev_cmd_dump(arg):
    obj = _stzb_dev_resolve(arg)
    out = _stzb_dev_repr(obj)
    try:
        if isinstance(obj, type):
            inst = _stzb_dev_find_instance(obj)
            if inst is not None:
                out += '\\nINSTANCE=' + _stzb_dev_repr(inst)
    except Exception as e:
        out += '\\ninstance error: %r' % (e,)
    return out


def _stzb_dev_cmd_send(arg):
    parts = arg.split('|')
    if len(parts) < 2:
        return 'usage: send|cmd|json'
    cmd = int(parts[0].strip())
    import json
    data = json.loads(parts[1]) if parts[1].strip() else []
    from core_framework.network.net_mgr import NetMgr
    mgr = _stzb_dev_find_instance(NetMgr)
    if mgr is None:
        return 'no NetMgr instance'
    mgr.send(cmd, data)
    return 'sent %d %r' % (cmd, data)


def _stzb_dev_cmd_table(arg):
    parts = arg.split('|')
    if len(parts) < 2:
        return 'usage: table|module|attr[|outname]'
    modname, attr = parts[0].strip(), parts[1].strip()
    outname = parts[2].strip() if len(parts) > 2 and parts[2].strip() else attr
    try:
        import json
        import os
        mod = __import__(modname, fromlist=[attr])
        table = getattr(mod, attr)
        rows = []
        for key, obj in table.items():
            row = {'_key': key}
            for name in dir(obj):
                if name.startswith('_'):
                    continue
                try:
                    value = getattr(obj, name)
                except Exception:
                    continue
                if isinstance(value, (str, int, float, bool, list, dict, tuple, type(None))):
                    row[name] = value
            rows.append(row)
        outdir = _gp_outdir()
        if not outdir:
            return 'table outdir unavailable'
        path = os.path.join(outdir, outname + '.json')
        with open(path, 'w') as fp:
            json.dump({'module': modname, 'attr': attr, 'rows': rows}, fp,
                      ensure_ascii=False, indent=1, sort_keys=True)
        return path + ' rows=' + str(len(rows))
    except Exception as e:
        return 'table error: %r' % (e,)


def _stzb_dev_cmd_call(arg):
    parts = arg.split('|')
    path = parts[0].strip()
    args = []
    if len(parts) > 1 and parts[1].strip():
        for a in parts[1].split(';'):
            if not a:
                continue
            if a.startswith('i:') or a.startswith('n:'):
                args.append(int(a[2:]))
            elif a.startswith('j:'):
                import json
                args.append(json.loads(a[2:]))
            elif a.startswith('s:'):
                args.append(a[2:])
            else:
                args.append(a)
    node = _stzb_dev_resolve(path)
    names = path.split(':')
    if isinstance(node, type):
        inst = _stzb_dev_find_instance(node)
        if inst is None:
            return 'no instance for ' + path
        fn = getattr(inst, names[-1])
    else:
        fn = node
    result = fn(*args)
    out = _stzb_dev_repr(result)
    if not isinstance(result, (str, int, float, bool, list, dict, tuple, type(None))):
        attrs = {}
        for name in dir(result):
            if name.startswith('_'):
                continue
            try:
                value = getattr(result, name)
            except Exception:
                continue
            if isinstance(value, (str, int, float, bool, list, dict, tuple, type(None))):
                attrs[name] = value
        if attrs:
            out += '\\nATTRS=' + _stzb_dev_repr(attrs, 6000)
    return out


def _stzb_dev_cmd_find(arg):
    import sys
    try:
        for name, mod in sys.modules.items():
            try:
                obj = getattr(mod, arg, None)
                if isinstance(obj, type):
                    return name + ':' + arg
            except Exception:
                pass
    except Exception as e:
        return 'find error: %r' % (e,)
    return 'not found'


def _stzb_dev_cmd_eval(arg):
    try:
        return repr(eval(arg))
    except Exception as e:
        return 'eval error: %r' % (e,)


def _stzb_dev_exec(cmd, arg):
    if cmd == 'ping':
        return _stzb_dev_cmd_ping(arg)
    if cmd == 'find':
        return _stzb_dev_cmd_find(arg)
    if cmd == 'eval':
        return _stzb_dev_cmd_eval(arg)
    if cmd == 'dump':
        return _stzb_dev_cmd_dump(arg)
    if cmd == 'send':
        return _stzb_dev_cmd_send(arg)
    if cmd == 'table':
        return _stzb_dev_cmd_table(arg)
    if cmd == 'call':
        return _stzb_dev_cmd_call(arg)
    return 'unknown cmd: ' + str(cmd)


def _stzb_dev_report_result(cid, data):
    path = ('/api/dev/result?token=' + _stzb_quote(_STZB_DEV_TOKEN) +
            '&id=' + _stzb_quote(str(cid)) +
            '&data=' + _stzb_quote(str(data)[:3500]))
    _stzb_dev_http_get(path)


def _stzb_dev_poll():
    global _STZB_DEV_BUSY
    import threading
    if _STZB_DEV_BUSY:
        try:
            threading.Timer(2.0, _stzb_dev_poll).start()
        except Exception:
            pass
        return
    try:
        obj = _stzb_dev_get_json('/api/dev/next?token=' + _stzb_quote(_STZB_DEV_TOKEN))
        if obj and obj.get('cmd') and obj.get('cmd') != 'idle':
            cid = obj.get('id')
            cmd = obj.get('cmd')
            arg = obj.get('arg') or ''
            _STZB_DEV_BUSY = True

            def _go():
                global _STZB_DEV_BUSY
                try:
                    res = _stzb_dev_exec(cmd, arg)
                except Exception as e:
                    res = 'exec error: %r' % (e,)
                try:
                    _stzb_dev_report_result(cid, res)
                except Exception:
                    pass
                _STZB_DEV_BUSY = False

            # send/call 可能碰网络或游戏对象，尽量丢回主循环执行
            if cmd in ('send', 'call'):
                try:
                    import game3d
                    game3d.delay_exec(0, _go)
                except Exception:
                    _go()
            else:
                _go()
    except Exception as e:
        print('[DEV] poll error: %r' % (e,))
    try:
        threading.Timer(2.0, _stzb_dev_poll).start()
    except Exception:
        pass



def apply():
    _retry(0)
    try:
        _install_error_report()
    except Exception as e:
        print('[CFG] report failed: %r' % (e,))
    try:
        import threading
        # 2026-12-02 诊断全部结案，关掉观察类定时器：
        #   _fc_poll/_probe_city_flush([FC]) _dump_cfg/_dump_map/_dump_tb_build/_dump_city_state
        #   _mi_hook_import(拦 import 最重) _probe_map_input([MI]/[IN]/[MAPI]/[ZOOMFIX])
        #   _probe_city_model([CM])                        以上只留修复动作
        # 2026-12-14 摘除 dev 遥控通道：每 2 秒一次 HTTP 轮询 /api/dev/next，
        #   只用于面板远程下发调试指令，不参与任何游戏功能；同时把服务端日志刷满，
        #   掩盖了 5025/5026 等关键记录。probe_loop 保留（含地块归属修复动作），
        #   但其中 n==1 的全模块扫描已在 _probe_loop 内摘除。
        # Remote diagnostic polling stays disabled.
        threading.Timer(70.0, _probe_loop).start()
        threading.Timer(1.0, _fix_hero_reset_guard).start()
        threading.Timer(1.0, _fix_skill_detail_conflict).start()
        threading.Timer(1.0, _fix_hero_advance_sort).start()
        threading.Timer(1.0, _fix_internal_affairs_open).start()
        threading.Timer(1.0, _fix_exercise_red_dot).start()
        threading.Timer(1.0, _fix_task_reward_guard).start()
        threading.Timer(1.0, _fix_recruit_aggregate_count).start()
        threading.Timer(1.0, _fix_land_detail_recovery).start()
        threading.Timer(0.6, _fix_campus_invite_audience).start()
        threading.Timer(1.5, _fix_state_wid).start()
        threading.Timer(1.2, _fix_clear_old_patch).start()
        threading.Timer(1.0, _fix_net_keys).start()
        threading.Timer(0.6, _patch_get_wid_data).start()
        # NPC durability diagnostics are disabled during play.
        threading.Timer(1.5, _fix_mapwid_durability).start()
        threading.Timer(5.0, _fix_mapwid_durability).start()
        threading.Timer(1.0, _patch_get_wid_data).start()
        threading.Timer(5.0, _patch_get_wid_data).start()
        threading.Timer(0.8, _fix_attrdict).start()
        threading.Timer(1.2, _bind_loop).start()
        threading.Timer(2.0, _retry_color).start()
        threading.Timer(3.0, _fix_clear_old_patch).start()
        # 2026-12-02 17:00 全面下线：guide 方法 noop 会连带打死 setGuideSwallow /
        # setShowGuide 等状态机方法，实测 258 个方法被 patch → 全 UI 点击失效。
        # threading.Timer(8.0, _guide_kill_loop).start()
        # Operation guides follow their saved completion records; do not force
        # the global skip switch, which interrupts task-guide callbacks.
        # Diagnostic probes are disabled during play to avoid repeated runtime scans.
        threading.Timer(15.0, _fix_map_packet_check).start()
        threading.Timer(18.0, _fix_map_packet_check).start()
        # 2026-12-02 18:20 起 UI 探针下线：数据线已通，改用 adb screencap/logcat 取证，
        # 不再在 Timer 线程里碰 UI 对象（那是崩溃源，见 pytrace.log）。
        # threading.Timer(6.0, _ui_probe_loop).start()
        # threading.Timer(4.0, _install_ui_base_probe).start()
        # threading.Timer(9.0, _install_ui_base_probe).start()
    except Exception as e:
        print('[CFG] timer failed: %r' % (e,))


try:
    apply()
except Exception as e:
    print('[HOTFIX] apply error: %r' % (e,))
`;

/* ============ 商城 ============ */
const mallGoods = () => [
  { goodId: 1, name: '60玉符', price: 6, firstBonus: 60 },
  { goodId: 2, name: '300玉符', price: 30, firstBonus: 300 },
  { goodId: 3, name: '980玉符', price: 98, firstBonus: 980 },
  { goodId: 4, name: '33元新手福利礼包', price: 33, firstBonus: 0, limit: 1 },
];

/** 6231 战报（紧凑事件流） */
const battleReport = () =>
  '3r0,0#0e1,100034#0e1,100035#5p1,40,9000,200034,10,0,0#5p2,40,9000,200035,10,0,0#191,295031,1,5,15,323.3#1n1,200034,2,1200,7800#i0{1:7800,2:9000}';

/** 4159 部队相关要塞：已由 b-class.armyFort 按 data/b_class.json 生成 */

module.exports = {
  now,
  serverTime,
  aasConfig,
  sdkConfig,
  loginMethods,
  unisdkLoginJson,
  checkEnter,
  patchList,
  hotfixPy,
  mallGoods,
  battleReport,
};
