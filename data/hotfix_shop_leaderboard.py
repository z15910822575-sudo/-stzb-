# -*- coding: utf-8 -*-
# 商店排行榜。每日与赛季数据由服务端按区服返回。
def _stzb_shop_rank_install(attempt=0):
    try:
        import cc
        import ccui
        Button = ccui.Button
        from role_forces.role_forces_market_ui import RoleForcesMarketUI
        from core_framework.network.net_mgr import NetMgr
        from network.net_command_def import NetCommandDef
        if getattr(RoleForcesMarketUI, '_stzb_shop_rank_installed', False):
            return

        def button(parent, label, x, y, w, h, action, font=24):
            b = Button.create()
            b.setTitleText(label)
            b.setTitleFontSize(font)
            b.setContentSize(cc.Size(w, h))
            b.setPosition(cc.Vec2(x, y))
            def touch(sender, event):
                if event == 2:
                    action()
            b.addTouchEventListener(touch)
            parent.addChild(b, 10)
            return b

        def label(parent, value, x, y, size):
            node = cc.Label.createWithSystemFont(str(value), 'Arial', size)
            node.setPosition(cc.Vec2(x, y))
            parent.addChild(node, 5)
            return node

        def open_rank(self):
            root = self.widgetContent
            old = getattr(self, '_stzb_rank_panel', None)
            if old:
                old.removeFromParent()
            size = root.getContentSize()
            w, h = size.width, size.height
            panel = cc.LayerColor.create(cc.c4b(22, 27, 32, 250), int(w * .86), int(h * .82))
            panel.setPosition(cc.Vec2(w * .07, h * .09))
            root.addChild(panel, 1000)
            self._stzb_rank_panel = panel
            pw, ph = w * .86, h * .82
            state = {'metric': 0, 'period': 0, 'serial': 0, 'items': [], 'page': 0, 'rows': [], 'me': None}
            names = [u'势力值', u'武勋', u'攻城次数', u'翻地数量']
            def close():
                if getattr(self, '_stzb_rank_panel', None) is panel:
                    self._stzb_rank_panel = None
                panel.removeFromParent()
            def clear():
                for item in state['items']:
                    item.removeFromParent()
                state['items'] = []
            def find_payload(packet, kind, depth=0):
                if depth > 3 or not isinstance(packet, (list, tuple)):
                    return None
                if len(packet) >= 5 and packet[0] == kind and isinstance(packet[4], (list, tuple)):
                    return packet
                for item in packet:
                    if isinstance(item, (list, tuple)):
                        result = find_payload(item, kind, depth + 1)
                        if result is not None:
                            return result
                return None
            def draw_rows():
                clear()
                rows = state['rows']
                if not rows:
                    state['items'].append(label(panel, u'暂无上榜数据', pw / 2, ph * .48, 24))
                start = state['page'] * 10
                for i, entry in enumerate(rows[start:start + 10]):
                    row = entry[1]
                    if not isinstance(row, dict):
                        continue
                    text = u'%s    %s    %s' % (row.get('rank', start + i + 1), row.get('name', u'无名'), row.get('value', 0))
                    state['items'].append(label(panel, text, pw / 2, ph * (.67 - i * .055), 21))
                me = state['me']
                if isinstance(me, dict):
                    rank = me.get('rank')
                    own = u'我的排名 %s    成绩 %s' % (rank if rank else u'未上榜', me.get('value', 0))
                    state['items'].append(label(panel, own, pw / 2, ph * .115, 19))
            def change_page(delta):
                last = max(0, (len(state['rows']) - 1) // 10)
                state['page'] = max(0, min(last, state['page'] + delta))
                draw_rows()
            def refresh():
                clear()
                state['page'], state['rows'], state['me'] = 0, [], None
                state['serial'] += 1
                serial = state['serial']
                kind = 201 + state['period'] * 4 + state['metric']
                def response(packet, *args, **kwargs):
                    try:
                        if serial != state['serial'] or getattr(self, '_stzb_rank_panel', None) is not panel:
                            return
                        data = find_payload(packet, kind)
                        if data is None:
                            return
                        state['rows'] = data[4]
                        state['me'] = data[2]
                        draw_rows()
                    except Exception as error:
                        print('[SHOPRANK] response %r' % error)
                state['items'].append(label(panel, u'正在加载', pw / 2, ph * .48, 22))
                try:
                    NetMgr.getInstance().send(NetCommandDef.RANK_LIST, [0, 300, kind], netCallback=response)
                except Exception as error:
                    print('[SHOPRANK] request %r' % error)
            def select_metric(index):
                state['metric'] = index
                refresh()
            def select_period(index):
                state['period'] = index
                refresh()
            label(panel, u'排行榜', pw / 2, ph * .94, 30)
            button(panel, u'关闭', pw * .91, ph * .94, pw * .15, ph * .09, close, 20)
            for i, name in enumerate(names):
                button(panel, name, pw * (.14 + i * .24), ph * .84, pw * .23, ph * .09,
                       lambda index=i: select_metric(index), 22)
            button(panel, u'每日', pw * .34, ph * .76, pw * .22, ph * .07, lambda: select_period(0), 20)
            button(panel, u'赛季', pw * .66, ph * .76, pw * .22, ph * .07, lambda: select_period(1), 20)
            label(panel, u'每日前三虎符 10万 / 8万 / 5万，次日邮件发放', pw / 2, ph * .045, 19)
            button(panel, u'上一页', pw * .15, ph * .115, pw * .20, ph * .07, lambda: change_page(-1), 18)
            button(panel, u'下一页', pw * .85, ph * .115, pw * .20, ph * .07, lambda: change_page(1), 18)
            refresh()

        original = RoleForcesMarketUI.onShow
        def on_show(self, *args, **kwargs):
            result = original(self, *args, **kwargs)
            try:
                old = getattr(self, '_stzb_rank_entry', None)
                if old:
                    old.removeFromParent()
                root = self.widgetContent
                size = root.getContentSize()
                self._stzb_rank_entry = button(root, u'排行榜', size.width * .78, size.height * .94,
                    145, 48, lambda: open_rank(self), 24)
            except Exception as error:
                print('[SHOPRANK] entry %r' % error)
            return result
        RoleForcesMarketUI.onShow = on_show
        RoleForcesMarketUI._stzb_shop_rank_installed = True
        print('[SHOPRANK] installed')
    except Exception as error:
        if attempt in (0, 5, 30, 120):
            print('[SHOPRANK] install attempt %s: %r' % (attempt, error))
        if attempt < 120:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_shop_rank_install(attempt + 1))
            except Exception as retry_error:
                print('[SHOPRANK] retry failed: %r' % retry_error)

try:
    import game3d
    game3d.delay_exec(1.0, _stzb_shop_rank_install)
    print('[SHOPRANK] bootstrap scheduled')
except Exception as error:
    print('[SHOPRANK] bootstrap failed: %r' % error)
