import logging
import re
from datetime import timedelta
from typing import List, Optional

from fastapi import Depends, FastAPI, Header, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from . import cells, commands, emergency as em, keypool, security, subscriptions as subs
from .auth_service import AuthService, Principal
from .config import Settings, load_settings
from .errors import ApiError, BadRequest, CommandFailed, Conflict, Forbidden, Locked, NotFound, PaymentRequired
from .mailer import NullPush, SmtpMailer
from .store import MySQLStore, utcnow
from .stream import notification_stream

log = logging.getLogger("vampn_api")


class RequestCode(BaseModel):
    email: str = Field(max_length=255)


class Device(BaseModel):
    platform: str = Field(default="android", pattern="^(android|ios)$")
    name: Optional[str] = Field(default=None, max_length=128)
    push_token: Optional[str] = Field(default=None, max_length=512)


class VerifyCode(BaseModel):
    email: str = Field(max_length=255)
    code: str = Field(max_length=8)
    device: Optional[Device] = None


MAIL_TEST_PAUSE = 60                                   # секунд между проверками почты и тревоги из приложения
ALERT_TEST_TEXT = "Проверка тревоги из приложения vampn: если вы читаете это письмо, письма-тревоги доходят.\n"


class NewUser(BaseModel):
    name: str
    email: str
    role: str = Field(default="user", pattern="^(admin|user)$")
    # ячейка, куда положить пользователя: 1..30 - эта, 0 - самая свободная; без поля (старые версии приложения) запись идёт только в базу,
    # синхронизация добавит строку в users.conf, и человек попадёт в ячейку по умолчанию
    cell: Optional[int] = Field(default=None, ge=0, le=30)


class UserPatch(BaseModel):
    email: Optional[str] = None
    role: Optional[str] = Field(default=None, pattern="^(admin|user)$")
    active: Optional[bool] = None
    subscription_exempt: Optional[bool] = None   # «без подписки»: окно оплаты этому пользователю не показывается никогда


class OrderBody(BaseModel):
    months: int
    account: Optional[str] = Field(default=None, max_length=32)   # к какому ключу привязать заказ (срок всё равно общий на все ключи)
    kind: str = Field(default="transfer", pattern="^(transfer|alipay)$")   # перевод по карте/СБП или на Alipay


class NewKeyBody(BaseModel):
    replace: Optional[str] = Field(default=None, max_length=32)   # перевыпуск: какой ключ отозвать взамен нового


class ShareBody(BaseModel):
    email: Optional[str] = Field(default=None, max_length=255)    # передать человеку, который уже есть в приложении
    qr: bool = False                                               # или показать QR-код: друг отсканирует его в своём приложении


class RedeemBody(BaseModel):
    code: str = Field(max_length=200)                              # что прочитал сканер QR


class ReceiptBody(BaseModel):
    image: str = Field(max_length=12_000_000, repr=False)   # скриншот чека, base64
    mime: str = Field(max_length=32)


class RejectBody(BaseModel):
    reason: str = Field(default="", max_length=255)


class MethodBody(BaseModel):
    kind: str = Field(default="transfer", pattern="^(transfer|alipay)$")
    bank: Optional[str] = Field(default=None, max_length=64)      # у Alipay не нужен
    holder_name: str = Field(min_length=1, max_length=128)
    card_number: Optional[str] = Field(default=None, max_length=32)
    sbp_phone: Optional[str] = Field(default=None, max_length=32)
    alipay_account: Optional[str] = Field(default=None, max_length=64)
    active: bool = True


class MethodPatch(BaseModel):
    bank: Optional[str] = Field(default=None, min_length=1, max_length=64)
    holder_name: Optional[str] = Field(default=None, min_length=1, max_length=128)
    card_number: Optional[str] = Field(default=None, max_length=32)
    sbp_phone: Optional[str] = Field(default=None, max_length=32)
    alipay_account: Optional[str] = Field(default=None, max_length=64)
    active: Optional[bool] = None


ALIPAY_BANK = "Alipay"


def clean_alipay(value):
    """Счёт Alipay: телефон с кодом страны, почта или ID (латиница, цифры, + @ . _ -)."""
    if value is None or not value.strip():
        return None
    value = " ".join(value.split())
    if not re.fullmatch(r"[A-Za-z0-9+@._ -]{3,64}", value):
        raise BadRequest("счёт Alipay: телефон с кодом страны, почта или ID")
    return value


def clean_card(value):
    """Номер карты: только цифры, 13-19 штук; пусто - нет карты."""
    if value is None or not value.strip():
        return None
    digits = "".join(ch for ch in value if ch.isdigit())
    if not 13 <= len(digits) <= 19 or any(not (ch.isdigit() or ch in " -") for ch in value.strip()):
        raise BadRequest("номер карты: 13-19 цифр")
    return digits


def clean_phone(value):
    """Телефон для СБП: +7XXXXXXXXXX (8 в начале заменяется на +7)."""
    if value is None or not value.strip():
        return None
    digits = "".join(ch for ch in value if ch.isdigit())
    if len(digits) == 11 and digits[0] in "78":
        return "+7" + digits[1:]
    if len(digits) == 10:
        return "+7" + digits
    raise BadRequest("телефон для СБП: +7 и 10 цифр")


class RotateBody(BaseModel):
    force: bool = False
    server: Optional[int] = Field(default=None, ge=1, le=2)  # кабинет хостинга: 1 основной, 2 запасной; без него - активный


class UseBody(BaseModel):
    server: int = Field(ge=1, le=2)


class RebootBody(BaseModel):
    hard: bool = False


class AccountBody(BaseModel):
    name: str = Field(max_length=24)
    token: str = Field(max_length=4096, repr=False)  # токен API Timeweb: только в stdin vampn, в журнал не попадает


class SpawnBody(BaseModel):
    account: Optional[str] = Field(default=None, max_length=24)


class CellDelBody(BaseModel):
    confirm: bool = False


class BotsBody(BaseModel):
    cell: int


class CellSwapBody(BaseModel):
    confirm: bool = False


class CellRotateBody(BaseModel):
    force: bool = False


class CellRebootBody(BaseModel):
    hard: bool = False


class MoveBody(BaseModel):
    names: List[str] = Field(min_length=1, max_length=50)
    cell: int = Field(ge=1, le=30)
    confirm: bool = False


class RescueBody(BaseModel):
    cell: int = Field(ge=1, le=30)
    hours: Optional[int] = Field(default=None, ge=1, le=720)
    dry: bool = True      # по умолчанию только показать, кого перенесли бы
    confirm: bool = False


class AdoptBody(BaseModel):
    ip: str = Field(max_length=15)
    hours: Optional[int] = Field(default=None, ge=1, le=720)
    rescue: bool = True   # вместе с усыновлением перенести в новую ячейку отвалившихся
    confirm: bool = False


class EmergencyBody(BaseModel):
    mode: str = Field(pattern="^(on|off|status)$")


class EmergencyAddBody(BaseModel):
    host: str = Field(max_length=15)
    port: int = Field(default=22, ge=1, le=65535)    # порт ssh аварийного сервера
    secret: str = Field(default="", repr=False)       # пароль root или приватный ключ ssh: только в stdin vampn, в журнал не попадает


EM_ADD_LIMIT, EM_ADD_WINDOW = 5, 600     # подключений аварийного сервера: не больше 5 за 10 минут (проверка чужого пароля root - не для перебора)
ONLINE_SECONDS = 180  # как в сборщике метрик: подключался за последние 3 минуты


def iso(value):
    return value.isoformat() + "Z" if value else None


def hour_floor(value):
    return value.replace(minute=0, second=0, microsecond=0)


def client_ip(request: Request) -> str:
    xff = request.headers.get("x-forwarded-for")
    if xff:  # за Caddy на этом же хосте: доверяем последнему значению (его добавил прокси)
        return xff.split(",")[-1].strip()[:45] or "unknown"
    return (request.client.host if request.client else "unknown")[:45]


