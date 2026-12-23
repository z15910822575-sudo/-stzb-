# Preserve native command numbers so their existing callbacks receive the reply.
def _stzb_provisions_install(attempt=0):
    try:
        from network.net_command_def import NetCommandDef
        from core_framework.network.net_mgr import NetMgr
        if getattr(NetMgr, '_stzb_provisions_installed', False):
            return
        commands = {
            NetCommandDef.RESOURCE_MU_BING: 'recruit',
            NetCommandDef.RESOURCE_SHI_CANG: 'warehouse',
        }
        original = NetMgr.send
        def send(self, cmd, data=None, *args, **kwargs):
            action = commands.get(cmd)
            if action:
                if action == 'recruit':
                    if isinstance(data, (list, tuple)):
                        data = data[0] if data else 0
                    data = [data, '__stzb_provisions_v1__', action]
                else:
                    data = ['__stzb_provisions_v1__', action]
            return original(self, cmd, data, *args, **kwargs)
        NetMgr.send = send
        NetMgr._stzb_provisions_installed = True
    except Exception:
        if attempt < 120:
            import threading
            timer = threading.Timer(2.0, _stzb_provisions_install, (attempt + 1,))
            timer.daemon = True
            timer.start()
try:
    import threading
    _stzb_provisions_timer = threading.Timer(2.0, _stzb_provisions_install)
    _stzb_provisions_timer.daemon = True
    _stzb_provisions_timer.start()
except Exception:
    pass
