#!/usr/bin/env python3
"""Проверка исполнителя заданий на настоящей базе MySQL/MariaDB (без docker).

  VAMPN_TEST_MYSQL="mariadb -h127.0.0.1 -P3399 -uvampn -ptestpw vampn_lara" python3 test_jobs.py
Нужна таблица jobs (миграция server/backend). Вместо vampn - временный скрипт, который печатает аргументы, ячейку и stdin.
"""
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.environ.get("VAMPN_TEST_MYSQL", "mariadb -h127.0.0.1 -P3399 -uvampn -ptestpw vampn_lara")
MYSQL = BASE + " --default-character-set=utf8mb4 -B -N -r"


def q(sql):
    r = subprocess.run(MYSQL.split(), input=sql, capture_output=True, text=True, check=True)
    return [l.split("\t") for l in r.stdout.splitlines()]


def main():
    tmp = tempfile.mkdtemp()
    fake = os.path.join(tmp, "vampn")
    with open(fake, "w") as f:
        f.write('#!/bin/bash\necho "args: $*"\necho "cell: ${VAMPN_CELL:-}"\nif [[ $1 == account ]]; then echo "stdin: $(cat)"; fi\n'
                'if [[ $1 == status ]]; then printf "\\033[32mзелёный\\033[0m \'кавычки\' \\\\ слеш\\n"; fi\n'
                '[[ $1 == reboot ]] && { echo "сбой" >&2; exit 3; }\nexit 0\n')
    os.chmod(fake, 0o755)
    tg = os.path.join(tmp, "tg")
    with open(tg, "w") as f:
        f.write('#!/bin/bash\necho "tg: $*"\n')
    os.chmod(tg, 0o755)
    jobs_dir = os.path.join(tmp, "jobs")
    os.makedirs(jobs_dir)
    q("DELETE FROM jobs;")
    q("INSERT INTO jobs (sub,arg,cell,has_stdin,timeout_s,status) VALUES "
      "('status','',NULL,0,30,'queued'),('rotate','--force',2,0,30,'queued'),('reboot','',NULL,0,30,'queued'),"
      "('link','$(id)',NULL,0,30,'queued'),('account-add','third',NULL,1,30,'queued'),('notify','🗳 ячейка 2: тест',NULL,0,30,'queued'),"
      "('status','',NULL,0,30,'preparing'),('users','',5,0,30,'queued'),('link','ivan',3,0,30,'queued');")
    ids = [int(r[0]) for r in q("SELECT id FROM jobs ORDER BY id;")]
    with open(os.path.join(jobs_dir, "%d.in" % ids[4]), "w") as f:
        f.write("SECRET-TOKEN\n")
    env = dict(os.environ, VAMPN_JOBS_MYSQL=MYSQL, VAMPN_SELF=fake, VAMPN_JOBS_DIR=jobs_dir, PATH=tmp + ":" + os.environ["PATH"])
    r = subprocess.run([sys.executable, os.path.join(HERE, "vampn-jobs.py"), "once"], env=env, capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr + r.stdout
    dec = lambda h: bytes.fromhex(h).decode() if h else ""
    rows = {int(x[0]): [x[1], x[2], dec(x[3]), dec(x[4])] for x in
            q("SELECT id,status,IFNULL(exit_code,''),HEX(IFNULL(output,'')),HEX(IFNULL(error,'')) FROM jobs;")}
    st = lambda i: rows[ids[i]]
    assert st(0)[0] == "done" and st(0)[1] == "0" and "args: status" in st(0)[2] and "зелёный 'кавычки' \\ слеш" in st(0)[2] and "\x1b" not in st(0)[2], st(0)
    assert st(1)[0] == "done" and "args: rotate --force" in st(1)[2] and "cell: 2" in st(1)[2], st(1)
    assert st(2)[0] == "done" and st(2)[1] == "3" and st(2)[3] == "сбой\n", st(2)
    assert st(3)[0] == "failed" and st(3)[3].startswith("отказ") and st(3)[2] == "", st(3)
    assert st(4)[0] == "done" and "stdin: SECRET-TOKEN" in st(4)[2] and "args: account add third" in st(4)[2], st(4)
    assert not os.path.exists(os.path.join(jobs_dir, "%d.in" % ids[4])), "секрет не удалён"
    assert st(5)[0] == "done" and "tg: notify alerts 🗳 ячейка 2: тест" in st(5)[2], st(5)
    assert st(6)[0] == "preparing" and st(6)[2] == "", st(6)          # секрет ещё пишется - не трогать
    assert st(7)[0] == "done" and "cell: 5" in st(7)[2], st(7)
    assert st(8)[0] == "failed" and "ячейки" in st(8)[3], st(8)      # link для одной ячейки не разрешён
    # перезапуск: зависшее running становится failed и не повторяется
    q("UPDATE jobs SET status='running', output=NULL WHERE id=%d;" % ids[0])
    subprocess.run([sys.executable, "-c", "import importlib.util,sys;s=importlib.util.spec_from_file_location('j',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.recover()",
                    os.path.join(HERE, "vampn-jobs.py")], env=env, check=True)
    assert q("SELECT status FROM jobs WHERE id=%d;" % ids[0])[0][0] == "failed"
    q("DELETE FROM jobs;")
    print("test_jobs: ok (%d заданий)" % len(ids))


if __name__ == "__main__":
    main()
