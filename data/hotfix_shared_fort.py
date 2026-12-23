# 标记共享要塞请求，保留客户端原生命令号供回调匹配。
def _stzb_shared_fort_install(attempt=0):
    try:
        from network.net_command_def import NetCommandDef
        from core_framework.network.net_mgr import NetMgr
        names = ('QUERY_SHARE_FORT_ARMY_INFO', 'QUERY_SHARE_FORT_ARMY_DETAIL',
                 'QUERY_SHARE_FORT_ARMY_COUNT_INFO', 'CHANGE_SHARE_FORT_POS',
                 'REMOVE_SHARE_FORT_ARMY', 'CHANGE_FORT_SHARE', 'CANCEL_CHANGE_FORT_SHARE',
                 'CHANGE_FORT_SHARE_WHEN_BUILD_FINISH', 'CHANGE_FORT_SHARE_WHEN_CONQUER_BUILD')
        commands = {}
        for name in names:
            cmd = getattr(NetCommandDef, name, None)
            if isinstance(cmd, int):
                commands[cmd] = name
        if not commands:
            raise RuntimeError('shared fort commands unavailable')
        from army.army_other_data import ArmyOtherData
        if getattr(NetMgr, '_stzb_shared_fort_installed', False):
            return
        original = NetMgr.send
        def send(self, cmd, data, *args, **kwargs):
            if cmd in commands and isinstance(data, (list, tuple)):
                data = list(data) + ['__stzb_share_fort_v1__', commands[cmd]]
            return original(self, cmd, data, *args, **kwargs)
        NetMgr.send = send
        NetMgr._stzb_shared_fort_installed = True
        if not getattr(ArmyOtherData, '_stzb_shared_detail_installed', False):
            parse = ArmyOtherData._pareseArmyDetailInfo
            attr_type = parse.__globals__.get('AttrDict')
            if attr_type:
                def parse_detail(self, packet):
                    if isinstance(packet, list) and len(packet) > 11 and packet[11] == '__stzb_share_detail_v1__':
                        def as_attr(row):
                            obj = attr_type()
                            for key, value in row.items():
                                setattr(obj, key, value)
                            return obj
                        packet[2] = [as_attr(row) for row in packet[2]]
                        packet[3] = as_attr(packet[3])
                    return parse(self, packet)
                ArmyOtherData._pareseArmyDetailInfo = parse_detail
            ArmyOtherData._stzb_shared_detail_installed = True
    except Exception:
        if attempt < 120:
            import threading
            timer = threading.Timer(2.0, _stzb_shared_fort_install, (attempt + 1,))
            timer.daemon = True
            timer.start()

try:
    import threading
    _stzb_shared_fort_timer = threading.Timer(2.0, _stzb_shared_fort_install)
    _stzb_shared_fort_timer.daemon = True
    _stzb_shared_fort_timer.start()
except Exception:
    pass
