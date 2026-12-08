import logging
from datetime import timedelta
from typing import List, Optional

from fastapi import Depends, FastAPI, Header, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from . import cells, commands, emergency as em, security
from .auth_service import AuthService, Principal
from .config import Settings, load_settings
from .errors import ApiError, BadRequest, CommandFailed, Conflict, Forbidden, Locked, NotFound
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
        """Учётка, ключом которой можно управлять: своя (по почте) или любая для админа."""
        if not security.valid_name(name):
            raise BadRequest("плохое имя")
        for a in p.accounts:
            if a["name"] == name:
                return a
        if p.is_admin:
            u = store.get_user(name)
            if u and u["active"]:
                return u
        raise NotFound("нет такого пользователя")

    def public_account(a):
        return {"name": a["name"], "role": a["role"]}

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
        role = "admin" if any(a["role"] == "admin" for a in accounts) else "user"
        return {"token": token, "expires_at": expires.isoformat() + "Z",
                "user": {"email": security.normalize_email(body.email), "role": role,
                         "accounts": [public_account(a) for a in accounts]}}

    @app.post("/v1/auth/logout")
    def auth_logout(p: Principal = Depends(current)):
        auth.logout(p.token)
        return {"ok": True}

    @app.get("/v1/me")
    def me(p: Principal = Depends(current)):
        return {"email": p.email, "role": p.role, "accounts": [public_account(a) for a in p.accounts]}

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

    @app.post("/v1/control/rotate")
    def rotate(body: RotateBody, p: Principal = Depends(current)):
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
        if name not in {a["name"] for a in p.accounts} and not (p.is_admin and (user or st)):
            raise NotFound("нет такого ключа")  # чужой ключ и несуществующий неотличимы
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

    @app.post("/v1/keys/{name}/link")
    def key_link(name: str, notification_id: Optional[int] = None, p: Principal = Depends(current)):
        acc = account_for(p, name)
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
        runner.run_ok("resend", acc["name"])
        return {"ok": True}

    @app.post("/v1/keys/{name}/reissue")
    def key_reissue(name: str, p: Principal = Depends(current)):
        acc = account_for(p, name)
        runner.run_ok("reissue", acc["name"])  # vampn сам отправляет новый ключ на почту
        now = now_fn()
        # при отправке письма vampn сам заводит ключ и уведомление в базе (хук в его почтовой части): второе не создаём
        recent = store.recent_key_notification(acc["id"], now - timedelta(minutes=2))
        if recent:
            key_id, nid = recent["key_id"], recent["id"]
        else:
            key_id = store.add_key(acc["id"], acc["name"], "reissued", p.accounts[0]["name"], now)
            nid = store.add_notification(acc["id"], key_id, "key", "Новый ключ VPN", now)
            store.mark_notification(nid, [acc["id"]], "email_sent_at", now)
        devices = store.devices_by_email(acc["email"])
        if devices and push.send(devices, "Новый ключ VPN", "Откройте приложение, чтобы получить ключ") > 0:
            store.mark_notification(nid, [acc["id"]], "push_sent_at", now_fn())
        return {"key_id": key_id, "notification_id": nid}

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
        iso = lambda v: v.isoformat() + "Z" if v else None
        return {"users": [dict(u, active=bool(u["active"]), revoked_at=iso(u["revoked_at"]), created_at=iso(u["created_at"]))
                          for u in store.list_users()]}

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
