# -*- coding: utf-8 -*-
# Chat render/tag probe v3: runtime chat_define constants, convertChatDataVo + get_item_tag on real wire packets.
import time as _c3_time
import threading as _c3_threading
import traceback as _c3_tb

_c3_done = [False]

_WIRE_TEXT = [
    17981014844530, 0, 0, 571317, "\u51af\u4e91\u957f", "{507}", 1798101484, 11, "\u4e0d\u60f3\u4e0a\u5b66",
    0, [None, []], 0, 1, 0, 0, "", 0, 0, "", 10078301, "0,0", "571317", 0, 0, "", 0, 0, 0, 0, "", 0, "", 0, 0, 0, 0,
    "", "", "", 0, "\u51af\u4e91\u957f", 8090052, 0, 0, 0, "", 0
]
_WIRE_HERO = __import__('json').loads(r'''[17981015545430, 0, 33, 571317, "冯云长", "武将分享", 1798101554, 11, "不想上学", 0, [[1139593891, 100028, 1, 0, 0, 0, 0, 0, "200028,1;", 0, 0, 0, 5, 1, "", "", "", 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -1, "", {"attack_base": 0, "defence_base": 0, "intel_base": 0, "speed_base": 0, "destroy_base": 0, "attack_grow": 0, "defence_grow": 0, "intel_grow": 0, "speed_grow": 0, "destroy_grow": 0}, 0, 199885, ""], [], [], [], [3], [], []], 0, 1, 0, 0, "", 0, 0, "", 10078301, "0,0", "571317", 0, 0, "", 0, 0, 0, 0, "", 0, "", 0, 0, 0, 0, "", "", "", 0, "冯云长", 8090052, 0, 0, 0, "", 0]''')


def _c3_report(text):
    stamp = int(_c3_time.time())
    step = 1500
    for i in range(0, len(text), step):
        try:
            _stzb_dev_report_result('chat3-%d-%d' % (stamp, i // step), text[i:i + step])
        except Exception:
            pass


def _c3_text():
    out = []
    try:
        import chat.chat_define as cd
        keys = [k for k in dir(cd) if ('SUBTYPE' in k or 'SUB_TYPE' in k or k.startswith('CHANNEL_ID_'))
                and isinstance(getattr(cd, k, None), (int, str))]
        for k in keys:
            out.append('DEF %s = %r' % (k, getattr(cd, k)))
        for fn in ('isShareInfo', 'isTextInfo', 'isServerPushInfo', 'convertSubTypeParam'):
            out.append('HASFN %s = %r' % (fn, hasattr(cd, fn)))
    except Exception as e:
        out.append('DEF_ERR=%r %s' % (e, _c3_tb.format_exc()[-500:]))
    try:
        from chat.chat_cell.chat_cell_tag import ChatCellTag
        attrs = {k: v for k, v in vars(ChatCellTag).items() if not k.startswith('__') and isinstance(v, (int, str, float, tuple))}
        out.append('ChatCellTag = %r' % (attrs,))
    except Exception as e:
        out.append('TAGCLS_ERR=%r' % (e,))
    try:
        import chat.chat_define as cd
        from chat.chat_cell.chat_cell_item_helper import ChatCellItemHelper
        for label, wire in (('TEXT', _WIRE_TEXT), ('HERO', _WIRE_HERO)):
            if not wire:
                continue
            try:
                vo = cd.convertChatDataVo(1, list(wire))
                fields = {}
                for k in ('channel_id', 'chat_id', 'subType', 'user_id', 'user_name', 'content', 'timestamp', 'param'):
                    try:
                        fields[k] = repr(getattr(vo, k, '<missing>'))[:200]
                    except Exception as e:
                        fields[k] = '<err %r>' % (e,)
                out.append('CONV_%s %s' % (label, repr(fields)[:560]))
                for ch in (1, 0):
                    try:
                        tag = ChatCellItemHelper.get_item_tag(vo, ch)
                        out.append('TAG_%s ch=%s -> %r' % (label, ch, tag))
                    except Exception as e:
                        out.append('TAG_%s ch=%s ERR %r' % (label, ch, e))
            except Exception as e:
                out.append('CONV_%s ERR %r %s' % (label, e, _c3_tb.format_exc()[-400:]))
    except Exception as e:
        out.append('CONV_ERR=%r %s' % (e, _c3_tb.format_exc()[-500:]))
    try:
        from chat.chat_data import ChatData
        cd = ChatData.getInstance()
        md = getattr(cd, 'm_msgDict', None) or {}
        out.append('MSG_KEYS=%r' % [(k, len(v) if hasattr(v, '__len__') else -1) for k, v in md.items()])
        n = 0
        for k, v in md.items():
            if not isinstance(v, list):
                continue
            for vo in v:
                n += 1
                if n > 60:
                    break
                try:
                    sub = getattr(vo, 'subType', None)
                    ch = getattr(vo, 'channel_id', None)
                    cid = getattr(vo, 'chat_id', None)
                    uid = getattr(vo, 'user_id', None)
                    content = getattr(vo, 'content', None)
                    tag = None
                    try:
                        from chat.chat_cell.chat_cell_item_helper import ChatCellItemHelper
                        tag = ChatCellItemHelper.get_item_tag(vo, 1)
                    except Exception as e:
                        tag = 'ERR %r' % (e,)
                    out.append('VO mkey=%r id=%r ch=%r sub=%r uid=%r tag=%r content=%r' % (k, cid, ch, sub, uid, tag, str(content)[:60]))
                    if sub == 33 and not _WIRE_HERO:
                        out.append('HERO_VO_FOUND=%r' % (cid,))
                except Exception as e:
                    out.append('VO_ERR=%r' % (e,))
    except Exception as e:
        out.append('CD_ERR=%r %s' % (e, _c3_tb.format_exc()[-600:]))
    return '\n'.join(out)


def _c3_scan(n):
    if _c3_done[0]:
        return
    try:
        text = _c3_text()
        ok = ('MSG_KEYS=' in text) and ('CD_ERR' not in text) and ('DEF CHANNEL_SUBTYPE_NORMAL' in text)
        if ok or n >= 4:
            _c3_done[0] = True
            _c3_report(text)
            return
    except Exception:
        pass
    if n < 4:
        try:
            _c3_threading.Timer(24.0, _c3_scan, args=(n + 1,)).start()
        except Exception:
            pass


try:
    _c3_threading.Timer(20.0, _c3_scan, args=(0,)).start()
except Exception:
    pass