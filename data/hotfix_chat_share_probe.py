# -*- coding: utf-8 -*-
# Chat rendering probe: parses a real world text wire packet with the client's
# own convertChatDataVo / get_item_tag and reports the resulting fields.
import time as _stzb_cp_time
import threading as _stzb_cp_threading
import traceback as _stzb_cp_traceback

_STZB_CP_WIRE = __import__('json').loads(r'''[17981014844530, 0, 0, 571317, "冯云长", "{507}", 1798101484, 11, "不想上学", 0, [null, []], 0, 1, 0, 0, "", 0, 0, "", 10078301, "0,0", "571317", 0, 0, "", 0, 0, 0, 0, "", 0, "", 0, 0, 0, 0, "", "", "", 0, "冯云长", 8090052, 0, 0, 0, "", 0]''')
_stzb_cp_done = [False]


def _stzb_cp_text():
    out = []
    try:
        from chat import chat_util
        from chat.chat_cell.chat_cell_item_helper import ChatCellItemHelper
    except Exception as e:
        return ['IMPORT_ERR=%r' % (e,)]
    try:
        out.append('WIRE_LEN=%d' % len(_STZB_CP_WIRE))
        out.append('WIRE=%s' % repr(_STZB_CP_WIRE)[:700])
        vo = chat_util.convertChatDataVo(1, list(_STZB_CP_WIRE))
        out.append('VO_TYPE=%s' % type(vo).__name__)
        for k in ('channel_id', 'chat_id', 'subType', 'user_id', 'user_name',
                  'content', 'timestamp', 'param', 'union_name', 'region_id',
                  'head_icon_id', 'head_frame_id', 'role_id', 'city_wid'):
            try:
                v = getattr(vo, k) if hasattr(vo, k) else '<missing>'
                out.append('VO.%s=%s' % (k, repr(v)[:260]))
            except Exception as e:
                out.append('VO.%s_ERR=%r' % (k, e))
        try:
            out.append('VO_ITEMS=%s' % repr(list(vo.items()))[:1100])
        except Exception:
            try:
                out.append('VO_DICT=%s' % repr(dict(vo))[:1100])
            except Exception as e:
                out.append('VO_DUMP_ERR=%r' % (e,))
        for ch in (1, 0, 28):
            try:
                tag = ChatCellItemHelper.get_item_tag(vo, ch)
                out.append('TAG(ch=%s)=%s' % (ch, repr(tag)))
            except Exception as e:
                out.append('TAG_ERR(ch=%s)=%r' % (ch, e))
    except Exception as e:
        out.append('CONVERT_ERR=%r' % (e,))
        out.append(_stzb_cp_traceback.format_exc()[-1200:])
    try:
        from chat.chat_data import ChatData
        cd = ChatData.getInstance()
        out.append('CD_DIR=%s' % repr([x for x in dir(cd) if not x.startswith('__')])[:700])
        for attr in ('m_msgDict', 'm_chatDict', 'm_msgList', 'm_channelCache', 'm_cache'):
            try:
                v = getattr(cd, attr)
            except Exception:
                continue
            out.append('%s type=%s len=%s' % (attr, type(v).__name__, len(v) if hasattr(v, '__len__') else '?'))
            try:
                if isinstance(v, dict):
                    ks = list(v.keys())[:10]
                    out.append('  keys=%r' % (ks,))
                    for k in ks[:4]:
                        vv = v[k]
                        out.append('  [%r] %s len=%s repr=%s' % (
                            k, type(vv).__name__, len(vv) if hasattr(vv, '__len__') else '?',
                            repr(vv)[:320]))
                elif isinstance(v, list):
                    out.append('  head=%s' % repr(v[:2])[:380])
            except Exception as e:
                out.append('  insp_err=%r' % (e,))
    except Exception as e:
        out.append('CD_ERR=%r' % (e,))
    return out


def _stzb_cp_scan(n):
    if _stzb_cp_done[0]:
        return
    try:
        lines = _stzb_cp_text()
        text = '\n'.join(lines)
        if 'VO.subType' in text and 'CD_ERR' not in text:
            _stzb_cp_done[0] = True
        stamp = int(_stzb_cp_time.time())
        step = 1500
        for i in range(0, len(text), step):
            try:
                _stzb_dev_report_result('chatprobe-%d-%d' % (stamp, i // step), text[i:i + step])
            except Exception:
                pass
    except Exception:
        pass
    if n < 3 and not _stzb_cp_done[0]:
        try:
            _stzb_cp_threading.Timer(22.0, _stzb_cp_scan, args=(n + 1,)).start()
        except Exception:
            pass


try:
    _stzb_cp_threading.Timer(16.0, _stzb_cp_scan, args=(0,)).start()
except Exception:
    pass
