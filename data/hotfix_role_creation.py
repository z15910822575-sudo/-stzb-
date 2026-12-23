# -*- coding: utf-8 -*-
# 普通新角色选州展示使用客户端自带的地图缩放动作。
def _stzb_install_role_creation(attempt=0):
    try:
        import cc
        from create_role_ui.select_born_region_ui import SelectBornRegionUI
        from create_role_ui.create_role_data import CreateRoleData
        if getattr(SelectBornRegionUI, '_stzb_role_creation', False):
            return
        old_show = SelectBornRegionUI.onShow
        def on_show(self, *args, **kwargs):
            result = old_show(self, *args, **kwargs)
            try:
                data = self.m_createRoleData
                if (data.createRoleType == CreateRoleData.CREATE_ROLE_TYPE_NEW_ROLE
                    and not getattr(self, 'm_skipS1ShowEffect', False)
                    and not getattr(self, 'm_isInAnimation', False)
                    and not getattr(self, '_stzb_birth_zoom_shown', False)):
                    self._stzb_birth_zoom_shown = True
                    self.playMapZoomInZoomOutAnim(True)
                    def finish():
                        try:
                            if not getattr(self, 'm_isInAnimation', False):
                                self.playMapZoomInZoomOutAnim(False)
                        except Exception:
                            pass
                    self.widgetRoot.runAction(cc.Sequence.create(
                        cc.DelayTime.create(1.2), cc.CallFunc.create(finish)))
            except Exception:
                pass
            return result
        old_select = SelectBornRegionUI.selectState
        def select_state(self, *args, **kwargs):
            result = old_select(self, *args, **kwargs)
            try:
                if (self.m_createRoleData.createRoleType == CreateRoleData.CREATE_ROLE_TYPE_NEW_ROLE
                    and not self.m_isInAnimation):
                    self.m_bornRegionDetailView.show()
            except Exception:
                pass
            return result
        SelectBornRegionUI.onShow = on_show
        SelectBornRegionUI.selectState = select_state
        SelectBornRegionUI._stzb_role_creation = True
    except Exception:
        if attempt < 120:
            import threading
            timer = threading.Timer(2.0, _stzb_install_role_creation, (attempt + 1,))
            timer.daemon = True
            timer.start()
try:
    import threading
    _stzb_role_timer = threading.Timer(2.0, _stzb_install_role_creation)
    _stzb_role_timer.daemon = True
    _stzb_role_timer.start()
except Exception:
    pass
