#!/usr/bin/env python3
"""vampn jobs: исполнитель журнала заданий (таблица jobs в базе vampn) на homeserv.

API vampn (Laravel в контейнере vampn) сам vampn не запускает: он пишет задание в таблицу jobs и ждёт итога.
Этот исполнитель работает от root службой systemd, берёт задания, ЕЩЁ РАЗ проверяет их по белому списку
(тот же, что был в sudoers прежнего API и в build_argv), запускает vampn и пишет вывод обратно в базу.
В базу может попасть что угодно - выполнится только разрешённое.

Секрет для stdin (токен кабинета, пароль root аварийного сервера) в базе не бывает: API кладёт его в файл
JOBS_DIR/ID.in (права 600), исполнитель читает и сразу удаляет. Файл JOBS_DIR/wake API трогает при каждом
новом задании: исполнитель следит за временем его изменения и забирает задания сразу, без опроса базы.

  vampn jobs run        служба: ждать задания и выполнять (до JOBS_PARALLEL одновременно)
  vampn jobs once       выполнить то, что ждёт, и выйти
  vampn jobs status     сколько заданий в каком состоянии и последние 15
  vampn jobs selftest   проверка белого списка без базы

База - как у vampn users sync: docker exec vampn_percona mysql (пользователь и пароль из окружения контейнера).
Уведомления (sub=notify) уходят в Telegram командой tg notify alerts: заголовок «[IP · vampn]» добавляет tg.
"""
import argparse
import ipaddress
import os
import re
import shutil
import subprocess
import sys
import threading
import time

CONTAINER = os.environ.get("VAMPN_DB_CONTAINER", "vampn_percona")
JOBS_DIR = os.environ.get("VAMPN_JOBS_DIR", "/var/lib/vampn/jobs")
VAMPN = os.environ.get("VAMPN_SELF", "/usr/local/sbin/vampn")
PARALLEL = int(os.environ.get("JOBS_PARALLEL", "6"))
BATCH = 8
IDLE_CHECK = 15.0          # без сигнала wake базу всё равно смотреть раз в 15 секунд
STALE_SECRET = 600         # файл секрета старше 10 минут - задание так и не взяли, файл удаляется
NOTIFY_MAX = 3500
TIMEOUT_MAX = 900

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,32}$")


class Refused(Exception):
    """Задание не из белого списка: не выполняется."""


def valid_email(email):
    return bool(EMAIL_RE.match(email or "")) and len(email) <= 255


def valid_name(name):
    return bool(NAME_RE.match(name or ""))


# ---------- белый список: копия build_argv из server/api/vampn_api/commands.py (тот же в app/Support/VampnArgs.php) ----------
ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
MAX_OUTPUT = 20000
ROTATE_ARGS = ("", "--force")
ACCT_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,23}$")   # имя кабинета хостинга (как в vampn account)
CELL_MIN, CELL_MAX = 2, 30                    # ячейки 2 и выше: у них есть сторож vampncell@N и ключ почты (spawnresume, mailkey); верхняя граница - как в vampn
SWAP_MIN = 1                                  # ячейка 1 - такая же ячейка: заменить сервер, переименовать, убрать насовсем можно и у неё
MOVE_MAX_NAMES = 50                           # сколько пользователей переносить за один раз
HOURS_MAX = 720                               # порог «отвалившегося» в rescue и adopt, часов (до 30 суток)
_MAIL_ARG = re.compile(r"^[A-Za-z0-9._%+][A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+$")   # почта в аргументе команды: ни пробелов, ни ведущего дефиса
LOGIN_RE = re.compile(r"^[a-z_][a-z0-9_-]{0,31}$")          # логин на сервере своей ячейки (не root - через sudo)
ALERT_TEST_ARG = "test"                                        # единственное, с чем API вызывает vampn alert
# Команды, которые vampn умеет выполнять для одной ячейки (VAMPN_CELL=N); остальные работают сразу со всем homeserv.
CELL_SUBS = ("status", "rotate", "reboot", "users", "mirror", "sync", "resendall")


