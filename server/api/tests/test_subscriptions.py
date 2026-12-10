"""Подписка: покупка с экрана входа, чек, выдача ключа, окно оплаты, проверка админом, продление, срок."""
import base64
import os
import random
import re
import stat
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from fakes import Clock, FakeMailer, FakePush, FakeRunner, FakeStore
from vampn_api import subscriptions as subs
from vampn_api.config import Settings
from vampn_api.main import create_app

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64


def b64(data):
    return base64.b64encode(data).decode()


@pytest.fixture
def sub(tmp_path):
    class E:
        pass
    e = E()
    e.clock, e.store, e.mailer, e.runner, e.push = Clock(), FakeStore(), FakeMailer(), FakeRunner(), FakePush()
    e.receipts = str(tmp_path / "receipts")
    e.settings = Settings(secret="test-secret", receipts_dir=e.receipts, receipt_max_bytes=4096)
    e.store.add("boss", "boss@example.com", "admin")
    e.store.add("legacy", "legacy@example.com")                                  # старый пользователь: не отмечен, срока нет
    e.store.add("friend", "friend@example.com", subscription_exempt=1)            # отмечен админом «без подписки»
    e.client = TestClient(create_app(e.settings, e.store, e.mailer, e.runner, e.push, e.clock))

    def code_login(path, email):
        assert e.client.post(path + "/request", json={"email": email}).status_code == 200
        r = e.client.post(path + "/verify", json={"email": email, "code": e.mailer.last_code(email)})
        assert r.status_code == 200, r.text
        return {"Authorization": "Bearer " + r.json()["token"]}, r.json()

    e.buy = lambda email: code_login("/v1/buy", email)
    e.login = lambda email: code_login("/v1/auth", email)

    def method(**kw):
        body = dict(bank="Т-Банк", holder_name="Анна П.", card_number="2200 7000 1234 5678", sbp_phone="8 912 345-67-89")
        body.update(kw)
        r = e.client.post("/v1/admin/payment-methods", json=body, headers=e.admin)
        assert r.status_code == 200, r.text
        return r.json()

    e.admin, _ = e.login("boss@example.com")
    e.method = method
    return e


def account(body, name=None):
    accs = body["user"]["accounts"] if "user" in body else body["accounts"]
    return next(a for a in accs if name is None or a["name"] == name)


def test_plans_are_public_and_priced_per_month(sub):
    r = sub.client.get("/v1/plans")
    assert r.status_code == 200
    assert r.json()["plans"] == [{"months": 1, "per_month": 250, "total": 250},
                                 {"months": 3, "per_month": 200, "total": 600},
                                 {"months": 12, "per_month": 180, "total": 2160}]


def test_login_code_still_goes_only_to_known_mail_but_purchase_code_goes_to_any(sub):
    sub.client.post("/v1/auth/request", json={"email": "new@example.com"})
    assert not [e for e, _c in sub.mailer.sent if e == "new@example.com"]
    sub.client.post("/v1/buy/request", json={"email": "new@example.com"})
    assert [e for e, _c in sub.mailer.sent if e == "new@example.com"]


def test_wrong_purchase_code_creates_nothing(sub):
    sub.client.post("/v1/buy/request", json={"email": "new@example.com"})
    r = sub.client.post("/v1/buy/verify", json={"email": "new@example.com", "code": "0000" if sub.mailer.last_code("new@example.com") != "0000" else "1111"})
    assert r.status_code == 401
    assert not sub.store.login_accounts_by_email("new@example.com")


def test_new_buyer_gets_pretty_name_waits_for_payment_and_cannot_take_key(sub):
    h, body = sub.buy("new@example.com")
    acc = account(body)
    assert re.fullmatch(r"[a-z]+-[a-z]+(\d\d)?", acc["name"]) and len(acc["name"]) <= 15
    assert acc["subscription"]["state"] == "pending"
    u = sub.store.get_user(acc["name"])
    assert u["active"] == 0 and u["revoked_reason"] == "awaiting_payment"
    assert not [c for c in sub.runner.calls if c[0] == "add"]               # ключа нет до чека
    r = sub.client.post("/v1/keys/%s/link" % acc["name"], headers=h)
    assert r.status_code == 402 and r.json()["error"] == "subscription_required" and r.json()["state"] == "pending"
    assert sub.client.get("/v1/me", headers=h).status_code == 200


