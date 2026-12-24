# -*- coding: utf-8 -*-
# 抽卡「五星招募动画」直接跳过：
# 官方 CardSummonAnimation 会在 initContentUI 里创建视频层，并把抽卡结果的
# playAnimation() 作为 VideoLayer.setFrameCallback(-1, m_callback) 的结束回调。
# 我们客户端没有 cg/zhaomu/zhaomu_shuai.mp4，等视频帧回调会空转约 1 秒。
# 官方在「青少年模式」下本来就有「不播视频，直接回调 + destory」的分支，
# 这里把 initContentUI 直接换成本地完成回调，不再创建 VideoLayer。
def _stzb_skip_recruit_log(tag, detail):
    try:
        print('[STZB SKIPRECRUIT] %s %s' % (tag, detail))
        _stzb_report('SKIPRECRUIT.' + tag, detail)
    except Exception:
        pass


def _stzb_skip_recruit_install(attempt=0):
    try:
        from card_summon.card_summon_animation import CardSummonAnimation
        if getattr(CardSummonAnimation, '_stzb_skip_recruit_anim', False):
            return

        def initContentUI(self):
            cb = self.m_callback
            self.m_video = None
            self.m_callback = None
            _stzb_skip_recruit_log('skip', 'parent=%s has_cb=%s' % (
                type(self.m_parentNode).__name__ if self.m_parentNode is not None else 'None',
                bool(cb)))
            if cb:
                try:
                    cb()
                except Exception as exc:
                    _stzb_skip_recruit_log('callback_error', repr(exc))
                    raise

        def doLayout(self):
            pass

        CardSummonAnimation.initContentUI = initContentUI
        CardSummonAnimation.doLayout = doLayout
        CardSummonAnimation._stzb_skip_recruit_anim = True
        _stzb_skip_recruit_log('patched', 'CardSummonAnimation.initContentUI/doLayout replaced')
    except Exception as error:
        if attempt < 60:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_skip_recruit_install(attempt + 1))
            except Exception:
                pass
        else:
            _stzb_skip_recruit_log('install_error', repr(error))


try:
    import game3d
    game3d.delay_exec(1.0, _stzb_skip_recruit_install)
except Exception as _stzb_skip_recruit_exc:
    _stzb_skip_recruit_log('schedule_error', repr(_stzb_skip_recruit_exc))
    try:
        _stzb_skip_recruit_install()
    except Exception as exc2:
        _stzb_skip_recruit_log('install_error', repr(exc2))