def _cell_number(arg: str, lo: int) -> str:
    if not arg.isascii() or not arg.isdigit() or not (lo <= int(arg) <= CELL_MAX) or str(int(arg)) != arg:
        raise Refused("плохой номер ячейки")
    return arg


def _small_int(text: str, lo: int, hi: int, what: str) -> str:
    """Целое без знака, без ведущих нулей и не-ASCII цифр, в границах lo..hi."""
    if not text.isascii() or not text.isdigit() or str(int(text)) != text or not (lo <= int(text) <= hi):
        raise Refused(what)
    return text


def _public_ipv4(text: str) -> str:
    """IPv4 в точечной записи без лишнего: сервер для adopt должен быть доступен из интернета."""
    try:
        ip = ipaddress.IPv4Address(text)
    except ValueError:
        raise Refused("плохой IP-адрес")
    if str(ip) != text or ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified:
        raise Refused("нужен публичный IPv4-адрес сервера")
    return text


def build_argv(sub: str, arg: str = "") -> list:
    """Список аргументов vampn для разрешённой подкоманды; иначе BadRequest."""
    if sub in ("status", "server", "list", "resendall", "mailstatus"):
        if arg:
            raise Refused("команда без аргументов")
        return [sub]
    if sub in ("link", "keyconf", "keyconfs", "resend", "reissue", "del"):
        if not valid_name(arg):
            raise Refused("плохое имя пользователя")
        return [sub, arg]
    if sub == "rotate":
        # смена IP сервера ячейки 1 (--force - без резерва и пауз по лимиту)
        if arg not in ROTATE_ARGS:
            raise Refused("недопустимый параметр")
        return [sub] + arg.split()
    if sub == "reboot":
        if arg not in ("", "hard"):
            raise Refused("недопустимый параметр")
        return [sub] + ([arg] if arg else [])
    if sub == "emergency":
        if arg not in ("on", "off", "status"):
            raise Refused("недопустимый параметр")
        return [sub, arg]
    # ---- аварийный сервер как необязательное дополнение (только суперадмин; доступ проверяет main.py) ----
    if sub in ("emergency-status", "emergency-test", "emergency-del"):
        if arg:
            raise Refused("команда без аргументов")
        return ["emergency", "status", "--json"] if sub == "emergency-status" else ["emergency", sub.split("-", 1)[1]]
    if sub == "emergency-add":
        # «IP [ПОРТ]»: пароль root или ключ ssh vampn читает со стандартного ввода (в argv их нет); порт ssh по умолчанию 22
        parts = arg.split()
        if not parts or len(parts) > 2:
            raise Refused("нужен IP сервера и, если нужно, порт ssh")
        out = ["emergency", "add", _public_ipv4(parts[0])]
        if len(parts) == 2:
            out += ["--port", _small_int(parts[1], 1, 65535, "порт ssh: от 1 до 65535")]
        return out
    # ---- свои ячейки людей и закрепление ключа за ячейкой (кому что можно - проверяет API: владелец - своё, суперадмин - всё) ----
    if sub == "owncell-add":
        # «IP ПОЧТА [ПОРТ [ЛОГИН]]»: пароль или ключ ssh vampn читает со стандартного ввода (в argv их нет)
        parts = arg.split()
        if not 2 <= len(parts) <= 4:
            raise Refused("нужны IP сервера, почта владельца и, если нужно, порт ssh и логин")
        if not _MAIL_ARG.match(parts[1]):
            raise Refused("плохая почта")
        out = ["owncell", "add", _public_ipv4(parts[0]), "--owner", parts[1]]
        if len(parts) >= 3:
            out += ["--port", _small_int(parts[2], 1, 65535, "порт ssh: от 1 до 65535")]
        if len(parts) == 4:
            if not LOGIN_RE.match(parts[3]):
                raise Refused("плохой логин")
            out += ["--login", parts[3]]
        return out
    if sub in ("owncell-list", "pins"):
        if arg:
            raise Refused("команда без аргументов")
        return ["owncell", "list", "--json"] if sub == "owncell-list" else ["pins", "--json"]
    if sub == "owncell-status":
        return ["owncell", "status", _public_ipv4(arg), "--json"]
    if sub == "owncell-key":
        parts = arg.split()
        if len(parts) != 3:
            raise Refused("нужны номер ячейки, имя ключа и почта владельца")
        if not valid_name(parts[1]) or parts[1].startswith("-"):
            raise Refused("плохое имя пользователя")
        if not _MAIL_ARG.match(parts[2]):
            raise Refused("плохая почта")
        return ["owncell", "key", _cell_number(parts[0], CELL_MIN), parts[1], parts[2]]
    if sub == "owncell-del":
        return ["owncell", "del", _cell_number(arg, CELL_MIN), "--yes"]
    if sub == "pin":
        parts = arg.split()
        if len(parts) != 2 or not valid_name(parts[0]) or parts[0].startswith("-"):
            raise Refused("нужны имя ключа и номер ячейки")
        return ["pin", parts[0], _cell_number(parts[1], SWAP_MIN)]
    if sub == "unpin":
        if not valid_name(arg) or arg.startswith("-"):
            raise Refused("плохое имя пользователя")
        return ["unpin", arg]
    # ---- ячейки и аренда серверов (только суперадмин; доступ проверяет main.py) ----
    if sub == "cells":
        if arg:
            raise Refused("команда без аргументов")
        return [sub]
    if sub == "spawnstatus":
        if arg:
            raise Refused("команда без аргументов")
        return [sub, "40"]
    if sub == "spawn":
        # арендует платный сервер; пустой аргумент - кабинет по умолчанию
        if arg and not ACCT_RE.match(arg):
            raise Refused("плохое имя кабинета")
        return [sub] + ([arg] if arg else [])
    if sub == "pool":
        # сколько живых серверов держать (число) или пусто - показать; разрешить удаление (vampn pool delete on) из админки нельзя
        return [sub] + ([_small_int(arg, 1, 50, "сколько серверов держать: от 1 до 50")] if arg else [])
    if sub == "account-list":
        if arg:
            raise Refused("команда без аргументов")
        return ["account", "list", "--tsv"]
    if sub in ("account-add", "account-default", "account-del"):
        if not ACCT_RE.match(arg):
            raise Refused("плохое имя кабинета")
        return ["account", sub.split("-", 1)[1], arg]
    if sub == "celldel":
        # люди ячейки переезжают сами в самую свободную живую; без --force: если переехать некуда, vampn ячейку не уберёт
        if not arg.isascii() or not arg.isdigit() or not (SWAP_MIN <= int(arg) <= CELL_MAX) or str(int(arg)) != arg:
            raise Refused("плохой номер ячейки")
        return [sub, arg, "--yes"]
    if sub == "cellname":
        # «N ИМЯ»: новая подпись ячейки (в списках, админках и приложениях); имя - латиница, цифры, _ . -
        parts = arg.split()
        if len(parts) != 2:
            raise Refused("нужны номер ячейки и имя")
        if not valid_name(parts[1]) or parts[1].startswith("-"):
            raise Refused("плохое имя ячейки")
        return [sub, _cell_number(parts[0], SWAP_MIN), parts[1]]
    if sub == "celltest":
        # проверить ячейку: сервер, туннель homeserv, сам VPN через временный ключ; итог - JSON
        return [sub, _cell_number(arg, SWAP_MIN), "--json"]
    if sub == "bots":
        # выход ботов (tg) в Telegram: без номера - где сейчас, с номером - перевести на ячейку (в том числе на 1)
        if arg == "":
            return [sub]
        return [sub, _cell_number(arg, SWAP_MIN)]
    if sub == "cellswap":
        # замена сервера в слоте ячейки (арендует новый платный сервер, старый удаляет после успеха); всегда с --yes, без --force
        return [sub, _cell_number(arg, SWAP_MIN), "--yes"]
    if sub == "cellswapabort":
        # остановить идущую замену и вернуть прежний сервер ячейки
        return [sub, _cell_number(arg, SWAP_MIN)]
    if sub in ("spawnresume", "mailkey"):
        # продолжить упавшее развёртывание ячейки N / прописать на homeserv ключ почты сервера ячейки N (у ячейки 1 нет ни того, ни другого)
        return [sub, _cell_number(arg, CELL_MIN)]
    if sub in ("users", "mirror", "sync", "snapshot", "deploy"):
        if arg:
            raise Refused("команда без аргументов")
        return [sub]
    if sub == "move":
        # «ИМЯ [ИМЯ ...] N»: перенести пользователей в ячейку N (им уйдут новые ключи, старые перестанут работать)
        parts = arg.split()
        if len(parts) < 2 or len(parts) > MOVE_MAX_NAMES + 1:
            raise Refused("нужны имена пользователей и номер ячейки")
        names = parts[:-1]
        if any(not valid_name(n) or n.startswith("-") for n in names) or len(set(names)) != len(names):
            raise Refused("плохое имя пользователя")
        return [sub] + names + [_small_int(parts[-1], SWAP_MIN, CELL_MAX, "плохой номер ячейки")]
    if sub == "add":
        # «ИМЯ ПОЧТА [N]»: завести пользователя в ячейку N (без номера - в самую свободную); ключ уйдёт на почту
        parts = arg.split()
        if len(parts) not in (2, 3):
            raise Refused("нужны имя, почта и, по желанию, номер ячейки")
        name, email = parts[0], parts[1]
        if not valid_name(name) or name.startswith("-"):
            raise Refused("плохое имя пользователя")
        if not valid_email(email) or not _MAIL_ARG.match(email):
            raise Refused("плохая почта")
        return [sub, name, email] + ([_small_int(parts[2], SWAP_MIN, CELL_MAX, "плохой номер ячейки")] if len(parts) == 3 else [])
    if sub == "mailtest":
        # «ПОЧТА»: тестовое письмо на этот адрес (API подставляет только почту самого суперадмина)
        if not valid_email(arg) or not _MAIL_ARG.match(arg):
            raise Refused("плохая почта")
        return [sub, arg]
    if sub == "alert":
        # письмо-тревога на ALERT_EMAIL: только фиксированная проверка, текст письма идёт в stdin
        if arg != ALERT_TEST_ARG:
            raise Refused("команда alert разрешена только для проверки")
        return [sub, arg]
    if sub == "rescue":
        # «N [--hours Ч] [--dry]»: перенести отвалившихся из всех ячеек в ячейку N; --dry только показывает, кого перенесёт бы
        parts = arg.split()
        if not parts:
            raise Refused("нужен номер ячейки")
        out = [sub, _small_int(parts[0], SWAP_MIN, CELL_MAX, "плохой номер ячейки")]
        rest = parts[1:]
        if len(rest) >= 2 and rest[0] == "--hours":
            out += ["--hours", _small_int(rest[1], 1, HOURS_MAX, "порог: от 1 до %d часов" % HOURS_MAX)]
            rest = rest[2:]
        if rest == ["--dry"]:
            out.append("--dry")
        elif rest:
            raise Refused("недопустимый параметр")
        return out
    if sub == "adopt":
        # «IP [--hours Ч | --no-rescue]»: сервер после vampn init становится ячейкой
        parts = arg.split()
        if not parts:
            raise Refused("нужен IP сервера")
        out = [sub, _public_ipv4(parts[0])]
        rest = parts[1:]
        if len(rest) == 2 and rest[0] == "--hours":
            out += ["--hours", _small_int(rest[1], 1, HOURS_MAX, "порог: от 1 до %d часов" % HOURS_MAX)]
        elif rest == ["--no-rescue"]:
            out.append("--no-rescue")
        elif rest:
            raise Refused("недопустимый параметр")
        return out
    raise Refused("команда не разрешена")