def create_app(settings: Optional[Settings] = None, store=None, mailer=None, runner=None, push=None, now_fn=utcnow) -> FastAPI:
    s = settings or load_settings()
    store = store or MySQLStore(s)
    mailer = mailer or SmtpMailer(s)
    runner = runner or commands.VampnRunner(s.vampn_bin, s.command_timeout, s.use_sudo)
    push = push or NullPush()
    em_add_times: list = []
    auth = AuthService(store, mailer, s, now_fn)
    app = FastAPI(title="vampn API", version="1.0", docs_url=None, redoc_url=None, openapi_url=None)

    @app.exception_handler(ApiError)
    async def api_error(_req, exc: ApiError):
        body = {"error": exc.code, "message": exc.message}
        body.update(exc.extra)
        headers = {"Retry-After": str(exc.extra["retry_after"])} if "retry_after" in exc.extra else None
        return JSONResponse(body, status_code=exc.status, headers=headers)

    def current(authorization: Optional[str] = Header(default=None)) -> Principal:
        token = authorization[7:].strip() if authorization and authorization.lower().startswith("bearer ") else ""
        p = auth.authenticate(token)
        p.token = token
        return p

    def admin(p: Principal = Depends(current)) -> Principal:
        if not p.is_admin:
            raise Forbidden("только для суперадмина")
        return p

    def account_for(p: Principal, name: str) -> dict:
        """Учётка, ключом которой можно управлять: своя (по почте) или любая для админа.

        Свой ключ без оплаченной подписки -> 402: приложение открывает окно выбора подписки и оплаты.
        Суперадмин и отмеченные «без подписки» этого окна не видят никогда.
        """
        if not security.valid_name(name):
            raise BadRequest("плохое имя")
        for a in p.accounts:
            if a["name"] == name:
                state = subs.account_state(a, now_fn())
                if state not in subs.ALLOWED_STATES and not p.is_admin:
                    raise PaymentRequired("нужна подписка", name=a["name"], state=state)
                return a
        if p.is_admin:
            u = store.get_user(name)
            if u and u["active"]:
                return u
        raise NotFound("нет такого пользователя")

    def public_account(a):
        return {"name": a["name"], "profile": keypool.profile(a), "role": a["role"], "subscription": subs.subscription_view(a, now_fn())}

    def user_view(email, accounts):
        """Кто вошёл: учётки (ключи), чужой ключ, которым он сейчас пользуется, и сколько ключей ему предложили."""
        email = security.normalize_email(email)
        role = "admin" if any(a["role"] == "admin" for a in accounts) else "user"
        incoming = live_incoming(email)
        held = next((sh for sh in incoming if sh["status"] == "accepted"), None)
        now = now_fn()
        # свои ключи, которые сейчас у друзей: владелец их не включает (одновременно ключ работает только у одного)
        lent = [a["name"] for a in accounts if a["active"] and held_by_friend(a["id"], now)]
        return {"email": email, "role": role, "accounts": [public_account(a) for a in accounts],
                "shared_key": incoming_view(held) if held else None,
                "offers": len([sh for sh in incoming if sh["status"] == "offered"]), "lent": lent}

    def login_view(email, token, expires, accounts):
        return {"token": token, "expires_at": expires.isoformat() + "Z", "user": user_view(email, accounts)}

    # ---------- ключи человека и передача ключа другу ----------
    def live_incoming(email):
        """Что передали этому человеку (живое): устаревшие QR сюда не попадают, их ищут только по коду."""
        return [sh for sh in store.shares_to(email) if sh["status"] in keypool.LIVE]

    def share_view(sh):
        return {"id": sh["id"], "status": sh["status"], "via": sh["via"], "to_email": sh["to_email"],
                "created_at": iso(sh["created_at"]), "accepted_at": iso(sh["accepted_at"]),
                "expires_at": iso(sh["token_expires_at"]) if sh["via"] == "qr" and sh["status"] == "offered" else None}

    def incoming_view(sh):
        key = store.get_user_by_id(sh["key_user_id"])
        return {"id": sh["id"], "status": sh["status"], "name": key["name"] if key else None, "profile": keypool.profile(key),
                "owner_email": sh["owner_email"],
                "active": bool(key and key["active"]), "created_at": iso(sh["created_at"]), "accepted_at": iso(sh["accepted_at"])}

    def live_share(key_id, now):
        """Живая передача ключа: просроченный QR закрывается здесь же."""
        for sh in store.live_shares_for_keys([key_id]):
            if keypool.live_qr_expired(sh, now):
                store.end_share(sh["id"], "expired", now)
                continue
            return sh
        return None

    def held_by_friend(key_id, now):
        sh = live_share(key_id, now)
        return sh if sh and sh["status"] == "accepted" else None

    def own_key(p: Principal, name: str) -> dict:
        """Свой ключ по имени (из действующих). Чужие ключи - только через передачу, даже у суперадмина."""
        if not security.valid_name(name):
            raise BadRequest("плохое имя")
        key = next((k for k in store.keys_by_email(p.email) if k["name"] == name and keypool.in_pool(k)), None)
        if not key:
            raise NotFound("нет такого ключа")
        return key

    def notify_person(email, title, push_body="Откройте приложение vampn"):
        accs = store.login_accounts_by_email(email)
        if not accs:
            return None
        now = now_fn()
        nid = store.add_notification(accs[0]["id"], None, "info", title, now)
        devices = store.devices_by_email(email)
        if devices and push.send(devices, title, push_body) > 0:
            store.mark_notification(nid, [accs[0]["id"]], "push_sent_at", now_fn())
        return nid

    def reissue_key(acc, issued_by):
        """Перевыпуск того же ключа (новые ключи шифрования): vampn сам отправляет новый ключ на почту владельца."""
        runner.run_ok("reissue", acc["name"])
        now = now_fn()
        # при отправке письма vampn сам заводит ключ и уведомление в базе (хук в его почтовой части): второе не создаём
        recent = store.recent_key_notification(acc["id"], now - timedelta(minutes=2))
        if recent:
            key_id, nid = recent["key_id"], recent["id"]
        else:
            key_id = store.add_key(acc["id"], acc["name"], "reissued", issued_by, now)
            nid = store.add_notification(acc["id"], key_id, "key", "Новый ключ VPN", now)
            store.mark_notification(nid, [acc["id"]], "email_sent_at", now)
        devices = store.devices_by_email(acc["email"])
        if devices and push.send(devices, "Новый ключ VPN", "Откройте приложение, чтобы получить ключ") > 0:
            store.mark_notification(nid, [acc["id"]], "push_sent_at", now_fn())
        return key_id, nid

    def finish_share(sh, status, issued_by):
        """Закрыть передачу. Если ключ был у друга, он возвращается владельцу перевыпущенным: копия у друга перестаёт работать."""
        now = now_fn()
        store.end_share(sh["id"], status, now)
        key = store.get_user_by_id(sh["key_user_id"])
        name = key["name"] if key else "?"
        if sh["status"] == "accepted" and key and key["active"] and status != "revoked":
            try:
                reissue_key(key, issued_by)
            except ApiError as exc:
                log.warning("SHARE #%s: перевыпуск %s не прошёл: %s", sh["id"], name, exc.message)
        to_friend = {"recalled": "Владелец забрал ключ VPN «%s»", "revoked": "Ключ VPN «%s» отозван владельцем",
                     "cancelled": "Владелец отменил передачу ключа VPN «%s»"}
        to_owner = {"returned": "Друг вернул ключ VPN «%s», ключ перевыпущен", "declined": "Друг не принял ключ VPN «%s»"}
        if status in to_friend and sh["to_email"]:
            notify_person(sh["to_email"], to_friend[status] % name)
        elif status in to_owner:
            notify_person(sh["owner_email"], to_owner[status] % name)
        log.warning("SHARE #%s %s: %s", sh["id"], status, name)

    def retire_key(key, reason, now):
        """Отозвать ключ насовсем (остаётся в истории): передача закрывается, строка уходит из users.conf."""
        sh = live_share(key["id"], now)
        if sh:
            finish_share(sh, "revoked", "system")
        try:
            runner.run_ok("del", key["name"], timeout=180)
        except ApiError as exc:
            log.warning("vampn del %s не прошёл (%s): ключ уберёт синхронизация", key["name"], exc.message)
        store.revoke_user(key["name"], reason, now)
        store.add_event(key["id"], "revoked", None, reason, "app")

    def accept_share(sh, p: Principal):
        """Друг принял ключ. Чужой ключ у человека один: прежний принятый возвращается владельцу."""
        for other in live_incoming(p.email):
            if other["status"] == "accepted" and other["id"] != sh["id"]:
                finish_share(other, "returned", p.email)
        store.accept_share(sh["id"], p.email, now_fn())
        key = store.get_user_by_id(sh["key_user_id"])
        notify_person(sh["owner_email"], "Ключ VPN «%s» принят: %s" % (key["name"] if key else "?", p.email))
        log.warning("SHARE #%s accepted by %s", sh["id"], p.email)
        return incoming_view(store.get_share(sh["id"]))

    def my_share(p: Principal, sid: int) -> dict:
        sh = store.get_share(sid)
        if not sh or sh["to_email"] != security.normalize_email(p.email):
            raise NotFound("нет такой передачи")
        return sh

    def has_own_key(p: Principal) -> bool:
        return p.is_admin or any(a["active"] for a in p.accounts)

    def order_view(o, full=False):
        u = store.get_user_by_id(o["user_id"])
        view = {
            "id": o["id"], "account": u["name"] if u else None, "months": o["months"], "amount": o["amount"],
            "status": o["status"],
            "requisites": {"kind": o.get("pay_kind") or "transfer", "bank": o["pay_bank"], "holder": o["pay_holder"],
                           "card": o["pay_card"], "phone": o["pay_phone"], "alipay": o.get("pay_alipay")},
            "receipt": bool(o["receipt_file"]), "created_at": iso(o["created_at"]), "receipt_at": iso(o["receipt_at"]),
            "period_from": iso(o["period_from"]), "period_until": iso(o["period_until"]),
            "checked_at": iso(o["checked_at"]), "reject_reason": o["reject_reason"],
        }
        if full:
            view.update(email=o["email"], checked_by=o["checked_by"],
                        account_state=subs.account_state(u, now_fn()) if u else None)
        return view

    def method_view(m):
        return {"id": m["id"], "kind": m.get("kind") or "transfer", "bank": m["bank"], "holder_name": m["holder_name"],
                "card_number": m["card_number"], "sbp_phone": m["sbp_phone"], "alipay_account": m.get("alipay_account"),
                "active": bool(m["active"]), "last_used_at": iso(m["last_used_at"])}

    # ---------- служебное ----------
    @app.get("/health")
    def health():
        return {"ok": True}

    # ---------- вход ----------
    @app.post("/v1/auth/request")
    def auth_request(body: RequestCode, request: Request):
        auth.request_code(body.email, client_ip(request))
        return {"ok": True}  # одинаково для любой почты

    @app.post("/v1/auth/verify")
    def auth_verify(body: VerifyCode, request: Request):
        dev = body.device.model_dump() if body.device else None
        token, expires, accounts = auth.verify_code(body.email, body.code, client_ip(request), dev)
        return login_view(body.email, token, expires, accounts)

    # ---------- покупка подписки (с экрана входа) ----------
    @app.get("/v1/plans")
    def plans():
        # methods - чем сейчас можно оплатить: transfer (карта, СБП) и/или alipay; пусто - реквизитов нет
        return {"plans": subs.plans_view(), "currency": "RUB", "methods": store.active_payment_kinds()}

    @app.post("/v1/buy/request")
    def buy_request(body: RequestCode, request: Request):
        auth.request_code(body.email, client_ip(request), allow_unknown=True)
        return {"ok": True}

    @app.post("/v1/buy/verify")
    def buy_verify(body: VerifyCode, request: Request):
        """Код подтверждён: вход, а для новой почты - учётка с красивым именем, которая ждёт оплаты (ключа пока нет)."""
        dev = body.device.model_dump() if body.device else None

        def create(email):
            name = subs.pretty_name(store.name_taken)
            uid = store.create_pending_user(name, email, now_fn())
            store.add_event(uid, "created", None, email, "app")
            log.warning("BUY new account %s", name)
            return store.login_accounts_by_email(email)

        token, expires, accounts = auth.verify_code(body.email, body.code, client_ip(request), dev, create=create)
        return login_view(body.email, token, expires, accounts)

    def order_account(p: Principal, name: Optional[str]) -> dict:
        if name:
            acc = next((a for a in p.accounts if a["name"] == name), None)
            if not acc:
                raise NotFound("нет такого ключа")
        else:
            # подписка одна на человека: заказ привязывается к первому ключу, срок получают все его ключи
            payable = [a for a in p.accounts if subs.account_state(a, now_fn()) not in ("admin", "exempt")]
            if not payable:
                raise BadRequest("платить не за что: подписка не нужна")
            acc = payable[0]
        if subs.account_state(acc, now_fn()) in ("admin", "exempt"):
            raise Conflict("для этого ключа подписка не нужна")
        return acc

    @app.post("/v1/orders")
    def create_order(body: OrderBody, p: Principal = Depends(current)):
        acc = order_account(p, body.account)
        total = subs.plan_total(body.months)
        now = now_fn()
        method = store.pick_payment_method(now, body.kind)
        if not method:
            raise Conflict("оплата сейчас недоступна: нет реквизитов, напишите администратору" if body.kind == "transfer"
                           else "оплата на Alipay сейчас недоступна, выберите перевод")
        store.cancel_open_orders(acc["id"])
        oid = store.create_order(acc["id"], acc["email"], body.months, total, method, now)
        log.warning("ORDER #%s %s %s мес %s руб", oid, acc["name"], body.months, total)
        return order_view(store.get_order(oid))

    @app.get("/v1/orders")
    def my_orders(p: Principal = Depends(current)):
        return {"orders": [order_view(o) for o in store.list_orders(p.ids, limit=50)]}

    @app.post("/v1/orders/{oid}/receipt")
    def upload_receipt(oid: int, body: ReceiptBody, p: Principal = Depends(current)):
        """Скриншот чека = подтверждение оплаты: ключ выдаётся сразу, админ сверяет чек со счётом потом."""
        o = store.get_order(oid)
        if not o or o["user_id"] not in p.ids:
            raise NotFound("нет такого заказа")
        if o["status"] != "created":
            raise Conflict("чек к этому заказу уже загружен" if o["status"] in ("receipt_uploaded", "verified") else "заказ закрыт")
        data, mime, ext = subs.decode_receipt(body.image, body.mime, s.receipt_max_bytes)
        file_name = subs.save_receipt(s.receipts_dir, oid, data, ext)
        now = now_fn()
        user = store.get_user_by_id(o["user_id"])
        # подписка одна на человека: срок считается от самого дальнего оплаченного у его работающих ключей
        keys = keypool.pool(store.keys_by_email(user["email"]))
        paid = max((k["paid_until"] for k in keys if k["active"] and k.get("paid_until")), default=None)
        start = paid if paid and paid > now else now
        until = subs.add_months(start, o["months"])
        store.set_order_receipt(oid, file_name, mime, now, start, until)
        store.set_paid_until_email(user["email"], until)
        store.add_event(user["id"], "paid", None, "%d мес, заказ #%d" % (o["months"], oid), "app")
        note = subs.activate(store, runner, store.get_user_by_id(user["id"]), now)
        for k in keys:   # остальные ключи человека, отключённые за неоплату, включаются тоже
            if k["id"] != user["id"] and not k["active"]:
                subs.activate(store, runner, store.get_user_by_id(k["id"]), now)
        for a in store.list_users():
            if a["role"] == "admin" and a["active"]:
                store.add_notification(a["id"], None, "info", "Чек на проверку: заказ #%d, %d ₽, %s" % (oid, o["amount"], user["name"]), now)
        log.warning("RECEIPT order #%s %s до %s", oid, user["name"], until)
        accounts = store.login_accounts_by_email(p.email)
        return {"order": order_view(store.get_order(oid)), "note": note, "user": user_view(p.email, accounts)}

    @app.post("/v1/auth/logout")
    def auth_logout(p: Principal = Depends(current)):
        auth.logout(p.token)
        return {"ok": True}

    @app.get("/v1/me")
    def me(p: Principal = Depends(current)):
        return user_view(p.email, p.accounts)

    @app.post("/v1/devices")
    def register_device(body: Device, p: Principal = Depends(current)):
        if not body.push_token:
            raise BadRequest("нужен push_token")
        did = store.upsert_device(p.user_id, body.platform, body.name, body.push_token, now_fn())
        return {"id": did}

    # ---------- статус и управление службой (доступно всем вошедшим) ----------
    @app.get("/v1/status")
    def status(_p: Principal = Depends(current)):
        return {"text": runner.run_ok("status")}

    @app.get("/v1/server")
    def server(_p: Principal = Depends(current)):
        return {"text": runner.run_ok("server")}

    def own_key_required(p: Principal):
        """Сменить IP или перезагрузить сервер может только тот, у кого есть свой ключ (а не только чужой, переданный другом)."""
        if not has_own_key(p):
            raise Forbidden("управление сервером доступно только со своим ключом")

    @app.post("/v1/control/rotate")
    def rotate(body: RotateBody, p: Principal = Depends(current)):
        own_key_required(p)
        if body.force and not p.is_admin:
            raise Forbidden("--force только для суперадмина")
        if body.server is not None and not p.is_admin:
            raise Forbidden("выбор кабинета только для суперадмина")
        arg = " ".join(x for x in ("--force" if body.force else "", str(body.server) if body.server else "") if x)
        log.info("rotate force=%s server=%s by %s", body.force, body.server, p.email)
        return {"text": runner.run_ok("rotate", arg)}

    @app.post("/v1/control/use")
    def use_server(body: UseBody, p: Principal = Depends(current)):
        if not p.is_admin:
            raise Forbidden("выбор кабинета только для суперадмина")
        log.info("use server=%s by %s", body.server, p.email)
        return {"text": runner.run_ok("use", str(body.server))}

    @app.post("/v1/control/reboot")
    def reboot(body: RebootBody, p: Principal = Depends(current)):
        own_key_required(p)
        log.info("reboot hard=%s by %s", body.hard, p.email)
        return {"text": runner.run_ok("reboot", "hard" if body.hard else "")}

    @app.post("/v1/control/emergency")
    def emergency(body: EmergencyBody, p: Principal = Depends(current)):
        if body.mode != "status" and not p.is_admin:
            raise Forbidden("только для суперадмина")
        log.info("emergency %s by %s", body.mode, p.email)
        text = runner.run_ok("emergency", body.mode)
        if not p.is_admin:
            text = text.splitlines()[0] + "\n" if text.strip() else ""   # обычному пользователю - только «включён/выключен», без адреса и подробностей сервера
        return {"text": text}

    @app.get("/v1/stats")
    def stats(metric: str = "users_online", hours: int = 24, server: str = "vpn", _p: Principal = Depends(current)):
        if not security.valid_name(metric) or not security.valid_name(server):
            raise BadRequest("плохие параметры")
        since = now_fn() - timedelta(hours=max(1, min(hours, 24 * 31)))
        rows = store.query_metrics(server, metric, since)
        return {"metric": metric, "points": [{"ts": r["ts"].isoformat() + "Z", "value": r["value"]} for r in rows]}

    # ---------- статистика по ключам: свои ключи, у суперадмина все ----------
    def key_view(name, user, st, sums, now):
        """Один ключ для приложения. user - строка users (или None, если такого пользователя нет), st - строка key_stats."""
        st = st or {}
        seen = st.get("last_seen_at")
        view = {
            "name": name,
            "profile": keypool.profile(user) if user else None,   # vampnЯЧЕЙКА-ИМЯ, как профиль в AmneziaVPN
            "role": user["role"] if user else None,
            "active": bool(user["active"]) if user else None,
            "added_at": iso(user["created_at"]) if user else None,
            "removed_at": iso(user["revoked_at"]) if user and not user["active"] else None,
            "removed_reason": user["revoked_reason"] if user and not user["active"] else None,
            "tracked_since": iso(st.get("tracked_since")),
            "first_seen_at": iso(st.get("first_seen_at")),
            "last_seen_at": iso(seen),
            "online": bool(seen) and 0 <= (now - seen).total_seconds() <= ONLINE_SECONDS,
            "connections": int(st.get("connections") or 0),
            "up_total": int(st.get("up_total") or 0),
            "down_total": int(st.get("down_total") or 0),
            "last_client_ip": st.get("last_client_ip"),
            "last_server": st.get("last_server"),
            "last_server_ip": st.get("last_server_ip"),
        }
        for label, days in (("24h", 1), ("7d", 7), ("30d", 30)):
            up, down = sums[days].get(name, (0, 0))
            view["up_" + label], view["down_" + label] = up, down
        return view

    def traffic_sums(names, now):
        return {d: store.key_traffic_sums(names, hour_floor(now - timedelta(days=d))) for d in (1, 7, 30)}

    @app.get("/v1/stats/keys")
    def stats_keys(p: Principal = Depends(current)):
        now = now_fn()
        names = None if p.is_admin else [a["name"] for a in p.accounts]
        users = {u["name"]: u for u in store.list_users()}
        stats = {r["key_name"]: r for r in store.key_stats_list(names)}
        wanted = set(stats) | (set(users) if names is None else set(names))
        sums = traffic_sums(names, now)
        keys = [key_view(n, users.get(n), stats.get(n), sums, now) for n in wanted]
        keys.sort(key=lambda k: (-(k["up_total"] + k["down_total"]), k["name"]))
        total = {f: sum(k[f] for k in keys) for f in ("connections", "up_total", "down_total", "up_24h", "down_24h",
                                                       "up_7d", "down_7d", "up_30d", "down_30d")}
        total.update(keys=len(keys), online=sum(1 for k in keys if k["online"]))
        return {"generated_at": iso(now), "keys": keys, "totals": total}

    @app.get("/v1/stats/keys/{name}")
    def stats_key(name: str, p: Principal = Depends(current)):
        if not security.valid_name(name):
            raise BadRequest("плохое имя")
        now = now_fn()
        user = next((u for u in store.list_users() if u["name"] == name), None)
        st = next(iter(store.key_stats_list([name])), None)
        held = next((sh for sh in live_incoming(p.email) if sh["status"] == "accepted"), None)
        held_name = (store.get_user_by_id(held["key_user_id"]) or {}).get("name") if held else None
        if name not in {a["name"] for a in p.accounts} and name != held_name and not (p.is_admin and (user or st)):
            raise NotFound("нет такого ключа")  # чужой ключ и несуществующий неотличимы (кроме ключа, переданного другом)
        view = key_view(name, user, st, traffic_sums([name], now), now)
        view["days"] = [{"day": r["day"].isoformat(), "up": int(r["up"]), "down": int(r["down"])}
                        for r in store.key_traffic_daily(name, hour_floor(now - timedelta(days=30)))]
        view["client_ips"] = [{"ip": r["ip"], "connects": int(r["connects"] or 0), "last_at": iso(r["last_at"])}
                              for r in store.key_client_ips(name)]
        view["events"] = [{"at": iso(r["ts"]), "kind": r["kind"], "key": r["key_name"], "old": r["old_value"],
                           "new": r["new_value"], "server": r["server"], "server_ip": r["server_ip"]}
                          for r in store.key_events_list(name)]
        view["issued"] = ([{"at": iso(k["issued_at"]), "reason": k["reason"]} for k in store.list_keys([user["id"]])]
                          if user else [])
        return view

    # ---------- ключи ----------
    @app.get("/v1/keys")
    def keys(p: Principal = Depends(current), all: bool = False):
        ids = None if (all and p.is_admin) else p.ids
        return {"keys": [dict(k, issued_at=k["issued_at"].isoformat() + "Z") for k in store.list_keys(ids)]}

    def not_with_friend(acc):
        sh = held_by_friend(acc["id"], now_fn())
        if sh:
            raise Conflict("ключ сейчас у друга (%s): сначала заберите его" % sh["to_email"], shared_to=sh["to_email"])

    @app.post("/v1/keys/{name}/link")
    def key_link(name: str, notification_id: Optional[int] = None, p: Principal = Depends(current)):
        acc = account_for(p, name)
        not_with_friend(acc)
        link = commands.extract_link(runner.run_ok("link", acc["name"]))
        try:  # .conf нужен приложению для QR; если его нет, остаётся одна ссылка
            conf = runner.run_ok("keyconf", acc["name"]).strip() or None
        except ApiError:
            conf = None
        if notification_id:
            store.mark_notification(notification_id, p.ids if not p.is_admin else [acc["id"], *p.ids], "delivered_at", now_fn())
        return {"name": acc["name"], "link": link, "conf": conf}  # ссылка и .conf - секреты, в базе не хранятся

    @app.post("/v1/keys/{name}/resend")
    def key_resend(name: str, p: Principal = Depends(current)):
        acc = account_for(p, name)
        not_with_friend(acc)
        runner.run_ok("resend", acc["name"])
        return {"ok": True}

    @app.post("/v1/keys/{name}/reissue")
    def key_reissue(name: str, p: Principal = Depends(current)):
        """Тот же ключ с новыми ключами шифрования (старые версии приложения и суперадмин). Новое приложение
        перевыпускает через /v1/keys/new с replace: старый ключ уходит в историю, вместо него - новый."""
        acc = account_for(p, name)
        sh = held_by_friend(acc["id"], now_fn())
        if sh:   # копия у друга после перевыпуска не работает: передача закрывается
            store.end_share(sh["id"], "recalled", now_fn())
            notify_person(sh["to_email"], "Владелец забрал ключ VPN «%s»" % acc["name"])
        key_id, nid = reissue_key(acc, p.accounts[0]["name"])
        return {"key_id": key_id, "notification_id": nid}

    @app.get("/v1/keys/mine")
    def keys_mine(p: Principal = Depends(current)):
        """Мои ключи (действующие и история), лимит и что мне передали друзья."""
        now = now_fn()
        keys = store.keys_by_email(p.email)
        live = {}
        for k in keys:
            sh = live_share(k["id"], now) if keypool.in_pool(k) else None
            if sh:
                live[k["id"]] = sh
        out = []
        for k in keys:
            sh = live.get(k["id"])
            out.append({"name": k["name"], "profile": keypool.profile(k), "active": bool(k["active"]), "in_pool": keypool.in_pool(k),
                        "state": subs.account_state(k, now), "created_at": iso(k["created_at"]),
                        "revoked_at": iso(k["revoked_at"]) if not k["active"] else None,
                        "revoked_reason": k["revoked_reason"] if not k["active"] else None,
                        "share": share_view(sh) if sh else None})
        lim = keypool.limit_for(p.is_admin)
        return {"limit": lim, "count": len(keypool.pool(keys)), "keys": out,
                "incoming": [incoming_view(sh) for sh in live_incoming(p.email)]}

    @app.post("/v1/keys/new")
    def key_new(body: NewKeyBody, p: Principal = Depends(current)):
        """Новый ключ: пока ключей меньше трёх - добавляется; перевыпуск (replace) - заменяет выбранный, старый уходит в историю."""
        now = now_fn()
        keys = store.keys_by_email(p.email)
        live = keypool.pool(keys)
        if not p.is_admin and not any(subs.account_state(k, now) in subs.ALLOWED_STATES for k in live):
            state = subs.account_state(live[0], now) if live else "pending"
            raise PaymentRequired("нужна подписка", name=live[0]["name"] if live else None, state=state)
        old = None
        if body.replace:
            old = next((k for k in live if k["name"] == body.replace), None)
            if not old:
                raise NotFound("нет такого ключа")
        else:
            lim = keypool.limit_for(p.is_admin)
            if lim is not None and len(live) >= lim:
                raise Conflict("у вас уже %d ключа: выберите, какой из них заменить новым" % lim, limit=lim)
        exempt, paid = keypool.inherited_subscription(keys)
        name = subs.pretty_name(store.name_taken)
        uid = store.create_key_user(name, p.email, now, exempt, paid)
        store.add_event(uid, "created", None, p.email, "app")
        note = subs.activate(store, runner, store.get_user_by_id(uid), now)
        if old:
            retire_key(old, "replaced", now)
            store.add_event(old["id"], "replaced", old["name"], name, "app")
        log.warning("KEY NEW %s for %s%s", name, p.email, (" вместо " + old["name"]) if old else "")
        return {"name": name, "note": note, "replaced": old["name"] if old else None,
                "user": user_view(p.email, store.login_accounts_by_email(p.email))}

    @app.post("/v1/keys/{name}/share")
    def key_share(name: str, body: ShareBody, p: Principal = Depends(current)):
        """Передать ключ другу: по почте (друг уже есть в приложении) или QR-кодом, который друг отсканирует."""
        key = own_key(p, name)
        acc = account_for(p, key["name"])   # без подписки делиться нельзя: ключ всё равно не работает
        if not acc["active"]:
            raise Conflict("ключ отключён")
        now = now_fn()
        sh = live_share(key["id"], now)
        if sh and sh["status"] == "accepted":
            raise Conflict("ключ сейчас у друга (%s): сначала заберите его" % sh["to_email"], shared_to=sh["to_email"])
        if sh:
            finish_share(sh, "cancelled", p.email)
        if body.qr:
            token, digest = keypool.new_token()
            sid = store.create_share(key["id"], p.email, None, "qr", digest, now + keypool.QR_TTL, now)
            log.warning("SHARE #%s qr %s by %s", sid, name, p.email)
            return dict(share_view(store.get_share(sid)), qr=keypool.QR_PREFIX + token)
        email = security.normalize_email(body.email or "")
        if not security.valid_email(email):
            raise BadRequest("укажите почту друга или выберите QR-код")
        if email == security.normalize_email(p.email):
            raise BadRequest("это ваша почта")
        if not store.login_accounts_by_email(email):
            raise NotFound("в приложении vampn нет человека с такой почтой: пусть войдёт в приложение или отсканирует QR-код")
        sid = store.create_share(key["id"], p.email, email, "email", None, None, now)
        notify_person(email, "Вам передали ключ VPN «%s» (%s)" % (name, p.email), "Откройте приложение vampn, чтобы принять ключ")
        mailer.send_text(email, "vampn: вам передали ключ",
                         "%s передаёт вам ключ VPN «%s».\n\nОткройте приложение vampn, чтобы принять его.\n" % (p.email, name))
        log.warning("SHARE #%s email %s -> %s", sid, name, email)
        return share_view(store.get_share(sid))

    @app.post("/v1/keys/{name}/recall")
    def key_recall(name: str, p: Principal = Depends(current)):
        """Забрать ключ у друга (или отменить передачу, пока её не приняли). Принятый ключ перевыпускается."""
        key = own_key(p, name)
        sh = live_share(key["id"], now_fn())
        if not sh:
            raise Conflict("ключ никому не передан")
        finish_share(sh, "recalled" if sh["status"] == "accepted" else "cancelled", p.email)
        return {"ok": True, "reissued": sh["status"] == "accepted"}

    @app.get("/v1/shares")
    def shares_incoming(p: Principal = Depends(current)):
        return {"incoming": [incoming_view(sh) for sh in live_incoming(p.email)]}

    @app.post("/v1/shares/redeem")
    def share_redeem(body: RedeemBody, p: Principal = Depends(current)):
        """Друг отсканировал QR-код в своём приложении: ключ сразу у него."""
        token = keypool.token_from_text(body.code)
        if not token:
            raise BadRequest("это не QR-код ключа vampn")
        sh = store.share_by_token(keypool.token_hash(token))
        if not sh or sh["status"] != "offered" or sh["via"] != "qr":
            raise NotFound("код не найден или уже использован: попросите показать новый")
        now = now_fn()
        if keypool.live_qr_expired(sh, now):
            store.end_share(sh["id"], "expired", now)
            raise Conflict("код устарел: попросите показать новый")
        if sh["owner_email"] == security.normalize_email(p.email):
            raise Conflict("это ваш ключ")
        key = store.get_user_by_id(sh["key_user_id"])
        if not key or not key["active"]:
            raise Conflict("ключ отключён у владельца")
        return accept_share(sh, p)

    @app.post("/v1/shares/{sid}/accept")
    def share_accept(sid: int, p: Principal = Depends(current)):
        sh = my_share(p, sid)
        if sh["status"] != "offered":
            raise Conflict("эта передача уже закрыта")
        return accept_share(sh, p)

    @app.post("/v1/shares/{sid}/decline")
    def share_decline(sid: int, p: Principal = Depends(current)):
        sh = my_share(p, sid)
        if sh["status"] != "offered":
            raise Conflict("эта передача уже закрыта")
        finish_share(sh, "declined", p.email)
        return {"ok": True}

    @app.post("/v1/shares/{sid}/return")
    def share_return(sid: int, p: Principal = Depends(current)):
        sh = my_share(p, sid)
        if sh["status"] != "accepted":
            raise Conflict("ключ уже не у вас")
        finish_share(sh, "returned", p.email)
        return {"ok": True}

    @app.post("/v1/shares/{sid}/conf")
    def share_conf(sid: int, p: Principal = Depends(current)):
        """Настройки туннеля для чужого ключа: только встроенному туннелю, без ссылки и QR (переслать дальше нельзя)."""
        sh = my_share(p, sid)
        if sh["status"] != "accepted":
            raise Conflict("ключ уже не у вас")
        key = store.get_user_by_id(sh["key_user_id"])
        if not key or not key["active"]:
            raise Conflict("ключ сейчас отключён у владельца")
        conf = runner.run_ok("keyconf", key["name"]).strip()
        if not conf:
            raise CommandFailed("vampn не отдал настройки ключа")
        return {"name": key["name"], "conf": conf, "link": None}

    # ---------- уведомления ----------
    @app.get("/v1/notifications")
    def notifications(p: Principal = Depends(current)):
        rows = store.list_notifications(p.ids)
        iso = lambda v: v.isoformat() + "Z" if v else None
        return {"notifications": [dict(r, email_sent_at=iso(r["email_sent_at"]), push_sent_at=iso(r["push_sent_at"]),
                                       delivered_at=iso(r["delivered_at"]), read_at=iso(r["read_at"]),
                                       created_at=iso(r["created_at"])) for r in rows]}

    @app.get("/v1/notifications/stream")
    async def notifications_stream(p: Principal = Depends(current)):
        """SSE: открытое приложение получает событие `changed` и сразу перечитывает /v1/notifications."""
        ids, token = list(p.ids), p.token

        def still_valid() -> bool:
            try:
                auth.authenticate(token)
                return True
            except ApiError:
                return False

        stream = notification_stream(
            lambda: store.notifications_signature(ids), still_valid,
            poll=s.stream_poll_seconds, heartbeat=s.stream_heartbeat_seconds,
            recheck=s.stream_recheck_seconds, max_seconds=s.stream_max_seconds)
        # X-Accel-Buffering и no-cache: прокси не должны копить кадры; Caddy сбрасывает text/event-stream сам
        return StreamingResponse(stream, media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    @app.post("/v1/notifications/{nid}/delivered")
    def notif_delivered(nid: int, p: Principal = Depends(current)):
        if not store.mark_notification(nid, p.ids, "delivered_at", now_fn()):
            raise NotFound("нет такого уведомления")
        return {"ok": True}

    @app.post("/v1/notifications/{nid}/read")
    def notif_read(nid: int, p: Principal = Depends(current)):
        now = now_fn()
        if not store.mark_notification(nid, p.ids, "read_at", now):
            raise NotFound("нет такого уведомления")
        store.mark_notification(nid, p.ids, "delivered_at", now)
        return {"ok": True}

    # ---------- суперадмин: рассылка ключей ----------
    @app.post("/v1/admin/keys/resendall")
    def admin_resend_all(_p: Principal = Depends(admin)):
        r = runner.run("resendall", timeout=600)  # неушедшим vampn повторяет сам, поэтому до 3-4 минут
        summary = next((l.strip() for l in reversed(r.out.splitlines()) if l.startswith("ИТОГ")), "")
        return {"ok": r.code == 0, "summary": summary or (r.err or r.out).strip()[-300:]}

    @app.get("/v1/admin/mail-status")
    def admin_mail_status(_p: Principal = Depends(admin)):
        r = runner.run("mailstatus")  # код 1 = у кого-то отправка не удалась; это ответ, а не ошибка API
        return {"ok": r.code == 0, "text": r.out}

    # ---------- суперадмин: ячейки (серверы) и аренда новых серверов в Timeweb ----------
    @app.get("/v1/admin/cells")
    def admin_cells(_p: Principal = Depends(admin)):
        return {"cells": cells.parse_cells(runner.run_ok("cells"))}

    @app.get("/v1/admin/hosting/accounts")
    def admin_accounts(_p: Principal = Depends(admin)):
        r = runner.run("account-list", timeout=90)  # на каждый кабинет - запрос баланса в Timeweb
        if r.code != 0:
            raise CommandFailed((r.err or r.out or "vampn вернул ошибку").strip()[:500])
        return {"accounts": cells.parse_accounts(r.out)}

    @app.post("/v1/admin/hosting/accounts")
    def admin_account_add(body: AccountBody, p: Principal = Depends(admin)):
        name, token = body.name.strip(), body.token.strip()
        if not cells.ACCT_NAME.match(name) or name in cells.RESERVED:
            raise BadRequest("имя кабинета: латиница в нижнем регистре, цифры, _ и -, до 24 знаков; main и spare заняты")
        if not cells.TOKEN_RE.match(token):
            raise BadRequest("это не похоже на токен API Timeweb")
        log.info("hosting account add name=%s by %s", name, p.email)
        return {"ok": True, "text": runner.run_ok("account-add", name, stdin=token + "\n")}

    @app.post("/v1/admin/hosting/accounts/{name}/default")
    def admin_account_default(name: str, p: Principal = Depends(admin)):
        if not cells.ACCT_NAME.match(name):
            raise BadRequest("плохое имя кабинета")
        log.info("hosting account default name=%s by %s", name, p.email)
        return {"ok": True, "text": runner.run_ok("account-default", name)}

    @app.delete("/v1/admin/hosting/accounts/{name}")
    def admin_account_del(name: str, p: Principal = Depends(admin)):
        if not cells.ACCT_NAME.match(name) or name in cells.RESERVED:
            raise BadRequest("основной и запасной кабинеты удалить нельзя")
        log.info("hosting account del name=%s by %s", name, p.email)
        return {"ok": True, "text": runner.run_ok("account-del", name)}

    # ---------- суперадмин: аварийный сервер (необязательное дополнение, включение и выключение - POST /v1/control/emergency) ----------
    @app.get("/v1/admin/emergency")
    def admin_emergency(_p: Principal = Depends(admin)):
        return em.parse_status(runner.run_ok("emergency-status"))

    @app.post("/v1/admin/emergency")
    def admin_emergency_add(body: EmergencyAddBody, p: Principal = Depends(admin)):
        # подключает любой сервер по IP и паролю root или ключу ssh; секрет уходит только в stdin vampn, дальше всё идёт в фоне (ход: GET /v1/admin/emergency)
        arg = "%s %d" % (body.host.strip(), body.port)
        commands.build_argv("emergency-add", arg)                      # адрес и порт проверяются до секрета
        stdin, kind = em.prepare_secret(body.secret)
        now = now_fn()
        em_add_times[:] = [t for t in em_add_times if (now - t).total_seconds() < EM_ADD_WINDOW]
        if len(em_add_times) >= EM_ADD_LIMIT:
            wait = int(EM_ADD_WINDOW - (now - em_add_times[0]).total_seconds()) + 1
            raise Locked("слишком много попыток подключения, повторите позже", retry_after=wait)
        em_add_times.append(now)
        log.warning("EMERGENCY ADD host=%s port=%s auth=%s by %s", body.host.strip(), body.port, kind, p.email)
        return {"ok": True, "text": runner.run_ok("emergency-add", arg, stdin=stdin, timeout=60).strip()}

    @app.post("/v1/admin/emergency/test")
    def admin_emergency_test(p: Principal = Depends(admin)):
        # проба: VPN включается на аварийном сервере, homeserv ждёт рукопожатия, VPN выключается; пользователям письма не шлются; в фоне
        log.info("emergency test by %s", p.email)
        return {"ok": True, "text": runner.run_ok("emergency-test").strip()}

    @app.delete("/v1/admin/emergency")
    def admin_emergency_del(p: Principal = Depends(admin)):
        # отключает сервер от системы (на нём самом ничего не удаляется); без аварийного сервера всё работает как раньше
        log.warning("EMERGENCY DEL by %s", p.email)
        return {"ok": True, "text": runner.run_ok("emergency-del").strip()}

    @app.post("/v1/admin/spawn")
    def admin_spawn(body: SpawnBody, p: Principal = Depends(admin)):
        # арендует платный сервер Timeweb (Амстердам, самый дешёвый тариф, Debian) и разворачивает ячейку; идёт в фоне
        acct = (body.account or "").strip()
        if acct and not cells.ACCT_NAME.match(acct):
            raise BadRequest("плохое имя кабинета")
        log.warning("SPAWN (аренда сервера) account=%s by %s", acct or "по умолчанию", p.email)
        return {"ok": True, "text": runner.run_ok("spawn", acct)}

    @app.get("/v1/admin/spawn")
    def admin_spawn_status(_p: Principal = Depends(admin)):
        return cells.parse_spawn(runner.run_ok("spawnstatus"))

    @app.post("/v1/admin/cells/{n}/delete")
    def admin_cell_del(n: int, body: CellDelBody, p: Principal = Depends(admin)):
        if not body.confirm:
            raise BadRequest("нужно подтверждение: ячейка и её сервер в Timeweb будут удалены")
        log.warning("CELL DELETE cell=%s by %s", n, p.email)
        return {"ok": True, "text": runner.run_ok("celldel", str(n))}

    @app.post("/v1/admin/cells/{n}/swap")
    def admin_cell_swap(n: int, body: CellSwapBody, p: Principal = Depends(admin)):
        # новый платный сервер в той же ячейке; пользователям уйдут новые ключи; старый сервер удаляется после успеха (в фоне, ход - GET /v1/admin/spawn)
        if not body.confirm:
            raise BadRequest("нужно подтверждение: будет арендован новый сервер, пользователям ячейки уйдут новые ключи, старый сервер удалят")
        log.warning("CELL SWAP (замена сервера) cell=%s by %s", n, p.email)
        return {"ok": True, "text": runner.run_ok("cellswap", str(n))}

    @app.get("/v1/admin/bots")
    def admin_bots(_p: Principal = Depends(admin)):
        return {"text": runner.run_ok("bots").strip()}

    @app.post("/v1/admin/bots")
    def admin_bots_set(body: BotsBody, p: Principal = Depends(admin)):
        # боты (tg) переходят на выбранную ячейку; vampn проверяет связь и при неудаче возвращает прежний выход
        log.warning("BOTS (выход Telegram) cell=%s by %s", body.cell, p.email)
        return {"ok": True, "text": runner.run_ok("bots", str(body.cell)).strip()}

    # ---------- суперадмин: действия над одной ячейкой и над пользователями всех ячеек ----------
    def cell_no(n: int, lo: int = 1) -> int:
        if not (lo <= n <= commands.CELL_MAX):
            raise BadRequest("плохой номер ячейки")
        return n

    @app.get("/v1/admin/cells/users")
    def admin_cells_users(_p: Principal = Depends(admin)):
        # кто в какой ячейке (vampn list на homeserv опрашивает все ячейки)
        r = runner.run("list", timeout=150)
        users = cells.parse_users(r.out)
        if r.code != 0 and not users:
            raise CommandFailed((r.err or r.out or "vampn вернул ошибку").strip()[:500])
        return {"users": users, "text": r.out}

    # ---------- суперадмин: проверка почты vampn (письмо только самому суперадмину; не чаще раза в минуту) ----------
    mail_last: dict = {}

    def mail_gate(kind: str) -> None:
        now = now_fn()
        prev = mail_last.get(kind)
        if prev and (now - prev).total_seconds() < MAIL_TEST_PAUSE:
            raise Locked("проверку можно запускать раз в минуту", retry_after=MAIL_TEST_PAUSE - int((now - prev).total_seconds()))
        mail_last[kind] = now

    @app.post("/v1/admin/mail/test")
    def admin_mail_test(p: Principal = Depends(admin)):
        mail_gate("test")
        log.warning("MAILTEST to=%s", p.email)
        return {"ok": True, "to": p.email, "text": runner.run_ok("mailtest", p.email, timeout=90).strip()}

    @app.post("/v1/admin/mail/alert")
    def admin_mail_alert(p: Principal = Depends(admin)):
        mail_gate("alert")
        log.warning("MAILALERT by %s", p.email)
        text = runner.run_ok("alert", commands.ALERT_TEST_ARG, stdin=ALERT_TEST_TEXT, timeout=90).strip()
        return {"ok": True, "text": text or "Письмо-тревога отправлено на адрес ALERT_EMAIL из настроек vampn."}

    @app.post("/v1/admin/cells/move")
    def admin_cells_move(body: MoveBody, p: Principal = Depends(admin)):
        if not body.confirm:
            raise BadRequest("нужно подтверждение: пользователям уйдут новые ключи, старые перестанут работать")
        if any(not security.valid_name(n) or n.startswith("-") for n in body.names):
            raise BadRequest("плохое имя пользователя")  # до склейки в строку: «a b» иначе стало бы двумя именами
        arg = " ".join(list(body.names) + [str(body.cell)])
        commands.build_argv("move", arg)  # остальные проверки (повторы, число имён) - те же, что и перед запуском
        log.warning("MOVE users=%s -> cell %s by %s", ",".join(body.names), body.cell, p.email)
        return {"ok": True, "text": runner.run_ok("move", arg, timeout=300)}

    @app.post("/v1/admin/cells/rescue")
    def admin_cells_rescue(body: RescueBody, p: Principal = Depends(admin)):
        if not body.dry and not body.confirm:
            raise BadRequest("нужно подтверждение: отвалившимся пользователям уйдут новые ключи")
        arg = " ".join(x for x in (str(body.cell), "--hours %d" % body.hours if body.hours else "", "--dry" if body.dry else "") if x)
        log.warning("RESCUE cell=%s hours=%s dry=%s by %s", body.cell, body.hours, body.dry, p.email)
        return {"ok": True, "dry": body.dry, "text": runner.run_ok("rescue", arg, timeout=300)}

    @app.post("/v1/admin/cells/adopt")
    def admin_cells_adopt(body: AdoptBody, p: Principal = Depends(admin)):
        # сервер, поднятый командой vampn init, становится ячейкой (в фоне; ход - GET /v1/admin/spawn)
        if not body.confirm:
            raise BadRequest("нужно подтверждение: сервер станет ячейкой, а отвалившиеся пользователи получат новые ключи")
        arg = body.ip.strip()
        if not body.rescue:
            arg += " --no-rescue"
        elif body.hours:
            arg += " --hours %d" % body.hours
        commands.build_argv("adopt", arg)
        log.warning("ADOPT ip=%s rescue=%s hours=%s by %s", body.ip, body.rescue, body.hours, p.email)
        return {"ok": True, "text": runner.run_ok("adopt", arg, timeout=120)}

    @app.get("/v1/admin/cells/{n}/status")
    def admin_cell_status(n: int, _p: Principal = Depends(admin)):
        return {"text": runner.run_ok("status", cell=cell_no(n))}

    @app.post("/v1/admin/cells/{n}/rotate")
    def admin_cell_rotate(n: int, body: CellRotateBody, p: Principal = Depends(admin)):
        log.warning("CELL ROTATE cell=%s force=%s by %s", n, body.force, p.email)
        return {"ok": True, "text": runner.run_ok("rotate", "--force" if body.force else "", cell=cell_no(n))}

    @app.post("/v1/admin/cells/{n}/reboot")
    def admin_cell_reboot(n: int, body: CellRebootBody, p: Principal = Depends(admin)):
        log.warning("CELL REBOOT cell=%s hard=%s by %s", n, body.hard, p.email)
        return {"ok": True, "text": runner.run_ok("reboot", "hard" if body.hard else "", cell=cell_no(n))}

    def cell_action(sub: str, n: int, p: Principal, lo: int = 1, allow_all: bool = False, timeout: int = 0):
        if allow_all and n == 0:
            log.info("%s (все ячейки) by %s", sub, p.email)
            return {"ok": True, "text": runner.run_ok(sub, timeout=timeout)}
        log.info("%s cell=%s by %s", sub, n, p.email)
        return {"ok": True, "text": runner.run_ok(sub, cell=cell_no(n, lo), timeout=timeout)}

    @app.post("/v1/admin/cells/{n}/users")
    def admin_cell_users(n: int, p: Principal = Depends(admin)):
        # применить список пользователей из users.conf на сервере ячейки сейчас (0 - во всех ячейках)
        return cell_action("users", n, p, allow_all=True, timeout=300)

    @app.post("/v1/admin/cells/{n}/mirror")
    def admin_cell_mirror(n: int, p: Principal = Depends(admin)):
        # обновить на homeserv копию ключей с сервера ячейки (0 - всех ячеек)
        return cell_action("mirror", n, p, allow_all=True, timeout=300)

    @app.post("/v1/admin/cells/{n}/sync")
    def admin_cell_sync(n: int, p: Principal = Depends(admin)):
        # сверить адрес туннеля с адресом сервера ячейки
        return cell_action("sync", n, p)

    @app.post("/v1/admin/cells/{n}/resendall")
    def admin_cell_resendall(n: int, p: Principal = Depends(admin)):
        # повторно разослать ключи пользователям одной ячейки
        return cell_action("resendall", n, p, timeout=600)

    @app.post("/v1/admin/cells/{n}/mailkey")
    def admin_cell_mailkey(n: int, p: Principal = Depends(admin)):
        # лечит «relay failed ... Permission denied» при resend/reissue для ячейки n (у ячейки 1 почта своя)
        log.warning("MAILKEY cell=%s by %s", n, p.email)
        return {"ok": True, "text": runner.run_ok("mailkey", str(cell_no(n, commands.CELL_MIN)), timeout=120)}

    @app.post("/v1/admin/cells/{n}/swap/abort")
    def admin_cell_swap_abort(n: int, p: Principal = Depends(admin)):
        # остановить идущую замену сервера и вернуть прежний сервер ячейки
        log.warning("CELL SWAP ABORT cell=%s by %s", n, p.email)
        return {"ok": True, "text": runner.run_ok("cellswapabort", str(cell_no(n)), timeout=120)}

    @app.post("/v1/admin/cells/{n}/resume")
    def admin_cell_resume(n: int, p: Principal = Depends(admin)):
        # продолжить развёртывание, если аренда упала, а сервер и ячейка остались (в фоне; ход - GET /v1/admin/spawn)
        log.warning("CELL RESUME cell=%s by %s", n, p.email)
        return {"ok": True, "text": runner.run_ok("spawnresume", str(cell_no(n, commands.CELL_MIN)))}

    @app.post("/v1/admin/deploy")
    def admin_deploy(p: Principal = Depends(admin)):
        # свежий скрипт vampn уходит на аварийный и активный VPN-серверы (результат - в журнале: статус)
        log.warning("DEPLOY (скрипт на серверы) by %s", p.email)
        return {"ok": True, "text": runner.run_ok("deploy", timeout=240)}

    @app.get("/v1/admin/snapshot")
    def admin_snapshot(_p: Principal = Depends(admin)):
        # настройки VPN-сервера без ключей, только чтение
        return {"text": runner.run_ok("snapshot", timeout=60)}

    # ---------- суперадмин: пользователи ----------
    @app.get("/v1/admin/users")
    def admin_users(_p: Principal = Depends(admin)):
        now = now_fn()
        return {"users": [dict(u, active=bool(u["active"]), revoked_at=iso(u["revoked_at"]), created_at=iso(u["created_at"]),
                               subscription_exempt=bool(u.get("subscription_exempt")), paid_until=iso(u.get("paid_until")),
                               reminded_at=iso(u.get("reminded_at")), subscription=subs.subscription_view(u, now))
                          for u in store.list_users()]}

    # ---------- суперадмин: заказы подписки и чеки ----------
    @app.get("/v1/admin/orders")
    def admin_orders(status: Optional[str] = None, limit: int = 200, _p: Principal = Depends(admin)):
        if status and status not in ("created", "receipt_uploaded", "verified", "rejected", "cancelled"):
            raise BadRequest("нет такого статуса")
        return {"orders": [order_view(o, full=True) for o in store.list_orders(None, status, max(1, min(limit, 500)))]}

    @app.get("/v1/admin/orders/{oid}/receipt")
    def admin_receipt(oid: int, _p: Principal = Depends(admin)):
        o = store.get_order(oid)
        path = subs.receipt_path(s.receipts_dir, o["receipt_file"]) if o else None
        if not path:
            raise NotFound("чека нет")
        with open(path, "rb") as f:
            return Response(f.read(), media_type=o["receipt_mime"] or "application/octet-stream",
                            headers={"Cache-Control": "no-store"})

    @app.post("/v1/admin/orders/{oid}/verify")
    def admin_verify_order(oid: int, p: Principal = Depends(admin)):
        o = store.get_order(oid)
        if not o:
            raise NotFound("нет такого заказа")
        if o["status"] != "receipt_uploaded":
            raise Conflict("подтвердить можно только заказ с загруженным чеком")
        store.set_order_checked(oid, "verified", p.email, now_fn())
        log.warning("ORDER #%s verified by %s", oid, p.email)
        return order_view(store.get_order(oid), full=True)

    @app.post("/v1/admin/orders/{oid}/reject")
    def admin_reject_order(oid: int, body: RejectBody, p: Principal = Depends(admin)):
        """Чек не сошёлся со счётом: срок заказа снимается, и если оплаченного срока не осталось - ключ отключается.
        Вход в приложение остаётся: при действиях с ключом человек попадает на выбор подписки и оплату."""
        o = store.get_order(oid)
        if not o:
            raise NotFound("нет такого заказа")
        if o["status"] not in ("receipt_uploaded", "verified"):
            raise Conflict("отклонить можно только заказ с загруженным чеком")
        now = now_fn()
        reason = body.reason.strip() or "чек не совпал со счётом"
        store.set_order_checked(oid, "rejected", p.email, now, reason)
        user = store.get_user_by_id(o["user_id"])
        if user:
            paid = user.get("paid_until")
            if paid and o["period_until"] and paid > o["period_until"] and o["period_from"]:
                new_until = paid - (o["period_until"] - o["period_from"])   # потом продлевали: снимаем только срок этого заказа
            else:
                new_until = o["period_from"] if o["period_from"] and o["period_from"] > now else None
            store.set_paid_until_email(user["email"], new_until)   # срок общий на все ключи человека
            off = []
            for k in keypool.pool(store.keys_by_email(user["email"])):
                if k["active"] and subs.account_state(k, now) not in subs.ALLOWED_STATES:
                    subs.suspend(store, runner, k["name"], k["id"], "payment_rejected", now)
                    off.append(k["name"])
            if off:
                mailer.send_text(user["email"], "vampn: оплата не подтверждена",
                                 "Оплата по заказу #%d не подтвердилась: %s.\n\n%s «%s» отключён. Оформить подписку снова можно в приложении vampn.\n"
                                 % (oid, reason, "Ключ" if len(off) == 1 else "Ключи", "», «".join(off)))
        log.warning("ORDER #%s rejected by %s: %s", oid, p.email, reason)
        return order_view(store.get_order(oid), full=True)

    @app.get("/v1/admin/payment-methods")
    def admin_methods(_p: Principal = Depends(admin)):
        return {"methods": [method_view(m) for m in store.list_payment_methods()]}

    @app.post("/v1/admin/payment-methods")
    def admin_method_create(body: MethodBody, p: Principal = Depends(admin)):
        if body.kind == "alipay":
            account = clean_alipay(body.alipay_account)
            if not account:
                raise BadRequest("нужен счёт Alipay: телефон с кодом страны, почта или ID")
            mid = store.create_payment_method(ALIPAY_BANK, body.holder_name.strip(), None, None, body.active, "alipay", account)
            log.warning("PAYMENT METHOD #%s (alipay) added by %s", mid, p.email)
            return method_view(store.get_payment_method(mid))
        if not (body.bank or "").strip():
            raise BadRequest("укажите банк")
        card, phone = clean_card(body.card_number), clean_phone(body.sbp_phone)
        if not card and not phone:
            raise BadRequest("нужен номер карты или телефон для СБП")
        mid = store.create_payment_method(body.bank.strip(), body.holder_name.strip(), card, phone, body.active)
        log.warning("PAYMENT METHOD #%s added by %s", mid, p.email)
        return method_view(store.get_payment_method(mid))

    @app.patch("/v1/admin/payment-methods/{mid}")
    def admin_method_patch(mid: int, body: MethodPatch, p: Principal = Depends(admin)):
        m = store.get_payment_method(mid)
        if not m:
            raise NotFound("нет таких реквизитов")
        fields = {}
        sent = body.model_dump(exclude_unset=True)
        if "bank" in sent and body.bank:
            fields["bank"] = body.bank.strip()
        if "holder_name" in sent and body.holder_name:
            fields["holder_name"] = body.holder_name.strip()
        if "card_number" in sent:
            fields["card_number"] = clean_card(body.card_number)
        if "sbp_phone" in sent:
            fields["sbp_phone"] = clean_phone(body.sbp_phone)
        if "alipay_account" in sent:
            fields["alipay_account"] = clean_alipay(body.alipay_account)
        if "active" in sent and body.active is not None:
            fields["active"] = 1 if body.active else 0
        if (m.get("kind") or "transfer") == "alipay":
            for f in ("card_number", "sbp_phone", "bank"):
                fields.pop(f, None)
            if not fields.get("alipay_account", m.get("alipay_account")):
                raise BadRequest("нужен счёт Alipay: телефон с кодом страны, почта или ID")
        else:
            fields.pop("alipay_account", None)
            card = fields.get("card_number", m["card_number"])
            phone = fields.get("sbp_phone", m["sbp_phone"])
            if not card and not phone:
                raise BadRequest("нужен номер карты или телефон для СБП")
        store.update_payment_method(mid, fields)
        log.warning("PAYMENT METHOD #%s changed by %s", mid, p.email)
        return method_view(store.get_payment_method(mid))

    @app.get("/v1/admin/events")
    def admin_events(name: Optional[str] = None, _p: Principal = Depends(admin)):
        uid = None
        if name:
            u = store.get_user(name) if security.valid_name(name) else None
            if not u:
                raise NotFound("нет такого пользователя")
            uid = u["id"]
        return {"events": [dict(e, created_at=e["created_at"].isoformat() + "Z") for e in store.list_events(uid)]}

    @app.post("/v1/admin/users")
    def admin_create(body: NewUser, p: Principal = Depends(admin)):
        email = security.normalize_email(body.email)
        if not security.valid_name(body.name) or not security.valid_email(email):
            raise BadRequest("плохое имя или почта")
        existing = store.get_user(body.name)
        if existing and existing["active"]:
            raise Conflict("пользователь уже есть")
        placed = ""
        if body.cell is not None:
            # vampn сам дописывает строку «ИМЯ ПОЧТА ЯЧЕЙКА» в users.conf (без номера - в самую свободную ячейку) и применяет её в ячейке;
            # запись в базе ниже согласуется с файлом при следующей синхронизации без конфликта
            arg = " ".join([body.name, email] + ([str(body.cell)] if body.cell else []))
            commands.build_argv("add", arg)
            log.warning("ADD user=%s cell=%s by %s", body.name, body.cell or "auto", p.email)
            placed = runner.run_ok("add", arg, timeout=180).strip()
        if placed:
            # пока vampn применял строку, синхронизация могла уже завести пользователя в базе сама: тогда вторую запись не делаем
            existing = store.get_user(body.name)
            if existing and existing["active"]:
                return {"id": existing["id"], "note": placed, "placed": True}
        if existing:
            store.restore_user(body.name, email)
            store.add_event(existing["id"], "restored", existing["email"], email, "app")
            uid = existing["id"]
        else:
            uid = store.create_user(body.name, email, body.role)
            store.add_event(uid, "created", None, email, "app")
        note = placed or "ключ придёт на почту в течение минуты после синхронизации со списком vampn"
        return {"id": uid, "note": note, "placed": bool(placed)}

    @app.patch("/v1/admin/users/{name}")
    def admin_patch(name: str, body: UserPatch, p: Principal = Depends(admin)):
        u = store.get_user(name) if security.valid_name(name) else None
        if not u:
            raise NotFound("нет такого пользователя")
        now = now_fn()
        if body.email is not None:
            email = security.normalize_email(body.email)
            if not security.valid_email(email):
                raise BadRequest("плохая почта")
            if email != u["email"]:
                store.set_email(name, email)
                store.add_event(u["id"], "email_changed", u["email"], email, "app")
        if body.role is not None and body.role != u["role"]:
            if u["role"] == "admin" and body.role != "admin" and len([x for x in store.list_users() if x["role"] == "admin" and x["active"]]) <= 1:
                raise Conflict("нельзя снять роль с последнего суперадмина")
            store.set_role(name, body.role)
            store.add_event(u["id"], "role_changed", u["role"], body.role, "app")
        if body.subscription_exempt is not None and bool(u.get("subscription_exempt")) != body.subscription_exempt:
            store.set_exempt_email(u["email"], body.subscription_exempt)   # отметка про человека: на все его ключи
            store.add_event(u["id"], "exempt_changed", str(bool(u.get("subscription_exempt"))).lower(),
                            str(body.subscription_exempt).lower(), "app")
        if body.active is not None and bool(u["active"]) != body.active:
            if not body.active:
                if u["role"] == "admin" and len([x for x in store.list_users() if x["role"] == "admin" and x["active"]]) <= 1:
                    raise Conflict("нельзя отозвать последнего суперадмина")
                store.revoke_user(name, "revoked_in_app", now)
                store.revoke_user_sessions([u["id"]], now)
                store.add_event(u["id"], "revoked", u["email"], None, "app")
            else:
                store.restore_user(name, body.email or u["email"])
                store.add_event(u["id"], "restored", None, body.email or u["email"], "app")
        return {"ok": True}

    return app
