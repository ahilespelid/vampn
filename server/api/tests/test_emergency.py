"""Аварийный сервер как необязательное дополнение: подключение по IP и паролю root или ключу ssh, проба, отключение, состояние."""
import base64
import fnmatch
import json
import logging
import pathlib
import shutil
import struct
import subprocess

import pytest

from vampn_api import emergency as em
from vampn_api.commands import build_argv
from vampn_api.errors import BadRequest, CommandFailed

SUDOERS = pathlib.Path(__file__).parent.parent / "deploy" / "vampn-api.sudoers"
PASSWORD = "Pa$$w0rd secret!"

STATUS = {"connected": True, "host": "203.0.113.50", "ssh_port": 2222, "os": "Ubuntu 24.04 LTS", "firewall": "ufw", "added": 1796700000,
          "active": False, "script_current": True,
          "job": {"kind": "add", "state": "ok", "step": None, "message": "аварийный сервер подключён", "updated": 1796700100},
          "last_test": {"ts": 1796700100, "ok": True, "message": "рукопожатие с homeserv есть"}}
NOT_CONNECTED = {"connected": False, "host": None, "ssh_port": None, "os": None, "firewall": None, "added": None, "active": False,
                 "script_current": None, "job": {"kind": None, "state": "idle", "step": None, "message": None, "updated": None}, "last_test": None}


# ---------- команды ----------
@pytest.mark.parametrize("sub,arg,expected", [
    ("emergency-status", "", ["emergency", "status", "--json"]),
    ("emergency-test", "", ["emergency", "test"]),
    ("emergency-del", "", ["emergency", "del"]),
    ("emergency-add", "203.0.113.50", None),     # 203.0.113.0/24 - документационная сеть: в боевой проверке нужен публичный адрес
    ("emergency-add", "8.8.8.8", ["emergency", "add", "8.8.8.8"]),
    ("emergency-add", "8.8.8.8 22", ["emergency", "add", "8.8.8.8", "--port", "22"]),
    ("emergency-add", "93.184.216.34 2222", ["emergency", "add", "93.184.216.34", "--port", "2222"]),
    ("emergency-add", "8.8.8.8 65535", ["emergency", "add", "8.8.8.8", "--port", "65535"]),
])
def test_emergency_commands(sub, arg, expected):
    if expected is None:
        with pytest.raises(BadRequest):
            build_argv(sub, arg)
    else:
        assert build_argv(sub, arg) == expected


@pytest.mark.parametrize("sub,arg", [
    ("emergency-status", "x"), ("emergency-test", "now"), ("emergency-del", "--force"),
    ("emergency-add", ""), ("emergency-add", "x"), ("emergency-add", "example.com"), ("emergency-add", "1.2.3"), ("emergency-add", "256.1.1.1"),
    ("emergency-add", "01.2.3.4"), ("emergency-add", "10.0.0.5"), ("emergency-add", "192.168.1.1"), ("emergency-add", "127.0.0.1"),
    ("emergency-add", "0.0.0.0"), ("emergency-add", "224.0.0.1"), ("emergency-add", "::1"),
    ("emergency-add", "8.8.8.8 0"), ("emergency-add", "8.8.8.8 65536"), ("emergency-add", "8.8.8.8 022"), ("emergency-add", "8.8.8.8 -1"),
    ("emergency-add", "8.8.8.8 x"), ("emergency-add", "8.8.8.8 22 extra"), ("emergency-add", "8.8.8.8;id"), ("emergency-add", "8.8.8.8 $(id)"),
    ("emergency-add", "8.8.8.8 --port 22"), ("emergency-add", "8.8.8.8 ٢٢"),
    ("emergency-addrun", ""), ("emergency-testrun", ""), ("emergency", "add"), ("emergency", "del"), ("emergency", "test"), ("emergency", "status --json"),
])
def test_emergency_commands_forbidden(sub, arg):
    with pytest.raises(BadRequest):
        build_argv(sub, arg)


def _sudoers_patterns():
    pats = []
    for line in SUDOERS.read_text(encoding="utf-8").splitlines():
        if line.lstrip().startswith("#"):
            continue
        line = line.replace("Cmnd_Alias VAMPN_API =", "").strip().rstrip("\\").strip().rstrip(",").strip()
        if line.startswith("/usr/local/sbin/vampn"):
            pats.append(line)
    return pats


