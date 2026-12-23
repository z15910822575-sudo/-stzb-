# Keep a player-visible settlement entry on the world map after a season result exists.
import json as _stzb_settlement_json
import threading as _stzb_settlement_threading

_STZB_SETTLEMENT_VIEW_ID = 2147000002
_STZB_SETTLEMENT_BUTTON_STATE = {'button': None, 'panel': None, 'root': None, 'queued': False}


def _stzb_settlement_view():
    try:
        from db_data.db_data_change import AllTableData
        row = AllTableData.sys_user_config.get(_STZB_SETTLEMENT_VIEW_ID)
        if not row:
            return None
        value = _stzb_settlement_json.loads(str(row.str_val or ''))
        return value if isinstance(value, dict) and value.get('key') else None
    except Exception:
        return None


def _stzb_settlement_remove(node):
    if node:
        try:
            node.removeFromParent()
        except Exception:
            pass


def _stzb_settlement_close_panel():
    state = _STZB_SETTLEMENT_BUTTON_STATE
    _stzb_settlement_remove(state.get('panel'))
    state['panel'] = None


def _stzb_settlement_open_panel():
    state = _STZB_SETTLEMENT_BUTTON_STATE
    view = _stzb_settlement_view()
    if not view:
        return
    try:
        import cc
        import ccui
        root = cc.Director.getInstance().getRunningScene()
        if not root:
            return
        _stzb_settlement_close_panel()
        size = cc.Director.getInstance().getWinSize()
        width, height = size.width * .88, size.height * .72
        panel = cc.LayerColor.create(cc.c4b(15, 21, 26, 248), int(width), int(height))
        panel.setPosition(cc.Vec2(size.width * .06, size.height * .14))
        root.addChild(panel, 30000)
        state['panel'], state['root'] = panel, root

        def label(text, x, y, font_size=22, color=None):
            item = cc.Label.createWithSystemFont(str(text), 'Arial', font_size)
            item.setPosition(cc.Vec2(x, y))
            if color is not None:
                item.setColor(color)
            panel.addChild(item, 2)
            return item

        def button(text, x, y, action, button_width=150):
            item = ccui.Button.create()
            item.setTitleText(text)
            item.setTitleFontSize(22)
            item.setContentSize(cc.Size(button_width, 48))
            item.setPosition(cc.Vec2(x, y))
            def touch(_sender, event):
                if event == 2:
                    action()
            item.addTouchEventListener(touch)
            panel.addChild(item, 3)
            return item

        result = view
        rank = result.get('rank') or u'乱世'
        source = u'%s  %s' % (result.get('sourceName') or u'赛季结算',
                              str(result.get('season') or '').upper())
        target = result.get('target') or {}
        targets = target.get('servers') or []
        target_text = u'、'.join([u'%s%s' % ((str(x.get('id')) + u' · ') if x.get('id') else u'',
                                             x.get('name') or u'区服') for x in targets])
        if target.get('status') == 'assigned':
            target_text = u'已分配：' + target_text
        elif target_text:
            target_text = u'计划目标：' + target_text
        else:
            target_text = u'尚未完成分服'
        reward_names = {5: u'铜钱', 98: u'虎符', 99: u'玉符'}
        reward_rows = result.get('reward') or []
        reward_text = u'、'.join([u'%s × %s' % (reward_names.get(int(row[0]), u'道具'),
                                                 format(int(row[1]), ','))
                                  for row in reward_rows if isinstance(row, (list, tuple)) and len(row) == 2])
        if not result.get('eligible'):
            reward_text = u'未达到本赛季奖励领取条件'
        elif not reward_text:
            reward_text = u'无额外资源奖励'
        pack_text = u'、'.join([str(row.get('name') or u'赛季卡包') for row in result.get('packs') or []])
        if not pack_text:
            pack_text = u'无赛季卡包资格'
        outcome = rank if result.get('eligible') else u'未达奖励资格'
        lines = [source, u'结算结果：' + outcome]
        if result.get('unionName'):
            lines.append(u'同盟：' + str(result.get('unionName')))
        if result.get('renownLevel'):
            lines.append(u'名望等级：' + str(result.get('renownLevel')))
        lines.extend([target_text, u'结算奖励：' + reward_text, u'赛季卡包：' + pack_text])
        if result.get('delivery') == 's2':
            lines.append(u'奖励将在目标赛季区服开放后登录领取')
        elif result.get('status') != 'completed':
            lines.append(u'结算奖励正在处理')
        else:
            lines.append(u'奖励已按结算流程处理')
        label(u'赛季结算', width * .5, height * .92, 30, cc.c3b(238, 207, 145))
        line_y = height * .79
        step = min(42, height * .085)
        for text in lines[:8]:
            label(text, width * .47, line_y, 21)
            line_y -= step
        button(u'关闭', width * .5, height * .08, _stzb_settlement_close_panel, 130)
    except Exception as error:
        print('[SEASON_RESULT] panel failed %r' % (error,))
        _stzb_settlement_close_panel()