def notify_text(text):
    text = re.sub(r"[\x00-\x09\x0b-\x1f\x7f]", " ", text or "").strip()[:NOTIFY_MAX]
    if not text:
        raise Refused("пустое уведомление")
    return text


def job_argv(sub, arg, cell):
    """Команда для задания: [программа, аргументы...] и окружение; Refused - не выполнять."""
    if sub == "notify":
        tg = shutil.which("tg") or "/usr/local/bin/tg"
        return [tg, "notify", "alerts", notify_text(arg)], None
    argv = build_argv(sub, arg)
    env = None
    if cell is not None:
        if sub not in CELL_SUBS:
            raise Refused("для одной ячейки эта команда не разрешена")
        env = dict(os.environ, VAMPN_CELL=_small_int(str(cell), SWAP_MIN, CELL_MAX, "плохой номер ячейки"))
    return [VAMPN] + argv, env


# ---------- база ----------
def mysql_cmd():
    custom = os.environ.get("VAMPN_JOBS_MYSQL")   # для проверок: свой mysql вместо контейнера
    if custom:
        return custom.split()
    return ["docker", "exec", "-i", CONTAINER, "sh", "-c",
            'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" --default-character-set=utf8mb4 -B -N -r']


def sql(query, fetch=False):
    r = subprocess.run(mysql_cmd(), input=query, capture_output=True, text=True, timeout=60)
    if r.returncode != 0:
        raise RuntimeError("mysql: " + r.stderr.strip()[:300])
    return [ln.split("\t") for ln in r.stdout.splitlines()] if fetch else None


