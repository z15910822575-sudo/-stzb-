# Read-only, one-shot inventory protocol discovery.
def _stzb_gear_protocol_probe(attempt=0):
    import threading
    try:
        from network.net_command_def import NetCommandDef
        rows = sorted((k, v) for k, v in vars(NetCommandDef).items()
                      if isinstance(v, int) and
                      (k.startswith(('GEAR_', 'RESET_GEAR', 'GET_GEAR', 'WARFARE_SELECT_GEAR', 'REFRESH_GEAR'))))
        if not rows:
            raise RuntimeError('not ready')
        for i in range(0, len(rows), 12):
            _stzb_report('GEAR_PROTOCOL', ','.join('%s=%s' % pair for pair in rows[i:i+12]))
        return
    except Exception:
        pass
    if attempt < 120:
        timer = threading.Timer(1.0, _stzb_gear_protocol_probe, (attempt+1,))
        timer.daemon = True
        timer.start()

try:
    import threading
    _stzb_gear_probe_timer = threading.Timer(2.0, _stzb_gear_protocol_probe)
    _stzb_gear_probe_timer.daemon = True
    _stzb_gear_probe_timer.start()
except Exception:
    pass
