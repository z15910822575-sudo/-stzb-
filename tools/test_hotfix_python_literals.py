"""Check a generated hotfix ZIP for invalid JSON literals in Python."""
import ast
import sys
import zipfile

def check(filename):
    with zipfile.ZipFile(filename) as archive:
        source = archive.read('script/network/_hotfix.py').decode('utf-8')
    tree = ast.parse(source, filename='_hotfix.py')
    bad = [(node.id, node.lineno) for node in ast.walk(tree)
           if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)
           and node.id in ('null', 'true', 'false')]
    if bad:
        raise ValueError('JSON literals in Python: %r' % (bad[:12],))
    compile(tree, '_hotfix.py', 'exec')
    return len(source)

if __name__ == '__main__':
    print('Hotfix Python validated:', check(sys.argv[1]))