def test_order_needs_payment_methods_and_shows_requisites_round_robin(sub):
    h, body = sub.buy("new@example.com")
    r = sub.client.post("/v1/orders", json={"months": 3}, headers=h)
    assert r.status_code == 409                                              # реквизитов ещё нет
    m1 = sub.method()
    assert m1["card_number"] == "2200700012345678" and m1["sbp_phone"] == "+79123456789"
    m2 = sub.method(bank="Сбер", holder_name="Иван С.", card_number=None, sbp_phone="+7 900 000 00 00")
    o1 = sub.client.post("/v1/orders", json={"months": 3}, headers=h).json()
    assert o1["amount"] == 600 and o1["months"] == 3 and o1["status"] == "created"
    assert o1["requisites"] == {"kind": "transfer", "bank": "Т-Банк", "holder": "Анна П.", "card": "2200700012345678",
                                "phone": "+79123456789", "alipay": None}
    sub.clock.advance(minutes=1)
    o2 = sub.client.post("/v1/orders", json={"months": 12}, headers=h).json()
    assert o2["requisites"]["bank"] == "Сбер" and o2["amount"] == 2160        # следующие по очереди реквизиты
    assert sub.store.get_order(o1["id"])["status"] == "cancelled"            # прежний неоплаченный заказ заменён
    assert sub.client.post("/v1/orders", json={"months": 2}, headers=h).status_code == 400
    sub.client.patch("/v1/admin/payment-methods/%d" % m2["id"], json={"active": False}, headers=sub.admin)
    sub.clock.advance(minutes=1)
    o3 = sub.client.post("/v1/orders", json={"months": 1}, headers=h).json()
    assert o3["requisites"]["bank"] == "Т-Банк" and o3["amount"] == 250


