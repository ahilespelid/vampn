"""Запуск команд vampn на homeserv. Разрешён только фиксированный список, имена проверяются."""
import ipaddress
import os
import re
import subprocess
from dataclasses import dataclass
from typing import Optional

from .errors import BadRequest, CommandFailed
from .security import valid_email, valid_name

ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
MAX_OUTPUT = 20000
ROTATE_ARGS = ("", "--force", "1", "2", "--force 1", "--force 2")
ACCT_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,23}$")   # имя кабинета хостинга (как в vampn account)
CELL_MIN, CELL_MAX = 2, 30                    # ячейку 1 удалить нельзя; верхняя граница совпадает со строками sudoers
SWAP_MIN = 1                                  # заменить сервер можно и у ячейки 1 (удалить её нельзя)
MOVE_MAX_NAMES = 50                           # сколько пользователей переносить за один раз
HOURS_MAX = 720                               # порог «отвалившегося» в rescue и adopt, часов (до 30 суток)
_MAIL_ARG = re.compile(r"^[A-Za-z0-9._%+][A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+$")   # почта в аргументе команды: ни пробелов, ни ведущего дефиса
ALERT_TEST_ARG = "test"                                        # единственное, с чем API вызывает vampn alert
# Команды, которые vampn умеет выполнять для одной ячейки (VAMPN_CELL=N); остальные работают сразу со всем homeserv.
CELL_SUBS = ("status", "rotate", "reboot", "users", "mirror", "sync", "resendall")


def _cell_number(arg: str, lo: int) -> str:
    if not arg.isascii() or not arg.isdigit() or not (lo <= int(arg) <= CELL_MAX) or str(int(arg)) != arg:
        raise BadRequest("плохой номер ячейки")
    return arg


def _small_int(text: str, lo: int, hi: int, what: str) -> str:
    """Целое без знака, без ведущих нулей и не-ASCII цифр, в границах lo..hi."""
    if not text.isascii() or not text.isdigit() or str(int(text)) != text or not (lo <= int(text) <= hi):
        raise BadRequest(what)
    return text


def _public_ipv4(text: str) -> str:
    """IPv4 в точечной записи без лишнего: сервер для adopt должен быть доступен из интернета."""
    try:
        ip = ipaddress.IPv4Address(text)
    except ValueError:
        raise BadRequest("плохой IP-адрес")
    if str(ip) != text or ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified:
        raise BadRequest("нужен публичный IPv4-адрес сервера")
    return text


@dataclass
class Result:
    code: int
    out: str
    err: str


