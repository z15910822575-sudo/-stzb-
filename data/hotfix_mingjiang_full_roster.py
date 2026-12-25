# -*- coding: utf-8 -*-
# 名将卡包（1902 东吴 / 1903 魏晋 / 1904 汉蜀 / 1905 群雄）武将预览补齐。
# 客户端 tb_cfg_card_prob 只带 2022 初始阵容，名将卡包「武将」总览只显示 29/34/37/32；
# 服务端抽卡池已合入天下 EX 卡包（901-907）武将，这里让 CfgData.getCardPacketContent
# 对 1902-1905 返回与服务端 data/card_pack.json 一致的完整名单，其余卡包保持原样。
_STZB_MINGJIANG_FULL_ROSTER = {
    1902: [
        100030, 100031, 100032, 100033, 100034, 100035, 100036, 100086, 100089, 100090, 100094, 100095,
        100156, 100157, 100162, 100163, 100241, 100245, 100439, 100522, 100589, 100654, 100687, 100700,
        100750, 100751, 100752, 100753, 100754, 100088, 100450, 100092, 100619, 100671, 100741, 100243,
        100426, 100616, 100424, 100574, 100641, 100087, 100091, 100159, 100783,
    ],
    1903: [
        100023, 100024, 100026, 100029, 100078, 100085, 100148, 100150, 100228, 100310, 100435, 100603,
        100618, 100672, 100685, 100699, 100701, 100703, 100710, 100711, 100712, 100713, 100714, 100716,
        100717, 100719, 100721, 100722, 100723, 100724, 100749, 100760, 100763, 100764, 100796, 100655,
        100769, 100025, 100027, 100077, 100081, 100147, 100475, 100748, 100079, 100145, 100146, 100421,
        100449, 100472, 100643, 100644, 100707, 100076, 100084, 100149, 100585, 100702, 100706, 100704,
        100705,
    ],
    1904: [
        100003, 100004, 100006, 100007, 100016, 100017, 100019, 100022, 100037, 100038, 100042, 100043,
        100044, 100045, 100065, 100067, 100068, 100074, 100101, 100129, 100134, 100140, 100354, 100358,
        100442, 100486, 100570, 100582, 100649, 100694, 100695, 100696, 100697, 100744, 100745, 100767,
        100768, 100039, 100040, 100285, 100553, 100805, 100001, 100005, 100041, 100102, 100355, 100378,
        100414, 100526, 100693, 100746, 100747, 100804, 100021, 100064, 100066, 100069, 100471, 100765,
        100766, 100063, 100072, 100137, 100331, 100398, 100803, 100020, 100642, 100136, 100139, 100326,
        100379, 100451, 100615, 100793, 100329, 100334, 100524, 100689,
    ],
    1905: [
        100008, 100009, 100013, 100015, 100049, 100050, 100053, 100059, 100110, 100115, 100116, 100126,
        100131, 100271, 100337, 100430, 100474, 100494, 100557, 100562, 100592, 100634, 100636, 100637,
        100638, 100639, 100640, 100677, 100756, 100758, 100759, 100772, 100051, 100052, 100054, 100062,
        100111, 100340, 100487, 100586, 100785, 100443, 100047, 100058, 100757, 100790, 100046, 100048,
        100265, 100269, 100771, 100057, 100113, 100119, 100351, 100755, 100811, 100338, 100620, 100635,
        100670, 100761, 100452, 100489, 100490, 100491, 100492, 100493,
    ],
}


def _stzb_mingjiang_full_install(attempt=0):
    import sys
    mod = sys.modules.get('db_data.cfg_data')
    cfg = getattr(mod, 'CfgData', None) if mod else None
    original = getattr(cfg, 'getCardPacketContent', None) if cfg else None
    if cfg is None or not callable(original):
        if attempt < 240:
            import threading
            threading.Timer(0.25, _stzb_mingjiang_full_install, args=(attempt + 1,)).start()
        return
    if getattr(cfg, '_stzb_mingjiang_full_roster_patch', False):
        return

    def get_card_packet_content(packet_id, *args, **kwargs):
        try:
            full = _STZB_MINGJIANG_FULL_ROSTER.get(int(packet_id))
        except Exception:
            full = None
        if full is not None:
            return list(full)
        return original(packet_id, *args, **kwargs)

    get_card_packet_content._stzb_mingjiang_full_roster = True
    cfg.getCardPacketContent = staticmethod(get_card_packet_content)
    cfg._stzb_mingjiang_full_roster_patch = True
    try:
        content = getattr(cfg, '_s_cardPacketContent', None)
        if isinstance(content, dict):
            for pid, heroes in _STZB_MINGJIANG_FULL_ROSTER.items():
                content[pid] = list(heroes)
    except Exception:
        pass
    print('[MINGJIANG] full roster installed for card packet overview')


try:
    _stzb_mingjiang_full_install()
except Exception as exc:
    print('[MINGJIANG] full roster install failed', repr(exc))
