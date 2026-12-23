# Native operation guides remain enabled. Completed flows use the role's
# seasonal TipsRecordData, restored from the server at login (3400).
_STZB_GUIDE_DONE_INDEX = 900001
_STZB_GUIDE_SKIP_COMPLETED = [False]

def _stzb_operation_guides(attempt=0):
    import sys
    mod = sys.modules.get('guide.new_guide.new_guide_info')
    cfg_mod = sys.modules.get('login.data.config_before_load')
    cls = getattr(mod, 'NewGuideInfo', None) if mod else None
    cfg = getattr(cfg_mod, 'ConfigBeforeLoad', None) if cfg_mod else None
    if cls is None or cfg is None:
        if attempt < 240:
            import threading
            threading.Timer(.25, _stzb_operation_guides, args=(attempt + 1,)).start()
        return
    if getattr(cls, '_stzb_operation_guides', False):
        return
    original_set = cls.setGuideID
    original_finish = cls.handleGuideFinish
    globals_ = original_finish.__globals__
    tips_cls = globals_.get('TipsRecordData')
    client_cfg = original_set.__globals__.get('ClientCfgData')
    if tips_cls is None or client_cfg is None:
        return

    def done_ids():
        try:
            raw = tips_cls.getInstance().getStringByIndex(_STZB_GUIDE_DONE_INDEX, isSeasonData=True) or ''
        except Exception:
            raw = ''  # Login tables may still be loading.
        return set(int(x) for x in str(raw).split(',') if x.isdigit() and int(x) > 0)

    def info(guide_id):
        return client_cfg.guide_cfg_info.get(guide_id)

    def set_guide(self, guide_id, *args, **kwargs):
        completed = done_ids()
        seen = set()
        current = int(guide_id or 0)
        # Skip recorded nodes, but still show any unseen node later in a flow.
        while current in completed and current not in seen:
            seen.add(current)
            node = info(current)
            next_id = int(getattr(node, 'next_guide_id', 0) or 0)
            if next_id <= 0 or next_id in seen:
                flows = getattr(self, '_stzb_guide_flows', {})
                flows[current] = []
                self._stzb_guide_flows = flows
                _STZB_GUIDE_SKIP_COMPLETED[0] = True
                try:
                    # Use native finish/cleanup, not a no-op that leaves a mask.
                    return original_set(self, current, *args, **kwargs)
                finally:
                    _STZB_GUIDE_SKIP_COMPLETED[0] = False
            current = next_id
        previous_id = int(getattr(self, 'm_guideID', 0) or 0)
        previous = info(previous_id)
        flows = getattr(self, '_stzb_guide_flows', {})
        active = list(flows.get(previous_id, []))
        if int(getattr(previous, 'next_guide_id', 0) or 0) != current:
            active = []
        if current > 0 and current not in active:
            active.append(current)
        flows[current] = active
        self._stzb_guide_flows = flows
        return original_set(self, current, *args, **kwargs)

    def finish_guide(self, *args, **kwargs):
        flows = getattr(self, '_stzb_guide_flows', {})
        active = list(flows.pop(int(getattr(self, 'm_guideID', 0) or 0), []))
        for node_id in active:
            flows.pop(node_id, None)
        skipped = _STZB_GUIDE_SKIP_COMPLETED[0]
        result = original_finish(self, *args, **kwargs)
        if active and not skipped:
            try:
                tips = tips_cls.getInstance()
                completed = done_ids()
                completed.update(active)
                value = ','.join(str(x) for x in sorted(completed))
                tips.setStringByIndex(_STZB_GUIDE_DONE_INDEX, value, isSeasonData=True)
                # Flush completion before logout can lose the queued flag.
                tips._sendRedDotData()
                print('[OP_GUIDE] completed', active)
            except Exception as error:
                print('[OP_GUIDE] completion save failed', repr(error))
        return result

    cfg.getForceGuideSkip = staticmethod(lambda: _STZB_GUIDE_SKIP_COMPLETED[0])
    cls.setGuideID = set_guide
    cls.handleGuideFinish = finish_guide
    cls._stzb_operation_guides = True
    print('[OP_GUIDE] enabled; completed flows restored per role')

try:
    _stzb_operation_guides()
except Exception as error:
    print('[OP_GUIDE] install failed', repr(error))