@pytest.mark.parametrize("sub,arg", [
    ("emergency", "on"), ("emergency", "off"), ("emergency", "status"), ("emergency-status", ""), ("emergency-test", ""), ("emergency-del", ""),
    ("emergency-add", "8.8.8.8"), ("emergency-add", "8.8.8.8 22"), ("emergency-add", "93.184.216.34 65535"),
])
def test_sudoers_allows_what_the_api_emits(sub, arg):
    line = "/usr/local/sbin/vampn " + " ".join(build_argv(sub, arg))
    assert any(fnmatch.fnmatchcase(line, p) for p in _sudoers_patterns()), line


def test_sudoers_does_not_open_internal_emergency_commands():
    pats = _sudoers_patterns()
    for bad in ("/usr/local/sbin/vampn emergency addrun", "/usr/local/sbin/vampn emergency testrun", "/usr/local/sbin/vampn emergency add",
                "/usr/local/sbin/vampn emergency add example.com", "/usr/local/sbin/vampn emergency add x", "/usr/local/sbin/vampn emergency delete",
                "/usr/local/sbin/vampn emergency status --force", "/usr/local/sbin/vampn emergency"):
        assert not any(fnmatch.fnmatchcase(bad, p) for p in pats), bad


def test_sudoers_has_no_secret_in_any_emergency_line():
    for p in _sudoers_patterns():
        if "emergency" in p:
            assert "pass" not in p.lower() and "key" not in p.lower()


# ---------- разбор состояния ----------
def test_parse_status_connected_keeps_known_fields():
    assert em.parse_status(json.dumps(STATUS)) == STATUS


def test_parse_status_not_connected():
    assert em.parse_status(json.dumps(NOT_CONNECTED)) == NOT_CONNECTED


def test_parse_status_takes_the_json_line_and_drops_unknown_fields():
    raw = dict(STATUS, secret="x", job=dict(STATUS["job"], extra="y"))
    out = "предупреждение vampn\n" + json.dumps(raw) + "\n"
    got = em.parse_status(out)
    assert "secret" not in got and "extra" not in got["job"] and got["host"] == "203.0.113.50"


def test_parse_status_not_connected_hides_host():
    got = em.parse_status(json.dumps(dict(STATUS, connected=False)))
    assert got["connected"] is False and got["host"] is None and got["ssh_port"] is None


def test_parse_status_coerces_bad_types_and_unknown_job_state():
    got = em.parse_status(json.dumps({"connected": "yes", "host": 5, "job": {"state": "zzz", "updated": "5"}, "last_test": {"ok": 1}, "added": True}))
    assert got["connected"] is False and got["job"]["state"] == "idle" and got["job"]["updated"] is None
    assert got["added"] is None and got["last_test"] == {"ts": None, "ok": False, "message": None}


@pytest.mark.parametrize("out", ["", "аварийный режим: выключен\n--- сервер:", "[1]", "{не json", "ok emergency-status"])
def test_parse_status_old_vampn_is_a_clear_error(out):
    with pytest.raises(CommandFailed) as e:
        em.parse_status(out)
    assert "vampn deploy" in e.value.message


def test_parse_status_limits_long_text():
    got = em.parse_status(json.dumps(dict(STATUS, os="x" * 5000)))
    assert len(got["os"]) == 500


# ---------- секрет ----------
def test_password_goes_as_one_line():
    assert em.prepare_secret("pass word") == ("pass word\n", "password")
    assert em.prepare_secret("pass word\n\n") == ("pass word\n", "password")
    assert em.prepare_secret("pa\r\nss"[:2] + "ss\r\n") == ("pass\n", "password")
    assert em.prepare_secret("  с пробелами  ") == ("  с пробелами  \n", "password")


@pytest.mark.parametrize("secret", ["", "   ", "\n\n", "a\nb", "x" * 1025])
def test_password_bad(secret):
    with pytest.raises(BadRequest):
        em.prepare_secret(secret)


def _keygen(tmp_path, *args):
    if not shutil.which("ssh-keygen"):
        pytest.skip("нет ssh-keygen")
    path = tmp_path / "k"
    subprocess.run(["ssh-keygen", "-q", "-f", str(path), "-C", "", *args], check=True, capture_output=True)
    return path.read_text()


KEY_KINDS = [("ed25519", []), ("rsa", ["-m", "PEM"]), ("rsa", ["-m", "PKCS8"])]   # новый формат OpenSSH, классический PEM, PKCS8


@pytest.mark.parametrize("typ,extra", KEY_KINDS)
def test_key_without_passphrase_accepted(tmp_path, typ, extra):
    text = _keygen(tmp_path, "-t", typ, "-b", "2048", "-N", "", *extra)
    stdin, kind = em.prepare_secret(text)
    assert kind == "key" and stdin.startswith("-----BEGIN ") and stdin.endswith("\n") and "\r" not in stdin
    assert em.prepare_secret(text.replace("\n", "\r\n"))[1] == "key"


