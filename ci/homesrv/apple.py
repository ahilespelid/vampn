"""Apple queue for a personal Mac. Never run tagged code without confirmation."""
from functools import partial
import os
from pathlib import Path
import shutil
import subprocess
import sys

import controller


BASE = Path.home() / 'Library/Application Support/vampn-build'
STATE = BASE / 'state'


def approve(version, sha, platform):
    if platform not in ('ios', 'macos') or shutil.disk_usage(BASE).free < 12 * 1024**3:
        return False
    hold = STATE / 'releases' / version / (platform + '.hold')
    if hold.exists():
        return False
    message = (f'vampn {version} ({platform}) из master\\n{sha}\\n'
               'Сборка запустит код репозитория и зависимостей с правами вашего пользователя. '
               'Продолжайте только для проверенного коммита.')
    script = (f'display dialog "{message}" buttons {{"Отложить","Собрать"}} '
              'default button "Отложить" giving up after 120 with title "vampn"')
    answer = subprocess.run(['/usr/bin/osascript', '-e', script], capture_output=True, text=True)
    if answer.returncode or 'Собрать' not in answer.stdout:
        hold.write_text(sha + '\n')
        return False
    return True


def command(repo, platform, version):
    if platform not in ('ios', 'macos'):
        raise ValueError('Apple platforms only')
    return [sys.executable, '-B', str(Path(__file__).with_name('worker.py')), platform, version]


if __name__ == '__main__':
    os.umask(0o077)
    tools = BASE / 'tools'
    os.environ.update(
        PATH=f'{tools}/dotnet:{tools}/go/bin:/usr/local/bin:/opt/homebrew/bin:'
             '/opt/homebrew/lib/ruby/gems/4.0.0/bin:/usr/bin:/bin:/usr/sbin:/sbin',
        LANG='en_US.UTF-8', COCOAPODS_DISABLE_STATS='true', DOTNET_CLI_TELEMETRY_OPTOUT='1',
        DOTNET_GENERATE_ASPNET_CERTIFICATE='false',
        GIT_SSH_COMMAND='ssh -oBatchMode=yes -oStrictHostKeyChecking=yes -oConnectTimeout=15')
    build = partial(controller.dispatch, command=command)
    sys.exit(0 if controller.scan(controller.REMOTE, STATE, build,
                                 workers={'ios', 'macos'}, approve=approve) else 1)
