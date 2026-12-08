"""Действия суперадмина над ячейками: перенос и спасение пользователей, усыновление сервера, замена и продолжение, команды одной ячейки."""
import fnmatch
import pathlib

import pytest

from vampn_api import cells
from vampn_api.commands import CELL_SUBS, VampnRunner, build_argv
from vampn_api.errors import BadRequest

SUDOERS = pathlib.Path(__file__).parent.parent / "deploy" / "vampn-api.sudoers"


# ---------- разрешённые и запрещённые команды ----------
@pytest.mark.parametrize("sub,arg,expected", [
    ("users", "", ["users"]), ("mirror", "", ["mirror"]), ("sync", "", ["sync"]), ("snapshot", "", ["snapshot"]), ("deploy", "", ["deploy"]),
    ("cellswapabort", "1", ["cellswapabort", "1"]), ("cellswapabort", "30", ["cellswapabort", "30"]),
    ("spawnresume", "2", ["spawnresume", "2"]), ("spawnresume", "30", ["spawnresume", "30"]),
    ("mailkey", "2", ["mailkey", "2"]), ("mailkey", "30", ["mailkey", "30"]),
    ("move", "ivan 3", ["move", "ivan", "3"]), ("move", "ivan a.b-c_1 12", ["move", "ivan", "a.b-c_1", "12"]), ("move", "ivan 1", ["move", "ivan", "1"]),
    ("rescue", "2", ["rescue", "2"]), ("rescue", "2 --dry", ["rescue", "2", "--dry"]), ("rescue", "30 --hours 5", ["rescue", "30", "--hours", "5"]),
    ("rescue", "3 --hours 24 --dry", ["rescue", "3", "--hours", "24", "--dry"]),
    ("add", "ivan ivan@example.com", ["add", "ivan", "ivan@example.com"]), ("add", "ivan ivan@example.com 3", ["add", "ivan", "ivan@example.com", "3"]),
    ("add", "a.b-c_1 a.b+c@x.example.org 30", ["add", "a.b-c_1", "a.b+c@x.example.org", "30"]),
    ("mailtest", "admin@example.com", ["mailtest", "admin@example.com"]), ("alert", "test", ["alert", "test"]),
    ("adopt", "8.8.8.8", ["adopt", "8.8.8.8"]), ("adopt", "8.8.8.8 --no-rescue", ["adopt", "8.8.8.8", "--no-rescue"]),
    ("adopt", "8.8.8.8 --hours 2", ["adopt", "8.8.8.8", "--hours", "2"]),
])
def test_cell_admin_commands_allowed(sub, arg, expected):
    assert build_argv(sub, arg) == expected


