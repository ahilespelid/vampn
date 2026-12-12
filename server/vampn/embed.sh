#!/bin/bash
# embed.sh - вставляет внутрь скрипта vampn три файла (test.sh проверяет, что встроенные копии совпадают с исходными):
#   install.sh                         -> install_sh()   (команда `vampn spawn` отдаёт его новому серверу)
#   ../metrics/vampn-metrics.py        -> metrics_py()   (команда `vampn metrics`)
#   ../users-sync/vampn-users-sync.py  -> usersync_py()  (команда `vampn users sync`)
#   ../jobs/vampn-jobs.py              -> jobs_py()      (команда `vampn jobs`)
# Запускать после правки любого из этих файлов:  bash embed.sh
set -euo pipefail
cd "$(dirname "$0")"
python3 - <<'PY'
import sys
BLOCKS = [  # (файл, имя функции, разделитель heredoc, подпись в маркере)
    ('install.sh', 'install_sh', 'INSTALL_EOF', 'install.sh'),
    ('../metrics/vampn-metrics.py', 'metrics_py', 'METRICS_EOF', 'vampn-metrics.py'),
    ('../users-sync/vampn-users-sync.py', 'usersync_py', 'USERSYNC_EOF', 'vampn-users-sync.py'),
    ('../jobs/vampn-jobs.py', 'jobs_py', 'JOBS_EOF', 'vampn-jobs.py'),
]
s = open('vampn', encoding='utf-8').read()
for path, func, eof, label in BLOCKS:
    a = '# >>> %s (встроено командой embed.sh, не править здесь)' % label
    b = '# <<< %s' % label
    body = open(path, encoding='utf-8').read()
    if not body.endswith('\n'):
        body += '\n'
    if ('\n' + body).find('\n' + eof + '\n') >= 0:
        sys.exit('в %s есть строка %s' % (path, eof))
    block = a + "\n%s() { cat <<'%s'\n" % (func, eof) + body + eof + "\n}\n" + b + "\n"
    i, j = s.find(a), s.find(b)
    if i >= 0 and j > i:
        s = s[:i] + block + s[j + len(b) + 1:]
    else:
        m = '\nhome_main() {'
        k = s.index(m)
        s = s[:k + 1] + block + '\n' + s[k + 1:]
open('vampn', 'w', encoding='utf-8').write(s)
PY
bash -n vampn && echo "встроено: install.sh $(sha256sum install.sh | cut -c1-12), vampn-metrics.py $(sha256sum ../metrics/vampn-metrics.py | cut -c1-12), vampn-users-sync.py $(sha256sum ../users-sync/vampn-users-sync.py | cut -c1-12), vampn-jobs.py $(sha256sum ../jobs/vampn-jobs.py | cut -c1-12)"
