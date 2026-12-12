"""Ключи человека (до трёх), перевыпуск с заменой, передача ключа другу по почте и QR, оплата на Alipay."""
import base64
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from fakes import Clock, FakeMailer, FakePush, FakeRunner, FakeStore
from vampn_api import keypool, subscriptions as subs
from vampn_api.config import Settings
from vampn_api.main import create_app

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


@pytest.fixture
def kp(tmp_path):
    class E:
        pass
    e = E()
    e.clock, e.store, e.mailer, e.runner, e.push = Clock(), FakeStore(), FakeMailer(), FakeRunner(), FakePush()
    e.settings = Settings(secret="test-secret", receipts_dir=str(tmp_path / "receipts"), receipt_max_bytes=4096)
    e.store.add("boss", "boss@example.com", "admin")
    e.store.add("owner", "owner@example.com", subscription_exempt=1)     # платить не нужно: можно делиться
    e.store.add("friend", "friend@example.com", subscription_exempt=1)
    e.store.add("legacy", "legacy@example.com")                          # не отмечен и не оплачен
    e.client = TestClient(create_app(e.settings, e.store, e.mailer, e.runner, e.push, e.clock))

    def code_login(path, email):
        assert e.client.post(path + "/request", json={"email": email}).status_code == 200
        r = e.client.post(path + "/verify", json={"email": email, "code": e.mailer.last_code(email)})
        assert r.status_code == 200, r.text
        return {"Authorization": "Bearer " + r.json()["token"]}, r.json()

    e.login = lambda email: code_login("/v1/auth", email)
    e.buy = lambda email: code_login("/v1/buy", email)
    e.admin, _ = e.login("boss@example.com")

    def mine(h):
        r = e.client.get("/v1/keys/mine", headers=h)
        assert r.status_code == 200, r.text
        return r.json()

    e.mine = mine
    return e


def names(mine, pool_only=True):
    return [k["name"] for k in mine["keys"] if k["in_pool"] or not pool_only]


# ---------- до трёх ключей, новый ключ, перевыпуск с заменой ----------

def test_new_keys_up_to_three_then_must_choose_which_to_replace(kp):
    h, _ = kp.login("owner@example.com")
    m = kp.mine(h)
    assert m["limit"] == 3 and m["count"] == 1 and names(m) == ["owner"] and m["incoming"] == []
    first = kp.client.post("/v1/keys/new", json={}, headers=h)
    assert first.status_code == 200, first.text
    k2 = first.json()["name"]
    assert ("add", "%s owner@example.com" % k2) in kp.runner.calls           # ключ сразу уходит на почту
    new_row = kp.store.get_user(k2)
    assert new_row["active"] == 1 and new_row["subscription_exempt"] == 1     # «без подписки» - как у остальных ключей
    kp.clock.advance(minutes=1)
    k3 = kp.client.post("/v1/keys/new", json={}, headers=h).json()["name"]
    kp.clock.advance(minutes=1)
    full = kp.client.post("/v1/keys/new", json={}, headers=h)
    assert full.status_code == 409 and full.json()["limit"] == 3
    # перевыпуск: новый ключ вместо выбранного, старый остаётся в истории отозванным
    r = kp.client.post("/v1/keys/new", json={"replace": "owner"}, headers=h)
    assert r.status_code == 200 and r.json()["replaced"] == "owner"
    k4 = r.json()["name"]
    assert ("del", "owner") in kp.runner.calls
    old = kp.store.get_user("owner")
    assert old["active"] == 0 and old["revoked_reason"] == "replaced"
    m = kp.mine(h)
    assert m["count"] == 3 and sorted(names(m)) == sorted([k2, k3, k4])
    hist = next(k for k in m["keys"] if k["name"] == "owner")
    assert hist["in_pool"] is False and hist["revoked_reason"] == "replaced" and hist["revoked_at"]
    assert [k["name"] for k in m["keys"]][0] == k4                          # новые сверху
    # сессия была открыта на заменённом ключе: вход остаётся, у человека есть другие ключи
    assert kp.client.get("/v1/me", headers=h).status_code == 200
    assert kp.client.post("/v1/keys/new", json={"replace": "owner"}, headers=h).status_code == 404   # уже в истории


def test_new_key_needs_subscription_and_superadmin_has_no_limit(kp):
    hl, _ = kp.login("legacy@example.com")
    r = kp.client.post("/v1/keys/new", json={}, headers=hl)
    assert r.status_code == 402 and r.json()["error"] == "subscription_required"
    hp, _ = kp.buy("new@example.com")                                         # почта подтверждена, оплаты нет
    assert kp.client.post("/v1/keys/new", json={}, headers=hp).status_code == 402
    for _ in range(4):
        kp.clock.advance(minutes=1)
        assert kp.client.post("/v1/keys/new", json={}, headers=kp.admin).status_code == 200
    assert kp.mine(kp.admin)["limit"] is None and kp.mine(kp.admin)["count"] == 5


