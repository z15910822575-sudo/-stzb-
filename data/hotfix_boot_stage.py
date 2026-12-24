# -*- coding: utf-8 -*-
# Boot-stage beacon: reports how far the hotfix bundle gets during import,
# plus which physical _hotfix.py file the client actually loaded.
try:
    _bs_stage = _BS_STAGE
except Exception:
    _bs_stage = '?'


def _stzb_boot_beacon():
    try:
        path = __file__
    except Exception:
        path = '?'
    mtime = 0
    size = 0
    try:
        import os as _bs_os
        mtime = int(_bs_os.path.getmtime(path))
        size = int(_bs_os.path.getsize(path))
    except Exception:
        pass
    try:
        _stzb_report('BOOT', 'stage=%s mtime=%d size=%d path=%s' % (
            _bs_stage, mtime, size, path))
    except Exception:
        pass


_stzb_boot_beacon()
