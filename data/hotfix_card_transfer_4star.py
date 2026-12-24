# -*- coding: utf-8 -*-
# 招募界面「转化经验」范围下拉：官方要赛季>=3 才显示「4 星及以下」两行（8 行模式）。
# 本服为 S1，服务端已支持 301 报文 p8（4★ 转化开关）并把 s1 转化上限放开到 4★，
# 这里把 CardTechnicTransferUI.refresh_transfer_data 的结果强制为 8 行模式，
# 让「4 星及以下」（铜钱/玉符各一行）出现并可选择；请求参数走官方 getTransferParam
# 自动与 8 行一致（4 星行 p3=3），4★ 转化经验=48（与手动转化 4★ 档一致）。
def _stzb_transfer4_log(tag, detail):
    try:
        print('[STZB TRANSFER4] %s %s' % (tag, detail))
        _stzb_report('TRANSFER4.' + tag, detail)
    except Exception:
        pass


def _stzb_transfer4_install(attempt=0):
    try:
        from card_summon.card_technic_transfer_ui import CardTechnicTransferUI
        if getattr(CardTechnicTransferUI, '_stzb_transfer4_patched', False):
            return

        _orig_refresh = CardTechnicTransferUI.refresh_transfer_data

        def refresh_transfer_data(self):
            _orig_refresh(self)
            # 强制 8 行模式（官方 season>=3 布局：1/2/3/4 星及以下 × 铜钱/玉符）
            self._base_max_item_count = 8
            self._max_item_count = 8
            if not getattr(self, '_need_yufu_status', True):
                self._max_item_count = self._max_item_count // 2
            self._refresh_filter_btn_content()

        CardTechnicTransferUI.refresh_transfer_data = refresh_transfer_data
        CardTechnicTransferUI._stzb_transfer4_patched = True
        _stzb_transfer4_log('patched', 'CardTechnicTransferUI.refresh_transfer_data replaced')
    except Exception as error:
        if attempt < 60:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_transfer4_install(attempt + 1))
            except Exception:
                pass
        else:
            _stzb_transfer4_log('install_error', repr(error))


try:
    import game3d
    game3d.delay_exec(1.0, _stzb_transfer4_install)
except Exception as _stzb_transfer4_exc:
    _stzb_transfer4_log('schedule_error', repr(_stzb_transfer4_exc))
    try:
        _stzb_transfer4_install()
    except Exception as exc2:
        _stzb_transfer4_log('install_error', repr(exc2))
