"""Аварийный сервер: разбор состояния от `vampn emergency status --json` и проверка секрета для подключения (пароль root или ключ ssh)."""
import base64
import json
import re
import struct

from .errors import BadRequest, CommandFailed

PASSWORD_MAX = 1024
KEY_MAX = 20000                      # столько читает и сам vampn (head -c 20000)
JOB_STATES = ("idle", "queued", "running", "ok", "failed")
_BEGIN = re.compile(r"^-----BEGIN ([A-Z0-9 ]*)PRIVATE KEY-----\s*$")
_TEXT_MAX = 500


def _text(value):
    return value[:_TEXT_MAX] if isinstance(value, str) else None


def _int(value):
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def parse_status(out: str) -> dict:
    """Одна строка JSON от vampn; в ответ API попадают только известные поля нужных типов."""
    line = next((l.strip() for l in reversed(out.splitlines()) if l.strip().startswith("{")), "")
    try:
        raw = json.loads(line)
        if not isinstance(raw, dict):
            raise ValueError
    except ValueError:
        raise CommandFailed("vampn на homeserv не отдал состояние аварийного сервера: скрипт старой версии, обновите его (vampn deploy)")
    job = raw.get("job") if isinstance(raw.get("job"), dict) else {}
    state = job.get("state") if job.get("state") in JOB_STATES else "idle"
    test = raw.get("last_test") if isinstance(raw.get("last_test"), dict) else None
    connected = raw.get("connected") is True
    return {
        "connected": connected,
        "host": _text(raw.get("host")) if connected else None,
        "ssh_port": _int(raw.get("ssh_port")) if connected else None,
        "os": _text(raw.get("os")),
        "firewall": _text(raw.get("firewall")),
        "added": _int(raw.get("added")),                 # когда подключён, секунды Unix
        "active": raw.get("active") is True,             # аварийный режим сейчас включён
        "script_current": raw.get("script_current") if isinstance(raw.get("script_current"), bool) else None,
        "job": {"kind": _text(job.get("kind")), "state": state, "step": _text(job.get("step")),
                "message": _text(job.get("message")), "updated": _int(job.get("updated"))},
        "last_test": None if not test else {"ts": _int(test.get("ts")), "ok": test.get("ok") is True, "message": _text(test.get("message"))},
    }


def _openssh_has_passphrase(body: str) -> bool:
    """Ключ нового формата (BEGIN OPENSSH PRIVATE KEY): имя шифра «none» - ключ без парольной фразы."""
    try:
        raw = base64.b64decode("".join(body.split()), validate=False)
    except ValueError:
        return False
    magic = b"openssh-key-v1\x00"
    if not raw.startswith(magic) or len(raw) < len(magic) + 4:
        return False
    (n,) = struct.unpack(">I", raw[len(magic):len(magic) + 4])
    return raw[len(magic) + 4:len(magic) + 4 + n] != b"none"


def prepare_secret(secret: str):
    """(текст для stdin vampn, вид: password|key). Пароль - одна строка; ключ - PEM без парольной фразы. Текст секрета в ошибки не попадает."""
    text = secret.replace("\r", "")
    if not text.strip():
        raise BadRequest("нужен пароль root или приватный ключ ssh")
    if "-----BEGIN " in text:
        if len(text) > KEY_MAX:
            raise BadRequest("ключ слишком длинный")
        lines = [l for l in text.strip().split("\n")]
        m = _BEGIN.match(lines[0].strip())
        if not m or not lines[-1].strip().startswith("-----END ") or "PRIVATE KEY-----" not in lines[-1]:
            raise BadRequest("это не похоже на приватный ключ ssh: нужен весь файл от строки BEGIN до END")
        body = "\n".join(l for l in lines[1:-1] if ":" not in l)
        if any(l.startswith("Proc-Type:") and "ENCRYPTED" in l for l in lines[1:-1]) or m.group(1).strip() == "ENCRYPTED":
            raise BadRequest("ключ защищён парольной фразой: нужен ключ без неё")
        if m.group(1).strip() == "OPENSSH" and _openssh_has_passphrase(body):
            raise BadRequest("ключ защищён парольной фразой: нужен ключ без неё")
        return "\n".join(l.strip() for l in lines) + "\n", "key"
    text = text.rstrip("\n")
    if "\n" in text:
        raise BadRequest("пароль не может состоять из нескольких строк")
    if len(text) > PASSWORD_MAX:
        raise BadRequest("пароль слишком длинный")
    return text + "\n", "password"