def test_receipt_opens_access_at_once_and_admin_sees_it(sub):
    sub.method()
    h, body = sub.buy("new@example.com")
    name = account(body)["name"]
    o = sub.client.post("/v1/orders", json={"months": 1}, headers=h).json()
    bad = sub.client.post("/v1/orders/%d/receipt" % o["id"], json={"image": b64(b"not an image"), "mime": "image/png"}, headers=h)
    assert bad.status_code == 400
    big = sub.client.post("/v1/orders/%d/receipt" % o["id"], json={"image": b64(PNG + b"\x00" * 5000), "mime": "image/png"}, headers=h)
    assert big.status_code == 413
    r = sub.client.post("/v1/orders/%d/receipt" % o["id"], json={"image": b64(PNG), "mime": "image/png"}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["order"]["status"] == "receipt_uploaded"
    assert account(r.json(), name)["subscription"]["state"] == "active"
    assert ("add", "%s new@example.com" % name) in sub.runner.calls          # ключ сразу уходит на почту
    u = sub.store.get_user(name)
    assert u["active"] == 1 and u["paid_until"] == datetime(2026, 12, 24, 12, 0, 0)
    assert sub.client.post("/v1/keys/%s/link" % name, headers=h).status_code == 200
    again = sub.client.post("/v1/orders/%d/receipt" % o["id"], json={"image": b64(PNG), "mime": "image/png"}, headers=h)
    assert again.status_code == 409
    files = os.listdir(sub.receipts)
    assert len(files) == 1 and stat.S_IMODE(os.stat(os.path.join(sub.receipts, files[0])).st_mode) == 0o600
    # админ: уведомление, список на проверку, сам чек
    boss = sub.store.get_user("boss")
    assert any(n["user_id"] == boss["id"] and "заказ #%d" % o["id"] in n["title"] for n in sub.store.notifs)
    lst = sub.client.get("/v1/admin/orders?status=receipt_uploaded", headers=sub.admin).json()["orders"]
    assert [x["id"] for x in lst] == [o["id"]] and lst[0]["email"] == "new@example.com" and lst[0]["account"] == name
    img = sub.client.get("/v1/admin/orders/%d/receipt" % o["id"], headers=sub.admin)
    assert img.status_code == 200 and img.content == PNG and img.headers["content-type"] == "image/png"
    assert sub.client.get("/v1/admin/orders/%d/receipt" % o["id"], headers=h).status_code == 403
    assert sub.client.get("/v1/admin/orders", headers=h).status_code == 403


def test_someone_elses_order_is_hidden(sub):
    sub.method()
    h1, _ = sub.buy("one@example.com")
    h2, _ = sub.buy("two@example.com")
    o = sub.client.post("/v1/orders", json={"months": 1}, headers=h1).json()
    r = sub.client.post("/v1/orders/%d/receipt" % o["id"], json={"image": b64(JPEG), "mime": "image/jpeg"}, headers=h2)
    assert r.status_code == 404
    assert sub.client.get("/v1/orders", headers=h2).json()["orders"] == []


def test_admin_reject_revokes_key_but_keeps_login_and_sends_back_to_payment(sub):
    sub.method()
    h, body = sub.buy("new@example.com")
    name = account(body)["name"]
    o = sub.client.post("/v1/orders", json={"months": 1}, headers=h).json()
    sub.client.post("/v1/orders/%d/receipt" % o["id"], json={"image": b64(PNG), "mime": "image/png"}, headers=h)
    r = sub.client.post("/v1/admin/orders/%d/reject" % o["id"], json={"reason": "сумма не та"}, headers=sub.admin)
    assert r.status_code == 200 and r.json()["status"] == "rejected" and r.json()["reject_reason"] == "сумма не та"
    assert ("del", name) in sub.runner.calls
    u = sub.store.get_user(name)
    assert u["active"] == 0 and u["revoked_reason"] == "payment_rejected" and u["paid_until"] is None
    me = sub.client.get("/v1/me", headers=h)
    assert me.status_code == 200 and account(me.json(), name)["subscription"]["state"] == "suspended"
    for action in ("link", "reissue", "resend"):
        r = sub.client.post("/v1/keys/%s/%s" % (name, action), headers=h)
        assert r.status_code == 402 and r.json()["error"] == "subscription_required"
    assert any("не подтвердилась" in t for _e, _s, t in sub.mailer.letters)
    # снова войти можно: оплатить заново
    sub.client.post("/v1/auth/logout", headers=h)
    h2, body2 = sub.login("new@example.com")
    assert account(body2, name)["subscription"]["state"] == "suspended"
    o2 = sub.client.post("/v1/orders", json={"months": 3}, headers=h2).json()
    r = sub.client.post("/v1/orders/%d/receipt" % o2["id"], json={"image": b64(JPEG), "mime": "image/jpeg"}, headers=h2)
    assert r.status_code == 200 and account(r.json(), name)["subscription"]["state"] == "active"
    assert sub.store.get_user(name)["active"] == 1


def test_verify_marks_order_checked(sub):
    sub.method()
    h, body = sub.buy("new@example.com")
    o = sub.client.post("/v1/orders", json={"months": 12}, headers=h).json()
    assert sub.client.post("/v1/admin/orders/%d/verify" % o["id"], headers=sub.admin).status_code == 409   # чека ещё нет
    sub.client.post("/v1/orders/%d/receipt" % o["id"], json={"image": b64(PNG), "mime": "image/png"}, headers=h)
    r = sub.client.post("/v1/admin/orders/%d/verify" % o["id"], headers=sub.admin)
    assert r.status_code == 200 and r.json()["status"] == "verified" and r.json()["checked_by"] == "boss@example.com"


def test_renewal_extends_from_end_and_rejecting_it_keeps_the_earlier_period(sub):
    sub.method()
    h, body = sub.buy("new@example.com")
    name = account(body)["name"]
    o1 = sub.client.post("/v1/orders", json={"months": 1}, headers=h).json()
    sub.client.post("/v1/orders/%d/receipt" % o1["id"], json={"image": b64(PNG), "mime": "image/png"}, headers=h)
    sub.clock.advance(days=10)
    o2 = sub.client.post("/v1/orders", json={"months": 3}, headers=h).json()
    sub.client.post("/v1/orders/%d/receipt" % o2["id"], json={"image": b64(PNG), "mime": "image/png"}, headers=h)
    assert sub.store.get_user(name)["paid_until"] == datetime(2027, 3, 24, 12, 0, 0)   # 24.12 + 3 мес
    assert ("add", "%s new@example.com" % name) in sub.runner.calls and len([c for c in sub.runner.calls if c[0] == "add"]) == 1
    sub.client.post("/v1/admin/orders/%d/reject" % o2["id"], json={}, headers=sub.admin)
    u = sub.store.get_user(name)
    assert u["paid_until"] == datetime(2026, 12, 24, 12, 0, 0) and u["active"] == 1     # первый месяц остался, ключ работает
    assert ("del", name) not in sub.runner.calls


def test_existing_customer_buys_without_new_account(sub):
    sub.method()
    h, body = sub.buy("legacy@example.com")
    assert [a["name"] for a in body["user"]["accounts"]] == ["legacy"]
    assert account(body)["subscription"]["state"] == "unpaid"
    r = sub.client.post("/v1/keys/legacy/link", headers=h)
    assert r.status_code == 402                                              # не отмечен и не оплачен: окно оплаты
    o = sub.client.post("/v1/orders", json={"months": 1}, headers=h).json()
    sub.client.post("/v1/orders/%d/receipt" % o["id"], json={"image": b64(PNG), "mime": "image/png"}, headers=h)
    assert not [c for c in sub.runner.calls if c[0] == "add"]                # ключ уже был, новый не нужен
    assert sub.client.post("/v1/keys/legacy/link", headers=h).status_code == 200


def test_exempt_admin_and_marked_users_never_see_payment(sub):
    hf, body = sub.login("friend@example.com")
    assert account(body)["subscription"]["state"] == "exempt"
    assert sub.client.post("/v1/keys/friend/link", headers=hf).status_code == 200
    assert sub.client.post("/v1/orders", json={"months": 1}, headers=hf).status_code == 400   # платить не за что
    assert sub.client.post("/v1/keys/boss/link", headers=sub.admin).status_code == 200
    # админ отмечает старого пользователя «без подписки» в таблице пользователей
    hl, _ = sub.login("legacy@example.com")
    assert sub.client.post("/v1/keys/legacy/link", headers=hl).status_code == 402
    r = sub.client.patch("/v1/admin/users/legacy", json={"subscription_exempt": True}, headers=sub.admin)
    assert r.status_code == 200
    assert sub.client.post("/v1/keys/legacy/link", headers=hl).status_code == 200
    users = {u["name"]: u for u in sub.client.get("/v1/admin/users", headers=sub.admin).json()["users"]}
    assert users["legacy"]["subscription_exempt"] is True and users["legacy"]["subscription"]["state"] == "exempt"
    assert sub.client.post("/v1/orders", json={"months": 1, "account": "legacy"}, headers=hl).status_code == 409


def test_tick_reminds_once_then_revokes_only_expired_paid_users(sub):
    now = sub.clock()
    sub.store.add("soon", "soon@example.com", paid_until=now + timedelta(days=2))
    sub.store.add("later", "later@example.com", paid_until=now + timedelta(days=20))
    sub.store.add("gone", "gone@example.com", paid_until=now - timedelta(minutes=1))
    sub.store.add("vip", "vip@example.com", paid_until=now - timedelta(days=1), subscription_exempt=1)
    assert subs.tick(sub.store, sub.runner, sub.mailer, now) == (1, 1)
    assert subs.tick(sub.store, sub.runner, sub.mailer, now) == (0, 0)       # повторно не пишем и не трогаем
    assert [e for e, s, _t in sub.mailer.letters] == ["soon@example.com", "gone@example.com"]
    gone = sub.store.get_user("gone")
    assert gone["active"] == 0 and gone["revoked_reason"] == "subscription_expired" and ("del", "gone") in sub.runner.calls
    for name in ("soon", "later", "vip", "legacy", "friend", "boss"):
        assert sub.store.get_user(name)["active"] == 1
    hg, body = sub.login("gone@example.com")                                 # вход остаётся, ключ - через оплату
    assert account(body)["subscription"]["state"] == "suspended"
    assert sub.client.post("/v1/keys/gone/link", headers=hg).status_code == 402


def test_tick_keeps_db_revoke_when_vampn_del_fails(sub):
    now = sub.clock()
    sub.store.add("gone", "gone@example.com", paid_until=now - timedelta(minutes=1))
    sub.runner.fail.add("del")
    subs.tick(sub.store, sub.runner, sub.mailer, now)
    assert sub.store.get_user("gone")["active"] == 0                          # синхронизация уберёт строку сама


def test_payment_method_validation(sub):
    bad = [dict(card_number="12", sbp_phone=None), dict(card_number=None, sbp_phone=None), dict(card_number=None, sbp_phone="123")]
    for b in bad:
        body = dict(bank="Банк", holder_name="Имя", **b)
        assert sub.client.post("/v1/admin/payment-methods", json=body, headers=sub.admin).status_code == 400
    m = sub.method(card_number=None, sbp_phone="9001234567")
    assert m["sbp_phone"] == "+79001234567" and m["card_number"] is None
    r = sub.client.patch("/v1/admin/payment-methods/%d" % m["id"], json={"sbp_phone": ""}, headers=sub.admin)
    assert r.status_code == 400                                              # без карты и без телефона нельзя
    lst = sub.client.get("/v1/admin/payment-methods", headers=sub.admin).json()["methods"]
    assert [x["sbp_phone"] for x in lst] == ["+79001234567"]


def test_pretty_names_are_unique_short_and_valid():
    taken = set()
    rnd = random.Random(7)
    for _ in range(300):
        n = subs.pretty_name(taken.__contains__, rnd)
        assert n not in taken and len(n) <= 15 and re.fullmatch(r"[a-z]+-[a-z]+(\d\d)?", n)
        taken.add(n)


def test_add_months_keeps_calendar_edges():
    assert subs.add_months(datetime(2026, 1, 31, 9), 1) == datetime(2026, 2, 28, 9)
    assert subs.add_months(datetime(2027, 12, 15), 3) == datetime(2028, 3, 15)
    assert subs.add_months(datetime(2026, 11, 24), 12) == datetime(2027, 11, 24)


def test_receipt_types_are_checked_by_content():
    with pytest.raises(Exception):
        subs.decode_receipt(b64(PNG), "application/pdf", 4096)
    with pytest.raises(Exception):
        subs.decode_receipt(b64(JPEG), "image/png", 4096)
    data, mime, ext = subs.decode_receipt("data:image/jpeg;base64," + b64(JPEG), "image/jpg", 4096)
    assert data == JPEG and mime == "image/jpeg" and ext == "jpg"
    assert subs.receipt_path("/tmp", "../etc/passwd") is None