def test_paid_new_key_gets_same_period(kp):
    until = kp.clock() + timedelta(days=40)
    kp.store.add("payer", "payer@example.com", paid_until=until)
    h, _ = kp.login("payer@example.com")
    name = kp.client.post("/v1/keys/new", json={}, headers=h).json()["name"]
    assert kp.store.get_user(name)["paid_until"] == until
    assert kp.client.post("/v1/keys/%s/link" % name, headers=h).status_code == 200


# ---------- передача по почте ----------

def test_share_by_email_accept_use_and_recall(kp):
    ho, _ = kp.login("owner@example.com")
    hf, _ = kp.login("friend@example.com")
    bad = kp.client.post("/v1/keys/owner/share", json={"email": "nobody@example.com"}, headers=ho)
    assert bad.status_code == 404                                            # такого человека в приложении нет
    assert kp.client.post("/v1/keys/owner/share", json={"email": "owner@example.com"}, headers=ho).status_code == 400
    r = kp.client.post("/v1/keys/owner/share", json={"email": "Friend@Example.com"}, headers=ho)
    assert r.status_code == 200 and r.json()["status"] == "offered" and r.json()["to_email"] == "friend@example.com"
    assert any(e == "friend@example.com" and "передали" in subj for e, subj, _t in kp.mailer.letters)
    me = kp.client.get("/v1/me", headers=hf).json()
    assert me["offers"] == 1 and me["shared_key"] is None
    inc = kp.mine(hf)["incoming"]
    assert len(inc) == 1 and inc[0]["name"] == "owner" and inc[0]["owner_email"] == "owner@example.com"
    acc = kp.client.post("/v1/shares/%d/accept" % inc[0]["id"], headers=hf)
    assert acc.status_code == 200 and acc.json()["status"] == "accepted"
    me = kp.client.get("/v1/me", headers=hf).json()
    assert me["shared_key"]["name"] == "owner" and me["offers"] == 0
    # ключ у друга: владелец его не получает, друг получает настройки для туннеля и статистику
    taken = kp.client.post("/v1/keys/owner/link", headers=ho)
    assert taken.status_code == 409 and taken.json()["shared_to"] == "friend@example.com"
    assert kp.client.post("/v1/keys/owner/resend", headers=ho).status_code == 409
    conf = kp.client.post("/v1/shares/%d/conf" % inc[0]["id"], headers=hf)
    assert conf.status_code == 200 and conf.json()["conf"].startswith("[Interface]") and conf.json()["link"] is None
    assert kp.client.get("/v1/stats/keys/owner", headers=hf).status_code == 200
    assert kp.client.get("/v1/stats/keys/owner", headers=kp.login("legacy@example.com")[0]).status_code == 404
    assert kp.client.get("/v1/me", headers=ho).json()["lent"] == ["owner"]
    own = next(k for k in kp.mine(ho)["keys"] if k["name"] == "owner")
    assert own["share"]["status"] == "accepted" and own["share"]["to_email"] == "friend@example.com"
    # владелец забирает: ключ перевыпускается, копия у друга больше не работает
    rec = kp.client.post("/v1/keys/owner/recall", headers=ho)
    assert rec.status_code == 200 and rec.json()["reissued"] is True
    assert ("reissue", "owner") in kp.runner.calls
    assert kp.client.post("/v1/shares/%d/conf" % inc[0]["id"], headers=hf).status_code == 409
    assert kp.client.get("/v1/me", headers=hf).json()["shared_key"] is None
    assert kp.client.post("/v1/keys/owner/link", headers=ho).status_code == 200
    friend_id = kp.store.get_user("friend")["id"]
    assert any(n["user_id"] == friend_id and "забрал" in n["title"] for n in kp.store.notifs)


