# -*- coding: utf-8 -*-
# Boot-stage beacon: reports how far the hotfix bundle gets during import,
# plus which physical _hotfix.py file the client actually loaded.
# Prints to the client log (pullable by adb) and also tries HTTP report.
try:
    _bs_stage = _BS_STAGE
except Exception:
    _bs_stage = '?'


def _stzb_boot_beacon():
    path = '?'
    mtime = 0
    size = 0
    try:
        path = __file__
        import os as _bs_os
        mtime = int(_bs_os.path.getmtime(path))
        size = int(_bs_os.path.getsize(path))
    except Exception:
        pass
    msg = 'stage=%s mtime=%d size=%d path=%s' % (_bs_stage, mtime, size, path)
    try:
        print('[BOOT] ' + msg)
    except Exception:
        pass
    try:
        _stzb_report('BOOT', msg)
    except Exception as e:
        try:
            print('[BOOT] report fail %r' % (e,))
        except Exception:
            pass


_stzb_boot_beacon()