"""Ключи человека и передача ключа другу.

Человек - это почта. У него до KEY_LIMIT действующих ключей (каждый ключ - отдельный пользователь vampn со своей
строкой в users.conf). Новый ключ появляется кнопкой «новый ключ», пока ключей меньше трёх; перевыпуск всегда заменяет
выбранный ключ новым, а старый остаётся в истории отозванным (revoked_reason='replaced').

Ключ AmneziaWG работает только на одном устройстве одновременно, поэтому ключ передаётся другу целиком: пока он у друга,
владелец его не включает и не получает. Когда ключ возвращается владельцу (забрал сам или друг вернул), он перевыпускается,
и копия у друга перестаёт работать.
"""
import hashlib
import re
import secrets
from datetime import timedelta

from .store import PAY_REASONS

KEY_LIMIT = 3
QR_TTL = timedelta(minutes=10)
QR_PREFIX = "vampn://share/"
TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")

LIVE = ("offered", "accepted")
ENDED = ("declined", "returned", "recalled", "revoked", "expired", "cancelled")


def in_pool(user) -> bool:
    """Ключ считается в тройке, пока он работает или отключён только из-за оплаты (после оплаты включится снова)."""
    return bool(user) and (bool(user.get("active")) or user.get("revoked_reason") in PAY_REASONS)


def pool(keys) -> list:
    return [k for k in keys if in_pool(k)]


def limit_for(is_admin: bool):
    """Суперадмину лимита нет."""
    return None if is_admin else KEY_LIMIT


def inherited_subscription(keys):
    """Срок и «без подписки» для нового ключа: как у остальных ключей человека."""
    live = pool(keys)
    exempt = any(k.get("subscription_exempt") for k in live)
    paid = max((k["paid_until"] for k in live if k.get("paid_until")), default=None)
    return exempt, paid


def new_token():
    token = secrets.token_urlsafe(18)
    return token, token_hash(token)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def token_from_text(text: str):
    """Код из QR: «vampn://share/КОД» или сам КОД. None - это не код ключа vampn."""
    text = (text or "").strip()
    if text.startswith(QR_PREFIX):
        text = text[len(QR_PREFIX):]
    text = text.strip("/")
    return text if TOKEN_RE.match(text) else None


def live_qr_expired(share, now) -> bool:
    return share["via"] == "qr" and share["status"] == "offered" and (not share["token_expires_at"] or share["token_expires_at"] <= now)


def profile(user):
    """Имя ключа, как его видит человек: «ячейка-пользователь» (vampn1-anna), так же называется профиль в AmneziaVPN.
    Ячейку заносит vampn users sync из users.conf; пока её нет (ключ только что выпущен) - None, показывается имя."""
    cell = (user or {}).get("cell")
    return "vampn%d-%s" % (int(cell), user["name"]) if cell else None
