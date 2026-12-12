"""Интеграционный тест на настоящей MySQL-совместимой базе. Запуск:
VAMPN_TEST_DB=127.0.0.1:3399:vampn:testpw:vampn_test pytest tests/test_mysql_integration.py
Без переменной тест пропускается. База должна быть пустой тестовой (таблицы очищаются!)."""
import importlib.util
import os
import tempfile
import time
from datetime import datetime, timezone

import pymysql
import pytest
from fastapi.testclient import TestClient

from fakes import FakeMailer, FakePush, FakeRunner
from vampn_api.config import Settings
from vampn_api.main import create_app
from vampn_api.store import MySQLStore

DSN = os.environ.get("VAMPN_TEST_DB")
pytestmark = pytest.mark.skipif(not DSN, reason="VAMPN_TEST_DB не задана")


@pytest.fixture
def db():
    host, port, user, pw, name = DSN.split(":")
    s = Settings(db_host=host, db_port=int(port), db_user=user, db_password=pw, db_name=name, secret="itest",
                 receipts_dir=tempfile.mkdtemp(prefix="vampn-receipts-"))
    conn = pymysql.connect(host=host, port=int(port), user=user, password=pw, database=name, autocommit=True)
    cur = conn.cursor()
    cur.execute("SET FOREIGN_KEY_CHECKS=0")
    for t in ("user_events", "notifications", "`keys`", "sessions", "devices", "login_codes", "login_attempts", "metrics",
              "key_stats", "key_traffic", "key_events", "key_shares", "orders", "payment_methods", "users"):
        cur.execute("TRUNCATE TABLE " + t)
    cur.execute("SET FOREIGN_KEY_CHECKS=1")
    # griga, mio, andrey отмечены «без подписки», как существующие пользователи, которым платить не нужно
    for n, e, r, ex in (("ahilespelid", "boss@example.com", "admin", 0), ("griga", "griga@example.com", "user", 1),
                        ("mio", "shared@example.com", "user", 1), ("andrey", "shared@example.com", "user", 1)):
        cur.execute("INSERT INTO users (name,email,role,subscription_exempt) VALUES (%s,%s,%s,%s)", (n, e, r, ex))
    mailer, runner, push = FakeMailer(), FakeRunner(), FakePush()
    app = create_app(s, MySQLStore(s), mailer, runner, push)
    c = TestClient(app)

    def login(email, device=None):
        c.post("/v1/auth/request", json={"email": email})
        body = {"email": email, "code": mailer.last_code(email)}
        if device:
            body["device"] = device
        r = c.post("/v1/auth/verify", json=body)
        assert r.status_code == 200, r.text
        return {"Authorization": "Bearer " + r.json()["token"]}, r.json()

    yield c, cur, login, mailer, runner, push
    conn.close()


def test_full_flow_on_real_database(db):
    c, cur, login, mailer, runner, push = db
    hg, body = login("griga@example.com", {"platform": "android", "name": "Pixel", "push_token": "tok-real-1"})
    assert body["user"]["accounts"] == [{"name": "griga", "profile": None, "role": "user",
                                         "subscription": {"state": "exempt", "paid_until": None, "exempt": True}}]
    assert body["user"]["shared_key"] is None and body["user"]["offers"] == 0 and body["user"]["lent"] == []
    assert c.get("/v1/me", headers=hg).json()["email"] == "griga@example.com"

    # повторный вход с тем же push_token не создаёт второе устройство
    login("griga@example.com", {"platform": "android", "name": "Pixel", "push_token": "tok-real-1"})
    cur.execute("SELECT COUNT(*) FROM devices")
    assert cur.fetchone()[0] == 1

    r = c.post("/v1/keys/griga/reissue", headers=hg)
    assert r.status_code == 200
    nid = r.json()["notification_id"]
    notes = c.get("/v1/notifications", headers=hg).json()["notifications"]
    assert notes[0]["email_sent_at"] and notes[0]["push_sent_at"] and notes[0]["read_at"] is None
    assert c.post("/v1/notifications/%d/read" % nid, headers=hg).status_code == 200
    assert c.post("/v1/notifications/%d/read" % nid, headers=hg).status_code == 200  # повтор не ломается
    notes = c.get("/v1/notifications", headers=hg).json()["notifications"]
    assert notes[0]["read_at"] and notes[0]["delivered_at"]
    assert len(c.get("/v1/keys", headers=hg).json()["keys"]) == 1

    hs, sbody = login("shared@example.com")
    assert sorted(a["name"] for a in sbody["user"]["accounts"]) == ["andrey", "mio"]
    assert c.get("/v1/notifications", headers=hs).json()["notifications"] == []