def hexs(text):
    """Текст в SQL без экранирования: шестнадцатеричная строка, перекодированная в utf8mb4."""
    b = (text or "").encode("utf-8", "replace")
    return "CONVERT(0x%s USING utf8mb4)" % b.hex() if b else "''"


def clean(text):
    return ANSI_RE.sub("", text or "")[:MAX_OUTPUT]


def claim(busy):
    """Забрать до BATCH ждущих заданий. Исполнитель один, поэтому «running с этой секундой» - наши (кроме уже идущих)."""
    rows = sql("SET @t := UTC_TIMESTAMP();\n"
               "UPDATE jobs SET status='running', started_at=@t WHERE status='queued' ORDER BY id LIMIT %d;\n"
               "SELECT id, sub, HEX(arg), IFNULL(cell,''), has_stdin, timeout_s FROM jobs "
               "WHERE status='running' AND started_at=@t ORDER BY id;" % BATCH, fetch=True)
    out = []
    for r in rows:
        if len(r) < 6 or not r[0].isdigit() or int(r[0]) in busy:
            continue
        out.append({"id": int(r[0]), "sub": r[1], "arg": bytes.fromhex(r[2]).decode("utf-8", "replace") if r[2] else "",
                    "cell": int(r[3]) if r[3].isdigit() else None, "stdin": r[4] == "1",
                    "timeout": max(1, min(int(r[5]) if r[5].isdigit() else 180, TIMEOUT_MAX))})
    return out


