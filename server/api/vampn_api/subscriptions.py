"""Подписка vampn: тарифы, состояние учётки, красивые имена, чеки, письма о сроке и отзыв ключа после срока.

Запуск по таймеру (deploy/vampn-subs.timer): python3 -m vampn_api.subscriptions
"""
import base64
import binascii
import calendar
import logging
import os
import secrets
from datetime import datetime, timedelta

from .errors import ApiError, BadRequest, TooLarge
from .store import PAY_REASONS

log = logging.getLogger("vampn_api.subs")

# месяцев -> цена за месяц, рублей
PLANS = {1: 250, 3: 200, 12: 180}
REMIND_DAYS = 3

# Состояния учётки для приложения:
#   admin - суперадмин, окна оплаты нет никогда; exempt - отмечен админом «без подписки»;
#   active - оплачено (paid_until в будущем); unpaid - ключ работает, но срока нет или он прошёл (старые пользователи);
#   pending - почта подтверждена, ждём чек; suspended - ключ отключён: чек не подтвердился или срок закончился.
ALLOWED_STATES = ("admin", "exempt", "active")

ADJECTIVES = (
    "amber", "aqua", "azure", "bold", "brave", "bright", "calm", "coral", "cosmic", "crisp", "dawn", "dusky",
    "ember", "frosty", "gentle", "golden", "happy", "honey", "ivory", "jade", "jolly", "keen", "lucky", "lunar",
    "maple", "merry", "minty", "misty", "noble", "ocean", "olive", "pearl", "polar", "quiet", "rapid", "ruby",
    "sage", "silent", "silver", "snowy", "solar", "sunny", "swift", "topaz", "velvet", "vivid", "warm", "wild",
    "witty", "zesty",
)
NOUNS = (
    "badger", "bear", "bison", "crane", "deer", "dolphin", "eagle", "falcon", "ferret", "finch", "fox", "gecko",
    "heron", "ibis", "jaguar", "koala", "lark", "lemur", "lion", "lynx", "marten", "mink", "moose", "newt",
    "orca", "otter", "owl", "panda", "puffin", "quail", "raven", "robin", "sable", "seal", "sparrow", "stork",
    "swan", "tiger", "toucan", "trout", "walrus", "whale", "wolf", "wren", "yak", "zebra",
)
NAME_MAX = 15  # имя ключа = имя туннеля на телефоне (до 15 символов)

# сигнатуры картинок: тип -> (расширение, проверка начала файла)
RECEIPT_TYPES = {
    "image/jpeg": ("jpg", lambda b: b[:3] == b"\xff\xd8\xff"),
    "image/png": ("png", lambda b: b[:8] == b"\x89PNG\r\n\x1a\n"),
    "image/webp": ("webp", lambda b: b[:4] == b"RIFF" and b[8:12] == b"WEBP"),
    "image/heic": ("heic", lambda b: b[4:8] == b"ftyp" and b[8:12] in (b"heic", b"heix", b"mif1", b"msf1", b"hevc")),
}


def plans_view():
    return [{"months": m, "per_month": p, "total": m * p} for m, p in sorted(PLANS.items())]


def plan_total(months):
    if months not in PLANS:
        raise BadRequest("нет такого тарифа")
    return months * PLANS[months]


def add_months(start: datetime, months: int) -> datetime:
    """Календарные месяцы: 31 января + 1 месяц = 28/29 февраля."""
    total = start.month - 1 + months
    year, month = start.year + total // 12, total % 12 + 1
    day = min(start.day, calendar.monthrange(year, month)[1])
    return start.replace(year=year, month=month, day=day)


def account_state(user, now):
    if user.get("role") == "admin":
        return "admin"
    if user.get("subscription_exempt"):
        return "exempt"
    if not user.get("active"):
        return "pending" if user.get("revoked_reason") == "awaiting_payment" else "suspended"
    paid = user.get("paid_until")
    return "active" if paid and paid > now else "unpaid"


def subscription_view(user, now):
    paid = user.get("paid_until")
    return {"state": account_state(user, now), "paid_until": paid.isoformat() + "Z" if paid else None,
            "exempt": bool(user.get("subscription_exempt"))}


def can_log_in(user):
    return bool(user) and (bool(user.get("active")) or user.get("revoked_reason") in PAY_REASONS)


def pretty_name(taken, rnd=None):
    """Красивое уникальное имя вида amber-fox (латиница, до 15 символов). taken(name) -> занято ли."""
    rnd = rnd or secrets.SystemRandom()
    pairs = [(a, n) for a in ADJECTIVES for n in NOUNS if len(a) + 1 + len(n) <= NAME_MAX]
    for _ in range(60):
        a, n = rnd.choice(pairs)
        name = "%s-%s" % (a, n)
        if not taken(name):
            return name
    for _ in range(200):
        a, n = rnd.choice(pairs)
        name = ("%s-%s" % (a, n))[:NAME_MAX - 2] + "%02d" % rnd.randrange(100)
        if not taken(name):
            return name
    raise ApiError("не удалось подобрать свободное имя, повторите")


