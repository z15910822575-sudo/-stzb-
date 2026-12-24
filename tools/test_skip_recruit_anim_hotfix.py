"""Simulate the client CardSummonAnimation to verify the recruit-animation skip hotfix."""
import runpy
import sys
import types
from pathlib import Path

root = Path(__file__).resolve().parents[1]


def module(name, **values):
    m = types.ModuleType(name)
    m.__dict__.update(values)
    sys.modules[name] = m
    return m


class CardSummonAnimation:
    CG_FILE = 'cg/zhaomu/zhaomu_shuai.mp4'
    CSB_FILE = 'ui/video_zhaomu.csb'

    def __init__(self, parentNode, callback):
        self.m_parentNode = parentNode
        self.m_callback = callback
        self.m_video = None
        self.initContentUI()

    def initContentUI(self):
        raise AssertionError('original initContentUI must not build a video layer')

    def destory(self):
        if self.m_video:
            self.m_video.removeFromParent(True)
            self.m_video = None

    def doLayout(self):
        raise AssertionError('original doLayout must not run without a video')


pkg = module('card_summon')
pkg.__path__ = []
module('card_summon.card_summon_animation', CardSummonAnimation=CardSummonAnimation)
delayed = []
module('game3d', delay_exec=lambda t, fn: delayed.append((t, fn)))
reports = []

runpy.run_path(str(root / 'data' / 'hotfix_skip_recruit_anim.py'),
               init_globals={'_stzb_report': lambda tag, msg: reports.append(tag)})

assert delayed and delayed[0][0] == 1.0, delayed
delayed[0][1]()   # install
delayed[0][1]()   # idempotent
assert 'SKIPRECRUIT.patched' in reports

calls = []
anim = CardSummonAnimation('root', lambda: calls.append(1))
assert calls == [1], calls
assert anim.m_video is None
anim.doLayout()
anim.destory()
assert 'SKIPRECRUIT.skip' in reports

def bad():
    raise ValueError('boom')

try:
    CardSummonAnimation('root', bad)
except ValueError:
    pass
else:
    raise SystemExit('callback exception should propagate')
assert 'SKIPRECRUIT.callback_error' in reports

print('OK reports=%d' % len(reports))