def test_admin_flow_and_soft_revoke_on_real_database(db):
    c, cur, login, *_ = db
    hb, _ = login("boss@example.com")
    assert c.post("/v1/admin/users", headers=hb, json={"name": "newbie", "email": "new@example.com"}).status_code == 200
    users = {u["name"]: u for u in c.get("/v1/admin/users", headers=hb).json()["users"]}
    assert users["newbie"]["active"] is True and users["newbie"]["role"] == "user"

    hg, _ = login("griga@example.com")
    assert c.patch("/v1/admin/users/griga", headers=hb, json={"active": False}).status_code == 200
    assert c.get("/v1/me", headers=hg).status_code == 401
    cur.execute("SELECT active, revoked_at IS NOT NULL, revoked_reason FROM users WHERE name='griga'")
    assert cur.fetchone() == (0, 1, "revoked_in_app")
    cur.execute("SELECT COUNT(*) FROM users WHERE name='griga'")
    assert cur.fetchone()[0] == 1  # запись остаётся

    assert c.post("/v1/admin/users", headers=hb, json={"name": "griga", "email": "griga@example.com"}).status_code == 200
    events = [e["event"] for e in c.get("/v1/admin/events?name=griga", headers=hb).json()["events"]]
    assert events == ["restored", "revoked"]


def test_key_pool_sharing_and_alipay_on_real_database(db):
    """Новый ключ, замена, передача по почте и QR, возврат, Alipay - настоящий SQL."""
    c, cur, login, mailer, runner, push = db
    hs, _ = login("shared@example.com")                                  # у почты два ключа: mio и andrey
    mine = c.get("/v1/keys/mine", headers=hs).json()
    assert mine["limit"] == 3 and mine["count"] == 2
    r = c.post("/v1/keys/new", json={}, headers=hs)
    assert r.status_code == 200, r.text
    third = r.json()["name"]
    cur.execute("SELECT active, subscription_exempt, revoked_reason FROM users WHERE name=%s", (third,))
    assert cur.fetchone() == (1, 1, None)
    assert c.post("/v1/keys/new", json={}, headers=hs).status_code == 409
    r = c.post("/v1/keys/new", json={"replace": "mio"}, headers=hs)
    assert r.status_code == 200 and r.json()["replaced"] == "mio"
    cur.execute("SELECT active, revoked_reason FROM users WHERE name='mio'")
    assert cur.fetchone() == (0, "replaced")
    assert c.get("/v1/me", headers=hs).status_code == 200               # сессия была на mio: вход остаётся
    keys = c.get("/v1/keys/mine", headers=hs).json()["keys"]
    assert len(keys) == 4 and [k["in_pool"] for k in keys].count(True) == 3

    # передача по почте griga, принятие, настройки, возврат
    hg, _ = login("griga@example.com")
    sid = c.post("/v1/keys/andrey/share", json={"email": "griga@example.com"}, headers=hs).json()["id"]
    assert c.get("/v1/me", headers=hg).json()["offers"] == 1
    assert c.post("/v1/shares/%d/accept" % sid, headers=hg).json()["status"] == "accepted"
    assert c.post("/v1/keys/andrey/link", headers=hs).status_code == 409
    assert c.post("/v1/shares/%d/conf" % sid, headers=hg).status_code == 200
    assert c.post("/v1/shares/%d/return" % sid, headers=hg).status_code == 200
    cur.execute("SELECT status, ended_at IS NOT NULL, token_hash FROM key_shares WHERE id=%s", (sid,))
    assert cur.fetchone() == ("returned", 1, None)

    # QR: код хранится только хэшем, одноразовый
    qr = c.post("/v1/keys/andrey/share", json={"qr": True}, headers=hs).json()
    cur.execute("SELECT via, status, LENGTH(token_hash), token_expires_at > UTC_TIMESTAMP() FROM key_shares WHERE id=%s", (qr["id"],))
    assert cur.fetchone() == ("qr", "offered", 64, 1)
    assert c.post("/v1/shares/redeem", json={"code": qr["qr"]}, headers=hg).json()["name"] == "andrey"
    assert c.post("/v1/shares/redeem", json={"code": qr["qr"]}, headers=hg).status_code == 404
    assert c.post("/v1/keys/andrey/recall", headers=hs).json()["reissued"] is True

    # Alipay: реквизиты и заказ
    hb, _ = login("boss@example.com")
    m = c.post("/v1/admin/payment-methods", headers=hb, json={"kind": "alipay", "holder_name": "ZHANG SAN", "alipay_account": "zhang@example.com"})
    assert m.status_code == 200 and m.json()["kind"] == "alipay"
    assert c.get("/v1/plans").json()["methods"] == ["alipay"]
    cur.execute("INSERT INTO users (name,email,role) VALUES ('payer','payer@example.com','user')")
    hp, _ = login("payer@example.com")
    o = c.post("/v1/orders", json={"months": 1, "kind": "alipay"}, headers=hp).json()
    assert o["requisites"]["kind"] == "alipay" and o["requisites"]["alipay"] == "zhang@example.com" and o["amount"] == 250