@pytest.mark.parametrize("sub,arg", [
    ("users", "2"), ("mirror", "x"), ("sync", "1"), ("snapshot", "x"), ("deploy", "--force"), ("deploy", "x"),
    ("cellswapabort", ""), ("cellswapabort", "0"), ("cellswapabort", "31"), ("cellswapabort", "01"), ("cellswapabort", "2;id"), ("cellswapabort", "२"),
    ("spawnresume", ""), ("spawnresume", "1"), ("spawnresume", "31"), ("spawnresume", "2 3"), ("spawnresume", "$(id)"),
    ("mailkey", ""), ("mailkey", "1"), ("mailkey", "0"), ("mailkey", "31"), ("mailkey", "2;id"),
    ("move", ""), ("move", "ivan"), ("move", "3"), ("move", "ivan 0"), ("move", "ivan 31"), ("move", "ivan 03"), ("move", "ivan x"), ("move", "ivan; id 3"),
    ("move", "ivan ivan 3"), ("move", "-n 3"), ("move", "../x 3"), ("move", "a b $(id) 3"), ("move", "ivan 3 --force"), ("move", "ivan २"),
    ("move", " ".join("u%d" % i for i in range(51)) + " 3"),
    ("rescue", ""), ("rescue", "0"), ("rescue", "31"), ("rescue", "02"), ("rescue", "2 --force"), ("rescue", "2 --hours"), ("rescue", "2 --hours 0"),
    ("rescue", "2 --hours 721"), ("rescue", "2 --hours x"), ("rescue", "2 --dry --hours 3"), ("rescue", "2 --dry --dry"), ("rescue", "2;id"),
    ("add", ""), ("add", "ivan"), ("add", "ivan ivan"), ("add", "ivan ivan@x"), ("add", "-n a@b.ru"), ("add", "ivan a@b.ru 0"), ("add", "ivan a@b.ru 31"),
    ("add", "ivan a@b.ru 03"), ("add", "ivan a@b.ru x"), ("add", "ivan a@b.ru 3 4"), ("add", "iv;an a@b.ru"), ("add", "ivan -a@b.ru"), ("add", "ivan a@b.ru;id"),
    ("add", "ivan a b@c.ru"), ("add", "ivan $(id)@b.ru 2"), ("add", "ivan a@b.ru २"),
    ("mailtest", ""), ("mailtest", "x"), ("mailtest", "a@b"), ("mailtest", "a@b.ru c@d.ru"), ("mailtest", "-a@b.ru"), ("mailtest", "a@b.ru;id"),
    ("alert", ""), ("alert", "x"), ("alert", "test now"), ("alert", "Test"), ("alert", "--help"),
    ("adopt", ""), ("adopt", "x"), ("adopt", "1.2.3"), ("adopt", "1.2.3.4.5"), ("adopt", "256.1.1.1"), ("adopt", "01.2.3.4"), ("adopt", "8.8.8.8 --force"),
    ("adopt", "8.8.8.8 --hours"), ("adopt", "8.8.8.8 --hours 0"), ("adopt", "8.8.8.8 --no-rescue --hours 2"), ("adopt", "8.8.8.8;id"),
    ("adopt", "203.0.113.9"), ("adopt", "10.0.0.5"), ("adopt", "192.168.1.1"), ("adopt", "172.16.0.1"), ("adopt", "127.0.0.1"), ("adopt", "0.0.0.0"), ("adopt", "169.254.1.1"),
    ("adopt", "224.0.0.1"), ("adopt", "::1"), ("adopt", "example.com"), ("adopt", "२.2.2.2"),
])
def test_cell_admin_commands_forbidden(sub, arg):
    with pytest.raises(BadRequest):
        build_argv(sub, arg)


# ---------- запуск для одной ячейки ----------
class _P:
    returncode, stdout, stderr = 0, "ok", ""


def test_runner_sets_vampn_cell_only_when_asked(monkeypatch):
    seen = []
    monkeypatch.setattr("vampn_api.commands.subprocess.run", lambda cmd, **kw: (seen.append((cmd, kw)), _P())[1])
    monkeypatch.delenv("VAMPN_CELL", raising=False)
    r = VampnRunner("/usr/local/sbin/vampn")
    r.run("status")
    r.run("status", cell=3)
    r.run("rotate", "--force", cell=2)
    assert "env" not in seen[0][1]
    assert seen[1][1]["env"]["VAMPN_CELL"] == "3" and seen[1][0] == ["sudo", "-n", "/usr/local/sbin/vampn", "status"]
    assert seen[2][1]["env"]["VAMPN_CELL"] == "2" and seen[2][0][3:] == ["rotate", "--force"]


@pytest.mark.parametrize("sub", ["cells", "list", "spawn", "celldel", "cellswap", "bots", "deploy", "move", "adopt", "rescue", "mailkey", "snapshot", "emergency", "add", "mailtest", "alert"])
def test_runner_refuses_cell_for_other_commands(monkeypatch, sub):
    monkeypatch.setattr("vampn_api.commands.subprocess.run", lambda *a, **k: pytest.fail("команда не должна запускаться"))
    arg = {"celldel": "2", "cellswap": "2", "mailkey": "2", "move": "a 2", "rescue": "2", "adopt": "8.8.8.8", "emergency": "on", "add": "a a@b.ru", "mailtest": "a@b.ru", "alert": "test"}.get(sub, "")
    with pytest.raises(BadRequest):
        VampnRunner("/usr/local/sbin/vampn").run(sub, arg, cell=2)


@pytest.mark.parametrize("cell", [0, 31, -1, 100])
def test_runner_refuses_bad_cell_number(monkeypatch, cell):
    monkeypatch.setattr("vampn_api.commands.subprocess.run", lambda *a, **k: pytest.fail("команда не должна запускаться"))
    with pytest.raises(BadRequest):
        VampnRunner("/usr/local/sbin/vampn").run("status", cell=cell)


