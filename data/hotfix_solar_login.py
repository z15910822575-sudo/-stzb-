# Disable only the automatic solar-term login window. Keep the native map
# phenology update and the client's next-solar-term record.
def _stzb_wrap_solar_check(original, get_ui):
    def check(self, *args, **kwargs):
        try:
            cls = get_ui()
        except Exception:
            return original(self, *args, **kwargs)
        missing = object()
        descriptor = cls.__dict__.get('showWindow', missing)
        shown = [False]
        def skip(_cls, *unused_args, **unused_kwargs):
            shown[0] = True
        try:
            cls.showWindow = classmethod(skip)
            result = original(self, *args, **kwargs)
        finally:
            if descriptor is missing:
                delattr(cls, 'showWindow')
            else:
                setattr(cls, 'showWindow', descriptor)
        if shown[0]:
            try:
                _stzb_report('SOLAR_LOGIN', 'automatic solar window skipped')
            except Exception:
                pass
            return False
        return result
    check._stzb_solar_login = True
    return check


def _stzb_install_solar_login(attempt=0):
    import sys
    import threading
    try:
        module = sys.modules.get('main.just_enter_flow_manager')
        cls = getattr(module, 'JustEnterFlowManager', None) if module else None
        original = getattr(cls, '_checkSolarTerm', None) if cls else None
        if original is not None:
            if not getattr(original, '_stzb_solar_login', False):
                def get_ui():
                    from activity.activity_login_solar_term_new_ui import ActivityLoginSolarTermNewUI
                    return ActivityLoginSolarTermNewUI
                cls._checkSolarTerm = _stzb_wrap_solar_check(original, get_ui)
            return
    except Exception:
        pass
    if attempt < 480:
        timer = threading.Timer(0.5, _stzb_install_solar_login, (attempt + 1,))
        timer.daemon = True
        timer.start()

try:
    import threading
    _stzb_solar_timer = threading.Timer(0.1, _stzb_install_solar_login)
    _stzb_solar_timer.daemon = True
    _stzb_solar_timer.start()
except Exception:
    pass
