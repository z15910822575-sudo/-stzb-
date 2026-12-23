import runpy
from pathlib import Path

# The standard protocol needs no client network overrides.
scope = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'data/hotfix_entry_retry.py'))
assert '_stzb_install_entry_retry' not in scope
print('PASS original client network handling retained')