def test_cell_subs_are_the_per_cell_commands():
    assert set(CELL_SUBS) == {"status", "rotate", "reboot", "users", "mirror", "sync", "resendall"}


# ---------- sudoers разрешает каждую команду, которую способен выдать API ----------
def _sudoers_patterns():
    text = SUDOERS.read_text(encoding="utf-8")
    pats = []
    for line in text.splitlines():
        if line.lstrip().startswith("#"):
            continue
        line = line.replace("Cmnd_Alias VAMPN_API =", "").strip().rstrip("\\").strip().rstrip(",").strip()
        if line.startswith("/usr/local/sbin/vampn"):
            pats.append(line)
    return pats


EMITTED = [
    ("status", ""), ("rotate", ""), ("rotate", "--force"), ("rotate", "2"), ("rotate", "--force 1"), ("use", "2"), ("reboot", ""), ("reboot", "hard"),
    ("resendall", ""), ("users", ""), ("mirror", ""), ("sync", ""), ("snapshot", ""), ("deploy", ""), ("list", ""), ("cells", ""),
    ("cellswapabort", "1"), ("cellswapabort", "9"), ("cellswapabort", "10"), ("cellswapabort", "30"),
    ("spawnresume", "2"), ("spawnresume", "9"), ("spawnresume", "30"), ("mailkey", "2"), ("mailkey", "17"),
    ("move", "ivan 1"), ("move", "ivan 9"), ("move", "ivan a.b 10"), ("move", "a b c d 30"),
    ("rescue", "1"), ("rescue", "30"), ("rescue", "2 --dry"), ("rescue", "30 --dry"), ("rescue", "2 --hours 1"), ("rescue", "12 --hours 720 --dry"),
    ("adopt", "8.8.8.8"), ("adopt", "93.184.216.34"), ("adopt", "8.8.8.8 --no-rescue"), ("adopt", "8.8.8.8 --hours 24"),
    ("add", "ivan ivan@example.com"), ("add", "ivan ivan@example.com 3"), ("add", "a.b-c_1 a.b+c@x.example.org 30"),
    ("mailtest", "admin@example.com"), ("alert", "test"),
]


@pytest.mark.parametrize("sub,arg", EMITTED)
def test_sudoers_allows_what_the_api_emits(sub, arg):
    line = "/usr/local/sbin/vampn " + " ".join(build_argv(sub, arg))
    pats = _sudoers_patterns()
    assert any(fnmatch.fnmatchcase(line, p) for p in pats), line


def test_sudoers_keeps_the_cell_variable_and_nothing_dangerous():
    text = SUDOERS.read_text(encoding="utf-8")
    assert 'Defaults:vampn env_keep += "VAMPN_CELL"' in text
    pats = _sudoers_patterns()
    for bad in ("/usr/local/sbin/vampn spawnrun main", "/usr/local/sbin/vampn cellswaprun 2 main", "/usr/local/sbin/vampn installscript",
                "/usr/local/sbin/vampn botsprep x", "/usr/local/sbin/vampn rescue 2 --force", "/usr/local/sbin/vampn celldel 2 --force",
                "/usr/local/sbin/vampn cellswap 2 --force", "/usr/local/sbin/vampn init", "/usr/local/sbin/vampn mailkey 100",
                "/usr/local/sbin/vampn use 3", "/usr/local/sbin/vampn move 3", "/usr/local/sbin/vampn adopt", "/usr/local/sbin/vampn alert",
                "/usr/local/sbin/vampn alert что-то", "/usr/local/sbin/vampn mailtest", "/usr/local/sbin/vampn add ivan", "/usr/local/sbin/vampn add ivan x"):
        assert not any(fnmatch.fnmatchcase(bad, p) for p in pats), bad