def test_receipt_and_exempt_events_on_real_database(db):
    """Чек и отметка «без подписки» пишут события paid и exempt_changed: их должен принимать ENUM в базе."""
    import base64
    c, cur, login, *_ = db
    hb, _ = login("boss@example.com")
    c.post("/v1/admin/payment-methods", headers=hb, json={"bank": "Т-Банк", "holder_name": "Анна", "card_number": "2200700012345678"})
    cur.execute("INSERT INTO users (name,email,role) VALUES ('buyer','buyer@example.com','user')")
    assert c.patch("/v1/admin/users/buyer", headers=hb, json={"subscription_exempt": True}).status_code == 200
    assert c.patch("/v1/admin/users/buyer", headers=hb, json={"subscription_exempt": False}).status_code == 200
    hp, _ = login("buyer@example.com")
    o = c.post("/v1/orders", json={"months": 1}, headers=hp).json()
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    r = c.post("/v1/orders/%d/receipt" % o["id"], json={"image": base64.b64encode(png).decode(), "mime": "image/png"}, headers=hp)
    assert r.status_code == 200, r.text
    cur.execute("SELECT e.event FROM user_events e JOIN users u ON u.id=e.user_id WHERE u.name='buyer' ORDER BY e.id")
    assert [x[0] for x in cur.fetchall()] == ["exempt_changed", "exempt_changed", "paid"]


def load_collector():
    path = os.path.join(os.path.dirname(__file__), "..", "..", "metrics", "vampn-metrics.py")
    spec = importlib.util.spec_from_file_location("vampn_metrics", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_key_stats_written_by_collector_are_read_by_api(db):
    """Настоящий SQL сборщика (upsert, часовые корзины, события, пояс UTC) и чтение его же данных ручками API."""
    c, cur, login, *_ = db
    m = load_collector()
    now = int(time.time())
    srv = ("основной", "198.51.100.7")

    def rows(*r):
        return m.parse_peers("".join("\t".join(str(v) for v in srv + x) + "\n" for x in r))[1]

    def run(state, server, rs, ts, cleanup=False):
        state, ch = m.diff_peers(state, server, rs, ts)
        for line in m.build_peers_sql(ch, cleanup).splitlines():
            cur.execute(line)
        return state

    st = run({}, srv, rows(("griga", "203.0.113.5", now - 3000, 1000, 2000), ("mio", "-", 0, 0, 0)), now - 3010)
    st = run(st, srv, rows(("griga", "203.0.113.5", now - 2940, 1500, 5000), ("mio", "-", 0, 0, 0)), now - 2950)
    # через 49 минут новое рукопожатие с другого IP клиента, сервер сменил адрес; заодно проверяем запросы очистки
    run(st, ("основной", "203.0.113.77"), rows(("griga", "198.51.100.50", now - 5, 1600, 5100), ("mio", "-", 0, 0, 0)), now,
        cleanup=True)

    hb, _ = login("boss@example.com")
    allk = {k["name"]: k for k in c.get("/v1/stats/keys", headers=hb).json()["keys"]}
    g = allk["griga"]
    assert (g["up_total"], g["down_total"], g["connections"]) == (600, 3100, 1)
    assert (g["up_24h"], g["down_24h"]) == (600, 3100) and g["online"] is True
    assert (g["last_client_ip"], g["last_server"], g["last_server_ip"]) == ("198.51.100.50", "основной", "203.0.113.77")
    assert allk["mio"]["connections"] == 0 and allk["mio"]["up_total"] == 0 and allk["mio"]["online"] is False
    utc = lambda ts: datetime.fromtimestamp(ts, timezone.utc).replace(tzinfo=None)  # noqa: E731
    assert datetime.strptime(g["last_seen_at"], "%Y-%m-%dT%H:%M:%SZ") == utc(now - 5)
    assert datetime.strptime(g["first_seen_at"], "%Y-%m-%dT%H:%M:%SZ") == utc(now - 3000)

    hg, _ = login("griga@example.com")
    assert [k["name"] for k in c.get("/v1/stats/keys", headers=hg).json()["keys"]] == ["griga"]
    assert c.get("/v1/stats/keys/mio", headers=hg).status_code == 404
    d = c.get("/v1/stats/keys/griga", headers=hg).json()
    assert sorted(e["kind"] for e in d["events"]) == ["client_ip", "connect", "server_ip"]
    assert d["client_ips"] == [{"ip": "198.51.100.50", "connects": 1, "last_at": d["client_ips"][0]["last_at"]}]
    assert len(d["days"]) == 1 and (d["days"][0]["up"], d["days"][0]["down"]) == (600, 3100)
    server_ip = [e for e in d["events"] if e["kind"] == "server_ip"][0]
    assert server_ip["key"] is None and (server_ip["old"], server_ip["new"]) == ("198.51.100.7", "203.0.113.77")


def test_lockout_persists_in_database(db):
    c, cur, login, mailer, *_ = db
    c.post("/v1/auth/request", json={"email": "griga@example.com"})
    real = mailer.last_code("griga@example.com")
    wrong = "0000" if real != "0000" else "1111"
    codes = [c.post("/v1/auth/verify", json={"email": "griga@example.com", "code": wrong}).status_code for _ in range(6)]
    assert codes == [401, 401, 401, 401, 401, 429]
    assert c.post("/v1/auth/verify", json={"email": "griga@example.com", "code": real}).status_code == 429
    cur.execute("SELECT locked_until > UTC_TIMESTAMP() FROM login_attempts WHERE scope_key='email:griga@example.com'")
    assert cur.fetchone()[0] == 1