def build_argv(sub: str, arg: str = "") -> list:
    """Список аргументов vampn для разрешённой подкоманды; иначе BadRequest."""
    if sub in ("status", "server", "list", "resendall", "mailstatus"):
        if arg:
            raise BadRequest("команда без аргументов")
        return [sub]
    if sub in ("link", "keyconf", "resend", "reissue", "del"):
        if not valid_name(arg):
            raise BadRequest("плохое имя пользователя")
        return [sub, arg]
    if sub == "rotate":
        # смена IP: на активном кабинете (без номера) или на выбранном: 1 основной, 2 запасной
        if arg not in ROTATE_ARGS:
            raise BadRequest("недопустимый параметр")
        return [sub] + arg.split()
    if sub == "use":
        # перевести туннель на кабинет 1 (основной) или 2 (запасной), IP не меняется
        if arg not in ("1", "2"):
            raise BadRequest("недопустимый параметр")
        return [sub, arg]
    if sub == "reboot":
        if arg not in ("", "hard"):
            raise BadRequest("недопустимый параметр")
        return [sub] + ([arg] if arg else [])
    if sub == "emergency":
        if arg not in ("on", "off", "status"):
            raise BadRequest("недопустимый параметр")
        return [sub, arg]
    # ---- аварийный сервер как необязательное дополнение (только суперадмин; доступ проверяет main.py) ----
    if sub in ("emergency-status", "emergency-test", "emergency-del"):
        if arg:
            raise BadRequest("команда без аргументов")
        return ["emergency", "status", "--json"] if sub == "emergency-status" else ["emergency", sub.split("-", 1)[1]]
    if sub == "emergency-add":
        # «IP [ПОРТ]»: пароль root или ключ ssh vampn читает со стандартного ввода (в argv их нет); порт ssh по умолчанию 22
        parts = arg.split()
        if not parts or len(parts) > 2:
            raise BadRequest("нужен IP сервера и, если нужно, порт ssh")
        out = ["emergency", "add", _public_ipv4(parts[0])]
        if len(parts) == 2:
            out += ["--port", _small_int(parts[1], 1, 65535, "порт ssh: от 1 до 65535")]
        return out
    # ---- ячейки и аренда серверов (только суперадмин; доступ проверяет main.py) ----
    if sub == "cells":
        if arg:
            raise BadRequest("команда без аргументов")
        return [sub]
    if sub == "spawnstatus":
        if arg:
            raise BadRequest("команда без аргументов")
        return [sub, "40"]
    if sub == "spawn":
        # арендует платный сервер; пустой аргумент - кабинет по умолчанию
        if arg and not ACCT_RE.match(arg):
            raise BadRequest("плохое имя кабинета")
        return [sub] + ([arg] if arg else [])
    if sub == "account-list":
        if arg:
            raise BadRequest("команда без аргументов")
        return ["account", "list", "--tsv"]
    if sub in ("account-add", "account-default", "account-del"):
        if not ACCT_RE.match(arg):
            raise BadRequest("плохое имя кабинета")
        return ["account", sub.split("-", 1)[1], arg]
    if sub == "celldel":
        # без --force: ячейку с пользователями vampn не удалит
        if not arg.isdigit() or not (CELL_MIN <= int(arg) <= CELL_MAX) or str(int(arg)) != arg:
            raise BadRequest("плохой номер ячейки")
        return [sub, arg, "--yes"]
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
            raise BadRequest("команда без аргументов")
        return [sub]
    if sub == "move":
        # «ИМЯ [ИМЯ ...] N»: перенести пользователей в ячейку N (им уйдут новые ключи, старые перестанут работать)
        parts = arg.split()
        if len(parts) < 2 or len(parts) > MOVE_MAX_NAMES + 1:
            raise BadRequest("нужны имена пользователей и номер ячейки")
        names = parts[:-1]
        if any(not valid_name(n) or n.startswith("-") for n in names) or len(set(names)) != len(names):
            raise BadRequest("плохое имя пользователя")
        return [sub] + names + [_small_int(parts[-1], SWAP_MIN, CELL_MAX, "плохой номер ячейки")]
    if sub == "add":
        # «ИМЯ ПОЧТА [N]»: завести пользователя в ячейку N (без номера - в самую свободную); ключ уйдёт на почту
        parts = arg.split()
        if len(parts) not in (2, 3):
            raise BadRequest("нужны имя, почта и, по желанию, номер ячейки")
        name, email = parts[0], parts[1]
        if not valid_name(name) or name.startswith("-"):
            raise BadRequest("плохое имя пользователя")
        if not valid_email(email) or not _MAIL_ARG.match(email):
            raise BadRequest("плохая почта")
        return [sub, name, email] + ([_small_int(parts[2], SWAP_MIN, CELL_MAX, "плохой номер ячейки")] if len(parts) == 3 else [])
    if sub == "mailtest":
        # «ПОЧТА»: тестовое письмо на этот адрес (API подставляет только почту самого суперадмина)
        if not valid_email(arg) or not _MAIL_ARG.match(arg):
            raise BadRequest("плохая почта")
        return [sub, arg]
    if sub == "alert":
        # письмо-тревога на ALERT_EMAIL: только фиксированная проверка, текст письма идёт в stdin
        if arg != ALERT_TEST_ARG:
            raise BadRequest("команда alert разрешена только для проверки")
        return [sub, arg]
    if sub == "rescue":
        # «N [--hours Ч] [--dry]»: перенести отвалившихся из всех ячеек в ячейку N; --dry только показывает, кого перенесёт бы
        parts = arg.split()
        if not parts:
            raise BadRequest("нужен номер ячейки")
        out = [sub, _small_int(parts[0], SWAP_MIN, CELL_MAX, "плохой номер ячейки")]
        rest = parts[1:]
        if len(rest) >= 2 and rest[0] == "--hours":
            out += ["--hours", _small_int(rest[1], 1, HOURS_MAX, "порог: от 1 до %d часов" % HOURS_MAX)]
            rest = rest[2:]
        if rest == ["--dry"]:
            out.append("--dry")
        elif rest:
            raise BadRequest("недопустимый параметр")
        return out
    if sub == "adopt":
        # «IP [--hours Ч | --no-rescue]»: сервер после vampn init становится ячейкой
        parts = arg.split()
        if not parts:
            raise BadRequest("нужен IP сервера")
        out = [sub, _public_ipv4(parts[0])]
        rest = parts[1:]
        if len(rest) == 2 and rest[0] == "--hours":
            out += ["--hours", _small_int(rest[1], 1, HOURS_MAX, "порог: от 1 до %d часов" % HOURS_MAX)]
        elif rest == ["--no-rescue"]:
            out.append("--no-rescue")
        elif rest:
            raise BadRequest("недопустимый параметр")
        return out
    raise BadRequest("команда не разрешена")


class VampnRunner:
    def __init__(self, binary: str, timeout: int = 180, use_sudo: bool = True):
        self.binary, self.timeout, self.use_sudo = binary, timeout, use_sudo

    def run(self, sub: str, arg: str = "", timeout: int = 0, stdin: str = "", cell: Optional[int] = None) -> Result:
        """stdin - секрет (токен кабинета): передаётся только через стандартный ввод, в argv и журнал не попадает.
        cell - выполнить команду для одной ячейки (переменная VAMPN_CELL; sudoers сохраняет её через env_keep)."""
        argv = build_argv(sub, arg)
        cmd = (["sudo", "-n"] if self.use_sudo else []) + [self.binary] + argv
        extra = {}
        if cell is not None:
            if sub not in CELL_SUBS:
                raise BadRequest("для одной ячейки эта команда не разрешена")
            extra["env"] = dict(os.environ, VAMPN_CELL=_small_int(str(cell), SWAP_MIN, CELL_MAX, "плохой номер ячейки"))
        try:
            kw = {"input": stdin} if stdin else {"stdin": subprocess.DEVNULL}
            p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout or self.timeout, **kw, **extra)
        except subprocess.TimeoutExpired:
            raise CommandFailed("команда не завершилась за %d с" % (timeout or self.timeout))
        except OSError as exc:
            raise CommandFailed("не удалось запустить vampn: %s" % exc.__class__.__name__)
        clean = lambda s: ANSI_RE.sub("", s)[:MAX_OUTPUT]
        return Result(p.returncode, clean(p.stdout), clean(p.stderr))

    def run_ok(self, sub: str, arg: str = "", stdin: str = "", cell: Optional[int] = None, timeout: int = 0) -> str:
        r = self.run(sub, arg, timeout=timeout, stdin=stdin, cell=cell)
        if r.code != 0:
            raise CommandFailed((r.err or r.out or "vampn вернул ошибку").strip()[:500])
        return r.out


def extract_link(output: str) -> str:
    for line in output.splitlines():
        line = line.strip()
        if line.startswith("vpn://"):
            return line
    raise CommandFailed("в ответе vampn нет ссылки vpn://")