# ---------- разбор списка пользователей ----------
def test_parse_users_reads_the_cells_column():
    out = ("ИМЯ                  ЯЧЕЙКА  IP              ПОЧТА                          ПОСЛЕДНЕЕ ПОДКЛЮЧЕНИЕ\n"
           "griga                1       10.77.0.2       griga@example.com              2026-12-08 07:20:11\n"
           "mio                  2       -               mio@example.com                ещё не создан на сервере\n"
           "andrey               3       10.77.3.5       andrey@example.com             \n\n"
           "Всего пользователей: 3, ячеек: 3.\nНе ответили (показаны по users.conf): ячейки 3. Подробности: VAMPN_CELL=N vampn list\n")
    rows = cells.parse_users(out)
    assert [r["name"] for r in rows] == ["griga", "mio", "andrey"]
    assert rows[0] == {"name": "griga", "cell": 1, "ip": "10.77.0.2", "email": "griga@example.com", "last": "2026-12-08 07:20:11"}
    assert rows[1]["ip"] is None and rows[1]["last"] == "ещё не создан на сервере" and rows[1]["cell"] == 2
    assert rows[2]["last"] is None and rows[2]["cell"] == 3


# ---------- роли ----------
ADMIN_ONLY = [
    ("get", "/v1/admin/cells/users", None), ("get", "/v1/admin/cells/1/status", None), ("get", "/v1/admin/snapshot", None),
    ("post", "/v1/admin/cells/move", {"names": ["griga"], "cell": 2, "confirm": True}),
    ("post", "/v1/admin/cells/rescue", {"cell": 2}), ("post", "/v1/admin/cells/adopt", {"ip": "8.8.8.8", "confirm": True}),
    ("post", "/v1/admin/cells/2/rotate", {}), ("post", "/v1/admin/cells/2/reboot", {}), ("post", "/v1/admin/cells/2/users", None),
    ("post", "/v1/admin/cells/2/mirror", None), ("post", "/v1/admin/cells/2/sync", None), ("post", "/v1/admin/cells/2/resendall", None),
    ("post", "/v1/admin/cells/2/mailkey", None), ("post", "/v1/admin/cells/2/swap/abort", None), ("post", "/v1/admin/cells/2/resume", None),
    ("post", "/v1/admin/deploy", None),
]


@pytest.mark.parametrize("method,path,body", ADMIN_ONLY)
def test_ordinary_user_and_anonymous_are_refused(env, method, path, body):
    h, _ = env.login("griga@example.com")
    kw = {"json": body} if body is not None else {}
    assert getattr(env.client, method)(path, headers=h, **kw).status_code == 403
    assert getattr(env.client, method)(path, **kw).status_code == 401
    assert env.runner.calls == []


# ---------- перенос ----------
def test_move_needs_confirmation_and_valid_input(env):
    h, _ = env.login("boss@example.com")
    post = lambda body: env.client.post("/v1/admin/cells/move", headers=h, json=body)
    assert post({"names": ["mio"], "cell": 2}).status_code == 400
    assert post({"names": ["mio"], "cell": 2, "confirm": False}).status_code == 400
    for bad in ({"names": [], "cell": 2}, {"names": ["mio"], "cell": 0}, {"names": ["mio"], "cell": 31}, {"cell": 2}, {"names": ["mio"]},
                {"names": "mio", "cell": 2}, {"names": ["x" * 40], "cell": 2}, {"names": ["a b"], "cell": 2}, {"names": ["mio", "mio"], "cell": 2},
                {"names": ["-n"], "cell": 2}, {"names": ["$(id)"], "cell": 2}, {"names": ["u%d" % i for i in range(51)], "cell": 2}):
        assert post(dict(bad, confirm=True)).status_code in (400, 422), bad
    assert env.runner.calls == []
    r = post({"names": ["mio", "andrey"], "cell": 3, "confirm": True})
    assert r.status_code == 200 and r.json()["ok"] is True
    assert env.runner.calls == [("move", "mio andrey 3")] and env.runner.timeouts == [("move", 300)]
    env.runner.fail.add("move")  # например «ячейка 3 не активна»
    assert post({"names": ["mio"], "cell": 3, "confirm": True}).status_code == 502


# ---------- спасение отвалившихся ----------
def test_rescue_is_a_dry_run_unless_told_otherwise(env):
    h, _ = env.login("boss@example.com")
    r = env.client.post("/v1/admin/cells/rescue", headers=h, json={"cell": 2})
    assert r.status_code == 200 and r.json()["dry"] is True
    assert env.runner.calls == [("rescue", "2 --dry")]
    env.client.post("/v1/admin/cells/rescue", headers=h, json={"cell": 2, "hours": 6})
    assert env.runner.calls[-1] == ("rescue", "2 --hours 6 --dry")


