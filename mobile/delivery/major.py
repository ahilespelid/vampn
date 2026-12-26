"""Decide whether a v_ease_lo push requests a new major mobile build."""
import os
import re
import subprocess
from pathlib import Path


def version(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 64:
        return None
    match = re.fullmatch(rb'([1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\r?\n?', path.read_bytes())
    return tuple(map(int, match.groups())) if match else None


def is_major_release(previous, current):
    new = version(current)
    old = version(previous) if previous.exists() or previous.is_symlink() else (0, 0, 0)
    return bool(new and old and new[1:] == (0, 0) and new[0] > old[0])


if __name__ == '__main__':
    marker = Path('mobile/delivery/major.version')
    before = os.environ['BEFORE']
    if not re.fullmatch('[0-9a-f]{40}', before):
        raise ValueError('Invalid previous revision')
    previous = Path(os.environ['RUNNER_TEMP']) / 'previous-major.version'
    # Include earlier majors even after reverting or deleting the marker.
    revisions = subprocess.check_output(
        ['git', 'log', '--first-parent', '--format=%H', '--diff-filter=AM', before, '--', str(marker)],
        text=True).splitlines()
    previous.unlink(missing_ok=True)
    allowed = is_major_release(previous, marker)
    for revision in revisions:
        if not allowed:
            break
        previous.write_bytes(subprocess.check_output(['git', 'show', f'{revision}:{marker}']))
        if version(previous) or revision == revisions[0]:
            allowed = is_major_release(previous, marker)
    print('New major release' if allowed else 'No new major release; skipping mobile builds')
    with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as output:
        print(f'build={str(allowed).lower()}', file=output)