def _stzb_settlement_refresh_button():
    state = _STZB_SETTLEMENT_BUTTON_STATE
    view = _stzb_settlement_view()
    try:
        import cc
        import ccui
        root = cc.Director.getInstance().getRunningScene()
        if not root:
            return
        old = state.get('button')
        if old:
            _stzb_settlement_remove(old)
            state['button'] = None
        if not view:
            return
        size = cc.Director.getInstance().getWinSize()
        button = ccui.Button.create()
        button.setTitleText(u'赛季结算')
        button.setTitleFontSize(22)
        button.setContentSize(cc.Size(150, 48))
        button.setPosition(cc.Vec2(size.width * .78, size.height * .40))
        def touch(_sender, event):
            if event == 2:
                _stzb_settlement_open_panel()
        button.addTouchEventListener(touch)
        root.addChild(button, 25000)
        state['button'], state['root'] = button, root
    except Exception as error:
        print('[SEASON_RESULT] button unavailable %r' % (error,))


def _stzb_settlement_schedule(delay=1.0):
    state = _STZB_SETTLEMENT_BUTTON_STATE
    if state['queued']:
        return
    state['queued'] = True
    def run():
        state['queued'] = False
        _stzb_settlement_refresh_button()
    try:
        import game3d
        game3d.delay_exec(delay, run)
    except Exception:
        state['queued'] = False


def _stzb_settlement_install(attempt=0):
    try:
        import sys
        import game3d
        module = sys.modules.get('main.main_scene')
        scene_cls = getattr(module, 'MainScene', None) if module else None
        if scene_cls is None:
            if attempt < 720:
                game3d.delay_exec(5.0, lambda: _stzb_settlement_install(attempt + 1))
            return
        if not getattr(scene_cls, '_stzb_settlement_button_hook', False):
            original = scene_cls._finalNotification
            original_exit = scene_cls._exitMainScene
            def entered(self, *args, **kwargs):
                result = original(self, *args, **kwargs)
                _stzb_settlement_schedule(1.5)
                return result
            def exited(self, *args, **kwargs):
                _stzb_settlement_close_panel()
                _stzb_settlement_remove(_STZB_SETTLEMENT_BUTTON_STATE.get('button'))
                _STZB_SETTLEMENT_BUTTON_STATE['button'] = None
                return original_exit(self, *args, **kwargs)
            scene_cls._finalNotification = entered
            scene_cls._exitMainScene = exited
            scene_cls._stzb_settlement_button_hook = True
        if not _STZB_SETTLEMENT_BUTTON_STATE.get('network_hook'):
            try:
                from core_framework.network.net_observer import NetObserver
                original_post = NetObserver.post
                def post(self, cid, msg, *args, **kwargs):
                    try:
                        return original_post(self, cid, msg, *args, **kwargs)
                    finally:
                        if cid in (90005, 5026, 5028):
                            _stzb_settlement_schedule(1.0)
                NetObserver.post = post
                _STZB_SETTLEMENT_BUTTON_STATE['network_hook'] = True
            except Exception:
                pass
        try:
            scene = scene_cls.getInstance()
            if scene.isInScene():
                _stzb_settlement_schedule(1.0)
        except Exception:
            pass
        print('[SEASON_RESULT] map entry installed')
    except Exception as error:
        if attempt in (0, 5, 30, 120):
            print('[SEASON_RESULT] install attempt %s %r' % (attempt, error))
        if attempt < 120:
            timer = _stzb_settlement_threading.Timer(2.0, _stzb_settlement_install, (attempt + 1,))
            timer.daemon = True
            timer.start()


try:
    _stzb_settlement_timer = _stzb_settlement_threading.Timer(0.2, _stzb_settlement_install)
    _stzb_settlement_timer.daemon = True
    _stzb_settlement_timer.start()
except Exception:
    pass