def test_real_rescue_needs_confirmation(env):
    h, _ = env.login("boss@example.com")
    assert env.client.post("/v1/admin/cells/rescue", headers=h, json={"cell": 2, "dry": False}).status_code == 400
    assert env.client.post("/v1/admin/cells/rescue", headers=h, json={"cell": 2, "dry": False, "confirm": False}).status_code == 400
    assert env.runner.calls == []
    r = env.client.post("/v1/admin/cells/rescue", headers=h, json={"cell": 2, "hours": 3, "dry": False, "confirm": True})
    assert r.status_code == 200 and r.json()["dry"] is False
    assert env.runner.calls == [("rescue", "2 --hours 3")]


@pytest.mark.parametrize("body", [{"cell": 0}, {"cell": 31}, {"cell": 2, "hours": 0}, {"cell": 2, "hours": 721}, {"cell": 2, "hours": "x"}, {}, {"cell": "2;id"}])
def test_rescue_validates_input(env, body):
    h, _ = env.login("boss@example.com")
    assert env.client.post("/v1/admin/cells/rescue", headers=h, json=body).status_code in (400, 422)
    assert env.runner.calls == []


# ---------- усыновление ----------
def test_adopt_needs_confirmation_and_a_public_ip(env):
    h, _ = env.login("boss@example.com")
    post = lambda body: env.client.post("/v1/admin/cells/adopt", headers=h, json=body)
    assert post({"ip": "8.8.8.8"}).status_code == 400
    for ip in ("", "x", "10.0.0.1", "127.0.0.1", "1.2.3", "8.8.8.8 --force", "8.8.8.8;id", "$(id)", "256.1.1.1", "8.8.8.8/32"):
        assert post({"ip": ip, "confirm": True}).status_code in (400, 422), ip
    assert env.runner.calls == []
    assert post({"ip": "8.8.8.8", "confirm": True}).status_code == 200
    assert post({"ip": " 8.8.4.4 ", "confirm": True, "hours": 5}).status_code == 200
    assert post({"ip": "8.8.8.8", "confirm": True, "rescue": False, "hours": 5}).status_code == 200
    assert env.runner.calls == [("adopt", "8.8.8.8"), ("adopt", "8.8.4.4 --hours 5"), ("adopt", "8.8.8.8 --no-rescue")]
    env.runner.fail.add("adopt")  # например «нет доступа на сервер»
    assert post({"ip": "8.8.8.8", "confirm": True}).status_code == 502


# ---------- одна ячейка ----------
def test_cell_status_rotate_reboot_run_for_that_cell_only(env):
    h, _ = env.login("boss@example.com")
    assert env.client.get("/v1/admin/cells/3/status", headers=h).json()["text"] == "ok status"
    assert env.client.post("/v1/admin/cells/3/rotate", headers=h, json={}).status_code == 200
    assert env.client.post("/v1/admin/cells/3/rotate", headers=h, json={"force": True}).status_code == 200
    assert env.client.post("/v1/admin/cells/1/reboot", headers=h, json={}).status_code == 200
    assert env.client.post("/v1/admin/cells/2/reboot", headers=h, json={"hard": True}).status_code == 200
    assert env.runner.cell_calls == [("status", "", 3), ("rotate", "", 3), ("rotate", "--force", 3), ("reboot", "", 1), ("reboot", "hard", 2)]


@pytest.mark.parametrize("action", ["status", "rotate", "reboot", "users", "mirror", "sync", "resendall", "mailkey", "resume", "swap/abort"])
def test_cell_number_is_checked(env, action):
    h, _ = env.login("boss@example.com")
    for n in ("31", "-1", "100"):
        r = (env.client.get if action == "status" else env.client.post)("/v1/admin/cells/%s/%s" % (n, action), headers=h, **({} if action == "status" else {"json": {}}))
        assert r.status_code == 400, (n, action)
    if action != "status":
        assert env.client.post("/v1/admin/cells/x/%s" % action, headers=h, json={}).status_code == 422
    assert env.runner.calls == []