def decode_receipt(image_b64, mime, max_bytes):
    """base64 картинки -> (байты, тип, расширение); проверяет тип по содержимому, а не только по заявленному."""
    mime = (mime or "").lower().strip()
    if mime == "image/jpg":
        mime = "image/jpeg"
    if mime not in RECEIPT_TYPES:
        raise BadRequest("чек должен быть картинкой: JPEG, PNG, WEBP или HEIC")
    text = (image_b64 or "").strip()
    if "," in text[:64] and text.startswith("data:"):
        text = text.split(",", 1)[1]
    if len(text) > (max_bytes * 4) // 3 + 8:
        raise TooLarge("картинка слишком большая: до %d МБ" % (max_bytes // (1024 * 1024)))
    try:
        data = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError):
        raise BadRequest("картинка повреждена")
    if not data:
        raise BadRequest("пустая картинка")
    if len(data) > max_bytes:
        raise TooLarge("картинка слишком большая: до %d МБ" % (max_bytes // (1024 * 1024)))
    ext, check = RECEIPT_TYPES[mime]
    if not check(data):
        raise BadRequest("файл не похож на картинку %s" % ext.upper())
    return data, mime, ext


def save_receipt(directory, order_id, data, ext):
    os.makedirs(directory, mode=0o700, exist_ok=True)
    name = "order-%d-%s.%s" % (order_id, secrets.token_hex(8), ext)
    path = os.path.join(directory, name)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    return name


def receipt_path(directory, file_name):
    """Путь к чеку только внутри каталога чеков (имя берётся из базы, но проверяется всё равно)."""
    if not file_name or "/" in file_name or "\\" in file_name or file_name.startswith("."):
        return None
    path = os.path.join(directory, file_name)
    return path if os.path.isfile(path) else None


def _keys_word(names):
    return ("ключа «%s»" if len(names) == 1 else "ключей «%s»") % "», «".join(names)


def remind_text(names, paid_until):
    if isinstance(names, str):
        names = [names]
    return ("Подписка vampn для %s заканчивается %s (UTC).\n\n"
            "Продлить можно в приложении vampn: экран ключей, «продлить подписку». "
            "После окончания срока %s, а после оплаты заработает снова.\n"
            % (_keys_word(names), paid_until.strftime("%d.%m.%Y %H:%M"), "ключ отключится" if len(names) == 1 else "ключи отключатся"))


def expired_text(names):
    if isinstance(names, str):
        names = [names]
    return ("Подписка vampn для %s закончилась, %s.\n\n"
            "Продлить подписку можно в приложении vampn: после оплаты ключ придёт снова.\n"
            % (_keys_word(names), "ключ отключён" if len(names) == 1 else "ключи отключены"))


def _by_email(rows):
    groups = {}
    for u in rows:
        groups.setdefault(u["email"], []).append(u)
    return groups


def tick(store, runner, mailer, now, max_revokes=20):
    """Письма за REMIND_DAYS дней до конца срока и отключение ключей с истёкшим сроком. Возвращает (напомнили, отключили).

    Подписка - про человека (почту): одно письмо на почту, даже если ключей у него несколько."""
    reminded = 0
    for email, rows in _by_email(store.subscriptions_to_remind(now, now + timedelta(days=REMIND_DAYS))).items():
        mailer.send_text(email, "vampn: подписка скоро закончится", remind_text([u["name"] for u in rows], min(u["paid_until"] for u in rows)))
        for u in rows:
            store.mark_reminded(u["id"], now)
        reminded += 1
    revoked = 0
    for email, rows in _by_email(store.subscriptions_expired(now)[:max_revokes]).items():
        for u in rows:
            suspend(store, runner, u["name"], u["id"], "subscription_expired", now)
            revoked += 1
        mailer.send_text(email, "vampn: подписка закончилась", expired_text([u["name"] for u in rows]))
    return reminded, revoked


def suspend(store, runner, name, user_id, reason, now):
    """Отключить ключ за неоплату, оставив вход в приложение.

    Строка убирается из users.conf сразу командой vampn del (файл и база согласны, лимит синхронизации на
    удаления не задевается); если команда не прошла, отключит синхронизация по пометке в базе.
    """
    try:
        runner.run_ok("del", name, timeout=180)
    except ApiError as exc:
        log.warning("vampn del %s не прошёл (%s): ключ отключит синхронизация", name, exc.message)
    store.revoke_user(name, reason, now)
    store.add_event(user_id, "revoked", None, reason, "app")


def activate(store, runner, user, now):
    """Включить ключ после оплаты: vampn add (ключ уходит на почту сразу), иначе - пометка в базе для синхронизации."""
    note = ""
    if not user["active"]:
        try:
            note = runner.run_ok("add", "%s %s" % (user["name"], user["email"]), timeout=180).strip()
        except ApiError as exc:
            log.warning("vampn add %s не прошёл (%s): ключ добавит синхронизация", user["name"], exc.message)
        store.restore_user(user["name"], user["email"])
        store.add_event(user["id"], "restored", None, user["email"], "app")
    return note or "ключ придёт на почту в течение минуты"


def main():
    from .commands import VampnRunner
    from .config import load_settings
    from .mailer import SmtpMailer
    from .store import MySQLStore, utcnow

    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    s = load_settings()
    reminded, revoked = tick(MySQLStore(s), VampnRunner(s.vampn_bin, s.command_timeout, s.use_sudo), SmtpMailer(s), utcnow())
    log.info("подписки: напомнили %d, отключили %d", reminded, revoked)


if __name__ == "__main__":
    main()
