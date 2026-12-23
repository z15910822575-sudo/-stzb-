
# One-shot diagnostics for the selected land tooltip. No player names or IDs.
_stzb_land_probe_done = [False]

def _stzb_land_probe_dump(fields):
    try:
        import sys, threading
        try:
            import dis
        except Exception:
            dis = None
        rows = []
        for modname, mod in list(sys.modules.items()):
            if not mod or not modname.startswith('land_tips_com.'):
                continue
            for cname, cls in list(vars(mod).items()):
                if not isinstance(cls, type) or getattr(cls, '__module__', '') != modname:
                    continue
                for name, member in list(vars(cls).items()):
                    fn = getattr(member, '__func__', getattr(member, 'im_func', member))
                    code = getattr(fn, '__code__', getattr(fn, 'func_code', None))
                    if not code:
                        continue
                    names = getattr(code, 'co_names', ())
                    consts = getattr(code, 'co_consts', ())
                    relevant = any('durab' in str(n).lower() for n in names) or any(
                        isinstance(v, str) and '?' in v for v in consts)
                    if not relevant and not (cname == 'LandDetailInfoPanelNew' and name == 'refreshView'):
                        continue
                    label = '%s.%s.%s' % (modname, cname, name)
                    detail = 'names=%r' % (names,)
                    if dis and relevant:
                        try:
                            detail += ' ops=' + ' '.join(
                                '%s:%s' % (i.opname, i.argrepr[:70])
                                for i in dis.get_instructions(fn)
                                if i.opname not in ('CACHE', 'RESUME', 'EXTENDED_ARG'))
                        except Exception:
                            pass
                    rows.append(label + ' ' + detail)
        rows = rows[:12]
        _stzb_report('LAND_DUR_FIELDS', '21 fields[4:8]=%r; methods=%d' % (fields, len(rows)))
        def send_row(index):
            try:
                _stzb_report('LAND_DUR_METHOD_%d' % index, rows[index][:1750])
                if index + 1 < len(rows):
                    timer = threading.Timer(3.0, send_row, (index + 1,))
                    timer.daemon = True
                    timer.start()
            except Exception:
                pass
        if rows:
            timer = threading.Timer(3.0, send_row, (0,))
            timer.daemon = True
            timer.start()
    except Exception as exc:
        print('[LAND_DUR] probe failed %r' % (exc,))

def _stzb_land_probe_install(attempt=0):
    try:
        from core_framework.network.net_observer import NetObserver
        if getattr(NetObserver, '_stzb_land_dur_probe', False):
            return
        original = NetObserver.post
        def post(self, cid, msg, *args, **kwargs):
            result = original(self, cid, msg, *args, **kwargs)
            if cid == 21 and not _stzb_land_probe_done[0] and isinstance(msg, list) and len(msg) >= 8:
                _stzb_land_probe_done[0] = True
                try:
                    import threading
                    fields = [v if isinstance(v, (int, float)) else None for v in msg[4:8]]
                    timer = threading.Timer(1.0, _stzb_land_probe_dump, (fields,))
                    timer.daemon = True
                    timer.start()
                except Exception:
                    pass
            return result
        NetObserver.post = post
        NetObserver._stzb_land_dur_probe = True
    except Exception:
        if attempt < 30:
            import threading
            timer = threading.Timer(2.0, _stzb_land_probe_install, (attempt + 1,))
            timer.daemon = True
            timer.start()

try:
    import threading
    _stzb_land_probe_timer = threading.Timer(4.0, _stzb_land_probe_install)
    _stzb_land_probe_timer.daemon = True
    _stzb_land_probe_timer.start()
except Exception:
    pass