@pytest.mark.parametrize("typ,extra", KEY_KINDS)
def test_key_with_passphrase_refused(tmp_path, typ, extra):
    text = _keygen(tmp_path, "-t", typ, "-b", "2048", "-N", "frase", *extra)
    with pytest.raises(BadRequest) as e:
        em.prepare_secret(text)
    assert "парольной фразой" in e.value.message


def _openssh_stub(cipher: bytes) -> str:
    """Заголовок нового формата OpenSSH с нужным шифром и пустым содержимым: проверка парольной фразы смотрит только на него (настоящих ключей в репозитории нет)."""
    def s(b):
        return struct.pack(">I", len(b)) + b
    raw = b"openssh-key-v1\x00" + s(cipher) + s(b"none" if cipher == b"none" else b"bcrypt") + s(b"") + struct.pack(">I", 1) + s(b"pub") + s(b"x" * 64)
    b64 = base64.b64encode(raw).decode()
    return "-----BEGIN OPENSSH PRIVATE KEY-----\n" + "\n".join(b64[i:i + 70] for i in range(0, len(b64), 70)) + "\n-----END OPENSSH PRIVATE KEY-----\n"


def test_openssh_header_without_ssh_keygen():
    assert em.prepare_secret(_openssh_stub(b"none"))[1] == "key"
    for cipher in (b"aes256-ctr", b"aes256-gcm@openssh.com", b"chacha20-poly1305@openssh.com"):
        with pytest.raises(BadRequest):
            em.prepare_secret(_openssh_stub(cipher))


def test_pem_with_proc_type_encrypted_refused():
    text = "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF\n\nAAAA\n-----END RSA PRIVATE KEY-----\n"
    with pytest.raises(BadRequest):
        em.prepare_secret(text)
    assert em.prepare_secret("-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----\n")[1] == "key"


def test_key_garbage_refused():
    for bad in ("-----BEGIN OPENSSH PRIVATE KEY-----\nabc", "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----",
                "текст -----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----", "-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----"):
        with pytest.raises(BadRequest):
            em.prepare_secret(bad)
    with pytest.raises(BadRequest):
        em.prepare_secret("-----BEGIN PRIVATE KEY-----\n" + "A" * 20000 + "\n-----END PRIVATE KEY-----")


def test_encrypted_pkcs8_refused():
    with pytest.raises(BadRequest):
        em.prepare_secret("-----BEGIN ENCRYPTED PRIVATE KEY-----\nMIIFH\n-----END ENCRYPTED PRIVATE KEY-----")


def test_error_text_never_contains_the_secret():
    with pytest.raises(BadRequest) as e:
        em.prepare_secret("a\nсекретный пароль")
    assert "секретный" not in e.value.message


# ---------- эндпоинты ----------
def _admin(env):
    return env.login("boss@example.com")[0]


def _add(env, h, **kw):
    body = {"host": "8.8.8.8", "port": 22, "secret": PASSWORD}
    body.update(kw)
    return env.client.post("/v1/admin/emergency", headers=h, json=body)


def test_all_emergency_admin_endpoints_need_admin(env):
    h, _ = env.login("griga@example.com")
    for method, path in (("get", "/v1/admin/emergency"), ("post", "/v1/admin/emergency"), ("delete", "/v1/admin/emergency"), ("post", "/v1/admin/emergency/test")):
        kw = {"json": {"host": "8.8.8.8", "secret": "x"}} if method == "post" and path.endswith("emergency") else {}
        assert env.client.request(method.upper(), path, headers=h, **kw).status_code == 403, (method, path)
        assert env.client.request(method.upper(), path, **kw).status_code == 401, (method, path)
    assert env.runner.calls == []


def test_status_returns_parsed_state(env):
    env.runner.outputs["emergency-status"] = json.dumps(STATUS)
    r = env.client.get("/v1/admin/emergency", headers=_admin(env))
    assert r.status_code == 200 and r.json() == STATUS
    assert env.runner.calls == [("emergency-status", "")]


def test_status_of_old_vampn_is_a_gateway_error_with_hint(env):
    r = env.client.get("/v1/admin/emergency", headers=_admin(env))
    assert r.status_code == 502 and "vampn deploy" in r.json()["message"]


def test_add_passes_secret_only_through_stdin(env):
    r = _add(env, _admin(env), port=2222)
    assert r.status_code == 200 and r.json()["ok"] is True
    assert env.runner.calls == [("emergency-add", "8.8.8.8 2222")]
    assert env.runner.stdins == [("emergency-add", PASSWORD + "\n")]
    assert env.runner.timeouts == [("emergency-add", 60)]
    assert PASSWORD not in json.dumps(env.runner.calls) and PASSWORD not in r.text