def finish(job_id, status, code, out, err):
    sql("UPDATE jobs SET status='%s', exit_code=%s, output=%s, error=%s, finished_at=UTC_TIMESTAMP() WHERE id=%d;"
        % (status, "NULL" if code is None else int(code), hexs(clean(out)), hexs(clean(err)), job_id))


def read_secret(job_id):
    path = os.path.join(JOBS_DIR, "%d.in" % job_id)
    try:
        with open(path, "r", encoding="utf-8") as f:
            return f.read()
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def execute(job):
    """Выполнить одно задание и записать итог. Отказ белого списка - failed с причиной, vampn не запускается."""
    jid = job["id"]
    try:
        stdin = read_secret(jid) if job["stdin"] else None
    except OSError:
        finish(jid, "failed", None, "", "секрет для задания не найден (файл %d.in)" % jid)
        return
    try:
        cmd, env = job_argv(job["sub"], job["arg"], job["cell"])
    except Refused as exc:
        finish(jid, "failed", None, "", "отказ: %s" % exc)
        log("задание #%d %s: отказ (%s)" % (jid, job["sub"], exc))
        return
    try:
        p = subprocess.run(cmd, input=stdin, stdin=None if stdin is not None else subprocess.DEVNULL,
                           capture_output=True, text=True, timeout=job["timeout"], env=env)
        finish(jid, "done", p.returncode, p.stdout, p.stderr)
    except subprocess.TimeoutExpired as exc:
        finish(jid, "failed", None, exc.stdout if isinstance(exc.stdout, str) else "",
               "команда не завершилась за %d с" % job["timeout"])
    except OSError as exc:
        finish(jid, "failed", None, "", "не удалось запустить: %s" % exc.__class__.__name__)