def test_decline_and_return(kp):
    ho, _ = kp.login("owner@example.com")
    hf, _ = kp.login("friend@example.com")
    sid = kp.client.post("/v1/keys/owner/share", json={"email": "friend@example.com"}, headers=ho).json()["id"]
    assert kp.client.post("/v1/shares/%d/decline" % sid, headers=hf).status_code == 200
    assert kp.client.post("/v1/shares/%d/accept" % sid, headers=hf).status_code == 409
    assert not [c for c in kp.runner.calls if c[0] == "reissue"]             # отказ - ключ и так у владельца
    sid = kp.client.post("/v1/keys/owner/share", json={"email": "friend@example.com"}, headers=ho).json()["id"]
    hl, _ = kp.login("legacy@example.com")
    assert kp.client.post("/v1/shares/%d/accept" % sid, headers=hl).status_code == 404    # передано не ему
    kp.client.post("/v1/shares/%d/accept" % sid, headers=hf)
    assert kp.client.post("/v1/keys/owner/share", json={"email": "legacy@example.com"}, headers=ho).status_code == 409
    assert kp.client.post("/v1/shares/%d/return" % sid, headers=hf).status_code == 200
    assert ("reissue", "owner") in kp.runner.calls                           # вернулся - перевыпущен
    owner_id = kp.store.get_user("owner")["id"]
    assert any(n["user_id"] == owner_id and "вернул" in n["title"] for n in kp.store.notifs)
    assert kp.client.post("/v1/keys/owner/recall", headers=ho).status_code == 409   # уже никому не передан


# ---------- передача по QR ----------

def test_share_by_qr_once_and_only_while_fresh(kp):
    ho, _ = kp.login("owner@example.com")
    hf, _ = kp.login("friend@example.com")
    r = kp.client.post("/v1/keys/owner/share", json={"qr": True}, headers=ho)
    assert r.status_code == 200 and r.json()["qr"].startswith("vampn://share/") and r.json()["expires_at"]
    code = r.json()["qr"]
    assert kp.client.post("/v1/shares/redeem", json={"code": code}, headers=ho).status_code == 409    # свой ключ
    assert kp.client.post("/v1/shares/redeem", json={"code": "https://example.com"}, headers=hf).status_code == 400
    ok = kp.client.post("/v1/shares/redeem", json={"code": code}, headers=hf)
    assert ok.status_code == 200 and ok.json()["name"] == "owner" and ok.json()["status"] == "accepted"
    hl, _ = kp.login("legacy@example.com")
    assert kp.client.post("/v1/shares/redeem", json={"code": code}, headers=hl).status_code == 404     # одноразовый
    # новый QR при принятой передаче не выдаётся, после возврата - можно, но старый код устаревает
    assert kp.client.post("/v1/keys/owner/share", json={"qr": True}, headers=ho).status_code == 409
    kp.client.post("/v1/keys/owner/recall", headers=ho)
    code2 = kp.client.post("/v1/keys/owner/share", json={"qr": True}, headers=ho).json()["qr"]
    kp.clock.advance(minutes=11)
    late = kp.client.post("/v1/shares/redeem", json={"code": code2}, headers=hf)
    assert late.status_code == 409 and "устарел" in late.json()["message"]
    assert next(k for k in kp.mine(ho)["keys"] if k["name"] == "owner")["share"] is None


def test_qr_token_parsing():
    token, digest = keypool.new_token()
    assert keypool.token_from_text(keypool.QR_PREFIX + token) == token and keypool.token_hash(token) == digest
    assert keypool.token_from_text(" %s " % token) == token
    assert keypool.token_from_text("vampn://share/../../etc") is None and keypool.token_from_text("") is None


# ---------- друг без подписки: только туннель и статистика ----------

def test_friend_without_subscription_uses_shared_key_but_cannot_control_server(kp):
    ho, _ = kp.login("owner@example.com")
    hg, body = kp.buy("guest@example.com")                                   # подписки нет: почта подтверждена, ключа нет
    guest = body["user"]["accounts"][0]["name"]
    assert body["user"]["shared_key"] is None
    code = kp.client.post("/v1/keys/owner/share", json={"qr": True}, headers=ho).json()["qr"]
    sid = kp.client.post("/v1/shares/redeem", json={"code": code}, headers=hg).json()["id"]
    conf = kp.client.post("/v1/shares/%d/conf" % sid, headers=hg)
    assert conf.status_code == 200                                           # без подписки, по чужому ключу
    assert kp.client.get("/v1/stats/keys/owner", headers=hg).status_code == 200
    assert kp.client.post("/v1/control/rotate", json={}, headers=hg).status_code == 403
    assert kp.client.post("/v1/control/reboot", json={}, headers=hg).status_code == 403
    assert kp.client.post("/v1/keys/%s/link" % guest, headers=hg).status_code == 402
    assert kp.client.post("/v1/keys/owner/link", headers=hg).status_code in (402, 404)   # чужой ключ напрямую не выдаётся
    hl, _ = kp.login("legacy@example.com")                                   # у кого свой ключ, управлять сервером может
    assert kp.client.post("/v1/control/reboot", json={}, headers=hl).status_code == 200


