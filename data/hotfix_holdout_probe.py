# 坚守协议诊断，只记录命令名称、编号和参数形状。
def _stzb_holdout_probe(attempt=0):
    try:
        import sys
        from network.net_command_def import NetCommandDef
        from core_framework.network.net_mgr import NetMgr
        names = {}
        terms = ('GUARD_PREPARE', 'GUARD_CANCEL', 'GUARD_BOOKING')
        for name, value in vars(NetCommandDef).items():
            try:
                if isinstance(value, (int, long)):
                    names.setdefault(value, []).append(name)
            except NameError:
                if isinstance(value, int):
                    names.setdefault(value, []).append(name)
        matches = sorted((name, number) for number, group in names.items()
                         for name in group if any(t in name for t in terms))
        if not getattr(NetMgr, '_stzb_holdout_probe', False):
            original = NetMgr.send
            def shape(value, depth=0):
                if depth > 2:
                    return '...'
                if isinstance(value, (list, tuple)):
                    return [shape(v, depth + 1) for v in value[:12]]
                if isinstance(value, dict):
                    return {'type': 'dict', 'size': len(value)}
                if isinstance(value, int):
                    return value if 0 <= value < 10000 else '<number>'
                return '<%s>' % type(value).__name__
            def send(self, cmd, data, *args, **kwargs):
                try:
                    frame = sys._getframe(1)
                    for unused in range(14):
                        if frame is None:
                            break
                        module = str(frame.f_globals.get('__name__', ''))
                        if any(term in module.lower() for term in
                               ('role_forces_guard', 'holdout')):
                            _stzb_report('HOLDOUT_SEND', '%s(%s) %s.%s %r' %
                                (','.join(names.get(cmd, [])), cmd, module,
                                 frame.f_code.co_name, shape(data)))
                            break
                        frame = frame.f_back
                except Exception:
                    pass
                return original(self, cmd, data, *args, **kwargs)
            NetMgr.send = send
            NetMgr._stzb_holdout_probe = True
        for i in range(0, len(matches), 30):
            _stzb_report('HOLDOUT_PROTO', ' | '.join('%s=%s' % item for item in matches[i:i+30]))
        _stzb_report('HOLDOUT_BOOT', 'probe ready')
    except Exception as error:
        print('[HOLDOUT] probe unavailable %r' % (error,))
        if attempt < 48:
            _stzb_holdout_timer(5.0, _stzb_holdout_probe, (attempt + 1,))

_stzb_holdout_seen = set()

def _stzb_holdout_ui_probe(attempt=0):
    try:
        import sys, threading
        from network.net_command_def import NetCommandDef
        commands = vars(NetCommandDef)
        rows = []
        for module_name, module in list(sys.modules.items()):
            if not module or not any(term in module_name.lower() for term in
                                     ('role_forces_guard', 'holdout')):
                continue
            if module_name in _stzb_holdout_seen:
                continue
            _stzb_holdout_seen.add(module_name)
            for class_name, cls in list(vars(module).items()):
                if not isinstance(cls, type) or getattr(cls, '__module__', '') != module_name:
                    continue
                for name, member in list(vars(cls).items()):
                    fn = getattr(member, '__func__', getattr(member, 'im_func', member))
                    code = getattr(fn, '__code__', getattr(fn, 'func_code', None))
                    if not code:
                        continue
                    refs = ['%s=%s' % (key, commands[key]) for key in code.co_names
                            if key in commands and isinstance(commands[key], int)]
                    if refs or any(word in name.lower() for word in
                                   ('hold', 'keep', 'defend', 'protect', 'strategy', 'war')):
                        rows.append('%s.%s.%s [%s]' % (module_name, class_name, name, ','.join(refs)))
        for i in range(0, len(rows), 12):
            _stzb_report('HOLDOUT_UI', ' | '.join(rows[i:i+12]))
    except Exception as error:
        print('[HOLDOUT] UI probe unavailable %r' % (error,))
    if attempt < 120:
        _stzb_holdout_timer(2.0, _stzb_holdout_ui_probe, (attempt + 1,))

def _stzb_holdout_timer(delay, fn, args=()):
    import threading
    timer = threading.Timer(delay, fn, args=args)
    timer.daemon = True
    timer.start()

try:
    _stzb_holdout_timer(2.0, _stzb_holdout_probe)
    _stzb_holdout_timer(3.0, _stzb_holdout_ui_probe)
except Exception:
    pass