def test_users_and_mirror_for_one_cell_or_all(env):
    h, _ = env.login("boss@example.com")
    for action in ("users", "mirror"):
        assert env.client.post("/v1/admin/cells/2/%s" % action, headers=h).status_code == 200
        assert env.client.post("/v1/admin/cells/0/%s" % action, headers=h).status_code == 200
    assert env.runner.calls == [("users", ""), ("users", ""), ("mirror", ""), ("mirror", "")]
    assert env.runner.cell_calls == [("users", "", 2), ("mirror", "", 2)]   # у «0» ячейки нет: это все ячейки сразу


def test_sync_and_resendall_for_one_cell(env):
    h, _ = env.login("boss@example.com")
    assert env.client.post("/v1/admin/cells/2/sync", headers=h).status_code == 200
    assert env.client.post("/v1/admin/cells/2/resendall", headers=h).status_code == 200
    assert env.client.post("/v1/admin/cells/0/sync", headers=h).status_code == 400
    assert env.runner.cell_calls == [("sync", "", 2), ("resendall", "", 2)]
    assert ("resendall", 600) in env.runner.timeouts


def test_mailkey_resume_and_abort_numbers(env):
    h, _ = env.login("boss@example.com")
    for action in ("mailkey", "resume"):
        assert env.client.post("/v1/admin/cells/1/%s" % action, headers=h, json={}).status_code == 400   # у ячейки 1 нет ни аренды, ни ключа почты
        assert env.client.post("/v1/admin/cells/2/%s" % action, headers=h, json={}).status_code == 200
    assert env.client.post("/v1/admin/cells/1/swap/abort", headers=h, json={}).status_code == 200      # замену сервера ячейки 1 остановить можно
    assert env.client.post("/v1/admin/cells/0/swap/abort", headers=h, json={}).status_code == 400
    assert env.runner.calls == [("mailkey", "2"), ("spawnresume", "2"), ("cellswapabort", "1")]


def test_cell_command_failure_is_a_gateway_error(env):
    h, _ = env.login("boss@example.com")
    env.runner.fail.update({"spawnresume", "cellswapabort", "mailkey", "deploy"})
    assert env.client.post("/v1/admin/cells/2/resume", headers=h, json={}).status_code == 502
    assert env.client.post("/v1/admin/cells/2/swap/abort", headers=h, json={}).status_code == 502
    assert env.client.post("/v1/admin/cells/2/mailkey", headers=h, json={}).status_code == 502
    assert env.client.post("/v1/admin/deploy", headers=h).status_code == 502


# ---------- общее ----------
def test_users_list_snapshot_and_deploy(env):
    h, _ = env.login("boss@example.com")
    u = env.client.get("/v1/admin/cells/users", headers=h).json()
    assert [(x["name"], x["cell"]) for x in u["users"]] == [("griga", 1), ("mio", 2)] and "Всего" in u["text"]
    assert env.client.get("/v1/admin/snapshot", headers=h).json()["text"] == "ok snapshot"
    assert env.client.post("/v1/admin/deploy", headers=h).json()["ok"] is True
    assert env.runner.calls == [("list", ""), ("snapshot", ""), ("deploy", "")]


def test_users_list_failing_without_rows_is_an_error(env):
    h, _ = env.login("boss@example.com")
    env.runner.codes["list"] = 1
    env.runner.outputs["list"] = "vampn: нет связи"
    assert env.client.get("/v1/admin/cells/users", headers=h).status_code == 502
    env.runner.outputs["list"] = env.runner.outputs.get("list2", "") or "ИМЯ ЯЧЕЙКА IP ПОЧТА ПОСЛЕДНЕЕ\nmio 2 - m@e.ru ещё не создан\n"
    assert env.client.get("/v1/admin/cells/users", headers=h).json()["users"][0]["name"] == "mio"   # часть ячеек не ответила - строки всё равно есть


def test_cell_actions_are_logged_with_the_admin(env, caplog):
    import logging
    h, _ = env.login("boss@example.com")
    with caplog.at_level(logging.INFO):
        env.client.post("/v1/admin/cells/move", headers=h, json={"names": ["mio"], "cell": 2, "confirm": True})
        env.client.post("/v1/admin/cells/adopt", headers=h, json={"ip": "8.8.8.8", "confirm": True})
        env.client.post("/v1/admin/deploy", headers=h)
    assert "MOVE" in caplog.text and "ADOPT" in caplog.text and "DEPLOY" in caplog.text and "boss@example.com" in caplog.text