def test_one_foreign_key_at_a_time(kp):
    kp.store.add("second", "second@example.com", subscription_exempt=1)
    ho, _ = kp.login("owner@example.com")
    hs, _ = kp.login("second@example.com")
    hf, _ = kp.login("friend@example.com")
    a = kp.client.post("/v1/keys/owner/share", json={"email": "friend@example.com"}, headers=ho).json()["id"]
    b = kp.client.post("/v1/keys/second/share", json={"email": "friend@example.com"}, headers=hs).json()["id"]
    kp.client.post("/v1/shares/%d/accept" % a, headers=hf)
    kp.client.post("/v1/shares/%d/accept" % b, headers=hf)
    assert kp.client.get("/v1/me", headers=hf).json()["shared_key"]["name"] == "second"
    assert kp.store.get_share(a)["status"] == "returned" and ("reissue", "owner") in kp.runner.calls


def test_replacing_or_reissuing_a_shared_key_ends_the_share(kp):
    ho, _ = kp.login("owner@example.com")
    hf, _ = kp.login("friend@example.com")
    sid = kp.client.post("/v1/keys/owner/share", json={"email": "friend@example.com"}, headers=ho).json()["id"]
    kp.client.post("/v1/shares/%d/accept" % sid, headers=hf)
    r = kp.client.post("/v1/keys/new", json={"replace": "owner"}, headers=ho)
    assert r.status_code == 200
    assert kp.store.get_share(sid)["status"] == "revoked"
    assert ("reissue", "owner") not in kp.runner.calls                       # ключ отозван насовсем, перевыпускать нечего
    friend_id = kp.store.get_user("friend")["id"]
    assert any(n["user_id"] == friend_id and "отозван" in n["title"] for n in kp.store.notifs)
    # старый перевыпуск того же ключа тоже закрывает передачу
    new = r.json()["name"]
    sid2 = kp.client.post("/v1/keys/%s/share" % new, json={"email": "friend@example.com"}, headers=ho).json()["id"]
    kp.client.post("/v1/shares/%d/accept" % sid2, headers=hf)
    assert kp.client.post("/v1/keys/%s/reissue" % new, headers=ho).status_code == 200
    assert kp.store.get_share(sid2)["status"] == "recalled"


def test_sharing_needs_subscription(kp):
    hl, _ = kp.login("legacy@example.com")
    r = kp.client.post("/v1/keys/legacy/share", json={"qr": True}, headers=hl)
    assert r.status_code == 402


# ---------- подписка одна на человека ----------

def test_payment_covers_all_keys_of_the_person_and_reject_turns_all_off(kp):
    kp.client.post("/v1/admin/payment-methods", headers=kp.admin,
                   json=dict(bank="Т-Банк", holder_name="Анна П.", card_number="2200700012345678"))
    hb, body = kp.buy("buyer@example.com")
    first = body["user"]["accounts"][0]["name"]
    o = kp.client.post("/v1/orders", json={"months": 1}, headers=hb).json()
    kp.client.post("/v1/orders/%d/receipt" % o["id"], json={"image": base64.b64encode(PNG).decode(), "mime": "image/png"}, headers=hb)
    second = kp.client.post("/v1/keys/new", json={}, headers=hb).json()["name"]
    until = kp.store.get_user(first)["paid_until"]
    assert kp.store.get_user(second)["paid_until"] == until and kp.store.get_user(second)["active"] == 1
    kp.client.post("/v1/admin/orders/%d/reject" % o["id"], json={"reason": "нет денег"}, headers=kp.admin)
    for n in (first, second):
        u = kp.store.get_user(n)
        assert u["active"] == 0 and u["revoked_reason"] == "payment_rejected"
    letters = [t for e, s, t in kp.mailer.letters if e == "buyer@example.com" and "не подтверждена" in s]
    assert len(letters) == 1 and first in letters[0] and second in letters[0]
    # оплатил снова - включаются оба
    o2 = kp.client.post("/v1/orders", json={"months": 3}, headers=hb).json()
    r = kp.client.post("/v1/orders/%d/receipt" % o2["id"], json={"image": base64.b64encode(PNG).decode(), "mime": "image/png"}, headers=hb)
    assert r.status_code == 200
    assert kp.store.get_user(first)["active"] == 1 and kp.store.get_user(second)["active"] == 1
    assert kp.store.get_user(second)["paid_until"] == kp.store.get_user(first)["paid_until"]