def log(text):
    print(time.strftime("%Y-%m-%d %H:%M:%S ") + text, flush=True)


def recover():
    """После перезапуска исполнителя: задания, которые шли у прежнего, не повторяются (могли выполниться наполовину)."""
    sql("UPDATE jobs SET status='failed', error='исполнитель заданий перезапущен во время выполнения', finished_at=UTC_TIMESTAMP() "
        "WHERE status='running';")


def sweep_secrets():
    now = time.time()
    try:
        names = os.listdir(JOBS_DIR)
    except OSError:
        return
    for n in names:
        if n.endswith(".in"):
            p = os.path.join(JOBS_DIR, n)
            try:
                if now - os.stat(p).st_mtime > STALE_SECRET:
                    os.unlink(p)
            except OSError:
                pass


def wake_mtime():
    try:
        return os.stat(os.path.join(JOBS_DIR, "wake")).st_mtime_ns
    except OSError:
        return 0


def run_loop(once=False):
    busy, lock = set(), threading.Lock()
    sem = threading.Semaphore(PARALLEL)
    if not once:
        recover()
        log("исполнитель заданий запущен: до %d одновременно, каталог %s" % (PARALLEL, JOBS_DIR))

    def worker(job):
        try:
            execute(job)
        except Exception as exc:   # база недоступна и т.п.: задание остаётся running, после перезапуска станет failed
            log("задание #%d: %s" % (job["id"], exc))
        finally:
            with lock:
                busy.discard(job["id"])
            sem.release()

    last_wake, last_check, last_sweep = None, 0.0, 0.0
    threads = []
    while True:
        w = wake_mtime()
        now = time.monotonic()
        if w != last_wake or now - last_check >= IDLE_CHECK:
            last_wake, last_check = w, now
            try:
                with lock:
                    taken = set(busy)
                jobs = claim(taken)
            except Exception as exc:
                log("журнал заданий недоступен: %s" % exc)
                if once:
                    return 1
                time.sleep(5)
                continue
            for job in jobs:
                sem.acquire()
                with lock:
                    busy.add(job["id"])
                log("задание #%d: %s %s%s" % (job["id"], job["sub"], "(секрет)" if job["stdin"] else job["arg"][:80],
                                               " ячейка %d" % job["cell"] if job["cell"] else ""))
                t = threading.Thread(target=worker, args=(job,), daemon=True)
                t.start()
                threads.append(t)
            if once and not jobs:
                for t in threads:
                    t.join()
                return 0
            if jobs:
                last_wake = None   # могли остаться ещё: сразу проверить снова
                continue
        if now - last_sweep > 60:
            last_sweep = now
            sweep_secrets()
        threads = [t for t in threads if t.is_alive()]
        time.sleep(0.2)


def status():
    for r in sql("SELECT status, COUNT(*) FROM jobs GROUP BY status ORDER BY status;", fetch=True):
        print("%-10s %s" % tuple(r[:2]))
    print()
    for r in sql("SELECT id, created_at, status, IFNULL(exit_code,'-'), source, IFNULL(requested_by,'-'), sub, LEFT(arg,60), "
                 "IFNULL(cell,'') FROM jobs ORDER BY id DESC LIMIT 15;", fetch=True):
        print(" ".join(r))
    return 0


