# Enter the map without the login zoom/rotation transitions.
_STZB_LOGIN_CAMERA_CALLBACK = [False]
def _stzb_no_login_motion(attempt=0):
    import sys
    module = sys.modules.get('game_scene3d.map_scene.module.map_operation.map_access_city')
    component = sys.modules.get('game_scene3d.map_scene.component.component_map_input')
    cls = getattr(module, 'MapAccessCity', None) if module else None
    input_cls = getattr(component, 'ComponentMapInput', None) if component else None
    if cls is None or input_cls is None:
        if attempt < 240:
            import threading
            threading.Timer(0.25, _stzb_no_login_motion, args=(attempt + 1,)).start()
        return
    if getattr(cls, '_stzb_no_login_motion', False):
        return
    original = cls.run3DAnimation
    rotation = input_cls.run3DAction
    camera_globals = original.__globals__
    rotation_globals = rotation.__globals__
    def finish_without_rotation(self, angle):
        if not _STZB_LOGIN_CAMERA_CALLBACK[0]:
            return rotation(self, angle)
        # Same completion events as native run3DAction, without changing angle
        # or requesting the scene-layer camera transition.
        self.setSceneLayerEnable(True)
        self.instance_data.MapEventManager.postListener(rotation_globals['MapEvent'].MAP_3D_ACTION_END)
        self.instance_data.EventMap.triggerEvent(rotation_globals['EventsDef'].MAP_3D_ACTION_FINISHED)
        from login.data.events_before_login import EventsBeforeLogin
        self.instance_data.EventMap.triggerEvent(EventsBeforeLogin.MAP_ACTION_FINISHED)
        print('[LOGIN_CAMERA] rotation bypassed; completion events delivered')
    def enter_without_motion(self, run_callback=None, byRefresh=False):
        if self._map_operation is None or self._city_camera is None:
            return
        if byRefresh:
            if not self._run3DAnimationIng:
                return
            run_callback = self._run3DAnimationIngCallBack
        camera = self._city_camera
        current = camera.get_position()
        setting = camera_globals['CameraSetting'].get_instance()
        offset = self._map_operation.scene3d.instance_data.MapZoomer.get_progress_origin_offset_y()
        target_y = setting.far_hover + setting.camera_view_base + offset
        camera.set_position(camera_globals['math3d'].vector(current.x, target_y, current.z))
        # Keep the native post-animation callback, including orientation unlock.
        _STZB_LOGIN_CAMERA_CALLBACK[0] = True
        try:
            if run_callback is not None:
                run_callback()
        finally:
            _STZB_LOGIN_CAMERA_CALLBACK[0] = False
            self._run3DAnimationIng = False
            self._run3DAnimationIngFocusPos = None
            self._run3DAnimationIngCallBack = None
            camera_globals['MapLoadingLayer'].getInstance().remove()
        print('[LOGIN_CAMERA] zoom bypassed; entered directly')
    input_cls.run3DAction = finish_without_rotation
    cls.run3DAnimation = enter_without_motion
    cls._stzb_no_login_motion = True
    print('[LOGIN_CAMERA] no-zoom/no-rotation entry installed')
try:
    _stzb_no_login_motion()
except Exception as error:
    print('[LOGIN_CAMERA] install failed', repr(error))