def test_tick_writes_once_per_person(kp):
    now = kp.clock()
    kp.store.add("p1", "two@example.com", paid_until=now + timedelta(days=1))
    kp.store.add("p2", "two@example.com", paid_until=now + timedelta(days=1))
    kp.store.add("g1", "gone@example.com", paid_until=now - timedelta(minutes=5))
    kp.store.add("g2", "gone@example.com", paid_until=now - timedelta(minutes=5))
    assert subs.tick(kp.store, kp.runner, kp.mailer, now) == (1, 2)
    assert [e for e, _s, _t in kp.mailer.letters] == ["two@example.com", "gone@example.com"]
    assert "p1" in kp.mailer.letters[0][2] and "p2" in kp.mailer.letters[0][2]


def test_exempt_mark_applies_to_the_whole_person(kp):
    kp.store.add("legacy2", "legacy@example.com")
    assert kp.client.patch("/v1/admin/users/legacy", json={"subscription_exempt": True}, headers=kp.admin).status_code == 200
    assert kp.store.get_user("legacy2")["subscription_exempt"] == 1


# ---------- Alipay ----------

def test_alipay_requisites_and_order(kp):
    hb, _ = kp.buy("buyer@example.com")
    assert kp.client.get("/v1/plans").json()["methods"] == []
    bad = kp.client.post("/v1/admin/payment-methods", headers=kp.admin, json={"kind": "alipay", "holder_name": "ZHANG SAN"})
    assert bad.status_code == 400
    bad = kp.client.post("/v1/admin/payment-methods", headers=kp.admin,
                         json={"kind": "alipay", "holder_name": "ZHANG SAN", "alipay_account": "<script>"})
    assert bad.status_code == 400
    m = kp.client.post("/v1/admin/payment-methods", headers=kp.admin,
                       json={"kind": "alipay", "holder_name": "ZHANG SAN", "alipay_account": "+86 138 0013 8000"})
    assert m.status_code == 200, m.text
    assert m.json()["kind"] == "alipay" and m.json()["bank"] == "Alipay" and m.json()["alipay_account"] == "+86 138 0013 8000"
    assert kp.client.get("/v1/plans").json()["methods"] == ["alipay"]
    assert kp.client.post("/v1/orders", json={"months": 1}, headers=hb).status_code == 409         # перевода по карте нет
    o = kp.client.post("/v1/orders", json={"months": 3, "kind": "alipay"}, headers=hb)
    assert o.status_code == 200 and o.json()["amount"] == 600                                    # сумма в рублях по тарифу
    assert o.json()["requisites"] == {"kind": "alipay", "bank": "Alipay", "holder": "ZHANG SAN", "card": None, "phone": None,
                                      "alipay": "+86 138 0013 8000"}
    kp.client.post("/v1/admin/payment-methods", headers=kp.admin,
                   json=dict(bank="Сбер", holder_name="Иван", sbp_phone="+79000000000"))
    assert kp.client.get("/v1/plans").json()["methods"] == ["transfer", "alipay"]
    # правка реквизитов Alipay: счёт обязателен, карта не нужна
    assert kp.client.patch("/v1/admin/payment-methods/%d" % m.json()["id"], json={"alipay_account": ""}, headers=kp.admin).status_code == 400
    r = kp.client.patch("/v1/admin/payment-methods/%d" % m.json()["id"], json={"alipay_account": "zhang@example.com"}, headers=kp.admin)
    assert r.status_code == 200 and r.json()["alipay_account"] == "zhang@example.com"


def test_key_name_is_cell_and_user(kp):
    """Имя ключа в приложении - как профиль в AmneziaVPN: «vampnЯЧЕЙКА-ИМЯ»; пока ячейки нет - только имя."""
    kp.store.get_user("owner")["cell"] = 2
    h, body = kp.login("owner@example.com")
    assert body["user"]["accounts"][0]["profile"] == "vampn2-owner"
    k = kp.mine(h)["keys"][0]
    assert k["name"] == "owner" and k["profile"] == "vampn2-owner"
    new = kp.client.post("/v1/keys/new", json={}, headers=h).json()["name"]
    assert next(x for x in kp.mine(h)["keys"] if x["name"] == new)["profile"] is None   # ячейку синхронизация занесёт через минуту
    hf, _ = kp.login("friend@example.com")
    sid = kp.client.post("/v1/keys/owner/share", json={"email": "friend@example.com"}, headers=h).json()["id"]
    assert kp.client.post("/v1/shares/%d/accept" % sid, headers=hf).json()["profile"] == "vampn2-owner"
    assert kp.client.get("/v1/me", headers=hf).json()["shared_key"]["profile"] == "vampn2-owner"
    st = kp.client.get("/v1/stats/keys", headers=h).json()["keys"]
    assert next(k for k in st if k["name"] == "owner")["profile"] == "vampn2-owner"