def test_add_default_port_is_22(env):
    env.client.post("/v1/admin/emergency", headers=_admin(env), json={"host": "8.8.8.8", "secret": "p"})
    assert env.runner.calls == [("emergency-add", "8.8.8.8 22")]


def test_add_with_key(env, tmp_path):
    key = _keygen(tmp_path, "-t", "ed25519", "-N", "")
    r = _add(env, _admin(env), secret=key)
    assert r.status_code == 200
    assert env.runner.stdins[0][0] == "emergency-add" and env.runner.stdins[0][1].startswith("-----BEGIN OPENSSH PRIVATE KEY-----")
    assert env.runner.stdins[0][1].endswith("-----END OPENSSH PRIVATE KEY-----\n") and key.strip() in env.runner.stdins[0][1]


def test_add_secret_never_reaches_the_log(env, caplog):
    caplog.set_level(logging.DEBUG)
    _add(env, _admin(env))
    assert "Pa$$w0rd" not in caplog.text and PASSWORD not in caplog.text
    assert "EMERGENCY ADD host=8.8.8.8 port=22 auth=password by boss@example.com" in caplog.text


@pytest.mark.parametrize("kw", [{"host": "10.0.0.5"}, {"host": "example.com"}, {"host": "127.0.0.1"}, {"host": "8.8.8.8;id"}, {"host": ""},
                                {"port": 0}, {"port": 65536}, {"secret": ""}, {"secret": "a\nb"}, {"secret": "-----BEGIN OPENSSH PRIVATE KEY-----\nabc"}])
def test_add_rejects_bad_input_without_running_vampn(env, kw):
    r = _add(env, _admin(env), **kw)
    assert r.status_code in (400, 422), r.text
    assert env.runner.calls == []


def test_add_validation_errors_do_not_echo_the_secret(env):
    r = _add(env, _admin(env), host="10.0.0.5", secret=PASSWORD)
    assert PASSWORD not in r.text
    r = _add(env, _admin(env), secret="a\n" + PASSWORD)
    assert PASSWORD not in r.text


def test_add_failure_is_reported_and_secret_not_echoed(env):
    env.runner.fail.add("emergency-add")
    r = _add(env, _admin(env))
    assert r.status_code == 502 and PASSWORD not in r.text


def test_add_is_rate_limited_and_recovers(env):
    h = _admin(env)
    for _ in range(5):
        assert _add(env, h).status_code == 200
    r = _add(env, h)
    assert r.status_code == 429 and int(r.headers["Retry-After"]) > 0 and len(env.runner.calls) == 5
    env.clock.advance(minutes=11)
    assert _add(env, h).status_code == 200 and len(env.runner.calls) == 6


def test_rejected_attempts_do_not_burn_the_limit(env):
    h = _admin(env)
    for _ in range(10):
        assert _add(env, h, host="10.0.0.5").status_code == 400
    assert _add(env, h).status_code == 200


def test_test_and_delete(env):
    h = _admin(env)
    assert env.client.post("/v1/admin/emergency/test", headers=h).status_code == 200
    assert env.client.delete("/v1/admin/emergency", headers=h).status_code == 200
    assert env.runner.calls == [("emergency-test", ""), ("emergency-del", "")]
    env.runner.fail.add("emergency-del")
    assert env.client.delete("/v1/admin/emergency", headers=h).status_code == 502


def test_on_off_stay_on_the_control_endpoint_for_admin_only(env):
    h, _ = env.login("griga@example.com")
    assert env.client.post("/v1/control/emergency", headers=h, json={"mode": "on"}).status_code == 403
    assert env.client.post("/v1/control/emergency", headers=h, json={"mode": "off"}).status_code == 403
    hb = _admin(env)
    assert env.client.post("/v1/control/emergency", headers=hb, json={"mode": "off"}).status_code == 200


def test_ordinary_user_status_is_only_the_first_line(env):
    env.runner.outputs["emergency"] = ("аварийный режим: выключен\nаварийный сервер: 203.0.113.50 (ssh-порт 2222), Ubuntu 24.04 LTS, файрвол: ufw\n"
                                       "--- сервер:\n  режим: выключен\n")
    h, _ = env.login("griga@example.com")
    t = env.client.post("/v1/control/emergency", headers=h, json={"mode": "status"}).json()["text"]
    assert t == "аварийный режим: выключен\n" and "203.0.113.50" not in t
    ta = env.client.post("/v1/control/emergency", headers=_admin(env), json={"mode": "status"}).json()["text"]
    assert "203.0.113.50" in ta and "ssh-порт 2222" in ta