def selftest():
    ok = [("status", "", None), ("link", "ivan", None), ("rotate", "--force", 2), ("reboot", "hard", 3), ("emergency", "on", None),
          ("account-add", "third", None), ("emergency-add", "8.8.8.8 2222", None), ("notify", "🗳 тест", None),
          ("cellname", "3 vampn-ams", None), ("celltest", "1", None), ("celldel", "1", None), ("celldel", "30", None), ("cellname", "1 main-ams", None)]
    bad = [("link", "$(id)", None), ("rotate", "3", None), ("bash", "-c id", None), ("link", "ivan", 2), ("status", "", 31),
           ("celldel", "0", None), ("celldel", "31", None), ("celldel", "01", None), ("celldel", "1 2", None), ("celldel", "", None),
           ("adopt", "10.0.0.1", None), ("notify", "", None), ("add", "-x a@b.cd", None),
           ("cellname", "0 x", None), ("cellname", "1 a b", None), ("cellname", "2 a b", None), ("cellname", "2 -x", None), ("cellname", "2 Ам", None),
           ("celltest", "0", None), ("celltest", "2 --x", None), ("celltest", "2", 2)]
    for sub, arg, cell in ok:
        cmd, env = job_argv(sub, arg, cell)
        assert cmd[0] in (VAMPN,) or cmd[1:3] == ["notify", "alerts"], cmd
        assert (env or {}).get("VAMPN_CELL") == (str(cell) if cell else None), (sub, env and env.get("VAMPN_CELL"))
    for sub, arg, cell in bad:
        try:
            job_argv(sub, arg, cell)
        except Refused:
            continue
        raise AssertionError("пропущено: %s %r %s" % (sub, arg, cell))
    assert job_argv("account-add", "third", None)[0] == [VAMPN, "account", "add", "third"]
    assert job_argv("cellname", "3 vampn-ams", None)[0] == [VAMPN, "cellname", "3", "vampn-ams"]
    assert job_argv("cellname", "1 main-ams", None)[0] == [VAMPN, "cellname", "1", "main-ams"]
    assert job_argv("celldel", "1", None)[0] == [VAMPN, "celldel", "1", "--yes"]
    assert job_argv("celltest", "2", None)[0] == [VAMPN, "celltest", "2", "--json"]
    assert job_argv("notify", "a\x07b", None)[0][3] == "a b"
    assert job_argv("owncell-add", "8.8.8.8 o@x.io", None)[0] == [VAMPN, "owncell", "add", "8.8.8.8", "--owner", "o@x.io"]
    assert job_argv("owncell-add", "8.8.8.8 o@x.io 2222 deploy", None)[0][5:] == ["o@x.io", "--port", "2222", "--login", "deploy"]
    assert job_argv("owncell-list", "", None)[0] == [VAMPN, "owncell", "list", "--json"]
    assert job_argv("owncell-key", "5 k1 o@x.io", None)[0] == [VAMPN, "owncell", "key", "5", "k1", "o@x.io"]
    assert job_argv("owncell-del", "5", None)[0] == [VAMPN, "owncell", "del", "5", "--yes"]
    assert job_argv("pin", "ivan 5", None)[0] == [VAMPN, "pin", "ivan", "5"]
    assert job_argv("pins", "", None)[0] == [VAMPN, "pins", "--json"]
    for sub, arg in (("owncell-add", "10.0.0.1 o@x.io"), ("owncell-add", "8.8.8.8 -o@x"), ("owncell-add", "8.8.8.8 o@x.io 22 Root"),
                     ("owncell-add", "8.8.8.8 o@x.io 99999"), ("owncell-add", "8.8.8.8"), ("owncell-key", "1 k o@x.io"), ("owncell-key", "5 -k o@x.io"),
                     ("owncell-del", "5 --force"), ("pin", "ivan"), ("pin", "$(id) 5"), ("unpin", "-x"), ("pins", "x"), ("owncell-status", "1.1.1.1 x")):
        try:
            job_argv(sub, arg, None)
        except Refused:
            continue
        raise AssertionError("пропущено: %s %r" % (sub, arg))
    print("selftest: ok")
    return 0


def main():
    ap = argparse.ArgumentParser(prog="vampn jobs")
    ap.add_argument("cmd", nargs="?", default="status", choices=["run", "once", "status", "selftest"])
    a = ap.parse_args()
    if a.cmd == "selftest":
        return selftest()
    if a.cmd == "status":
        return status()
    os.makedirs(JOBS_DIR, exist_ok=True)
    return run_loop(once=a.cmd == "once")


if __name__ == "__main__":
    sys.exit(main())
