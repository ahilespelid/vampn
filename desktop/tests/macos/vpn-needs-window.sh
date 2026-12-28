#!/bin/bash
# VPN не живёт без открытой программы: на установленном пакете, с настоящим ядром и туннелем. Только на тестовой macOS.
set -euo pipefail
exec python3 - <<'PY'
import json, socket, subprocess, sys, threading, time

SOCK = '/var/run/vampn.sock'
CONFIG = {
    'log': {'level': 'warn'},
    'dns': {'servers': [{'type': 'udp', 'tag': 'net', 'server': '1.1.1.1'}]},
    'inbounds': [{'type': 'tun', 'tag': 'tun-in', 'address': ['172.19.0.1/30'], 'auto_route': True, 'stack': 'gvisor'}],
    'outbounds': [{'type': 'direct', 'tag': 'direct'}],
    'route': {'auto_detect_interface': True, 'default_domain_resolver': 'net',
              'rules': [{'action': 'sniff'}, {'protocol': 'dns', 'action': 'hijack-dns'}]},
}

def open_(message):
    s = socket.socket(socket.AF_UNIX)
    s.settimeout(60)
    s.connect(SOCK)
    s.sendall((json.dumps(message) + '\n').encode())
    return s

def answer(s):
    data = b''
    while b'\n' not in data:
        part = s.recv(65536)
        if not part:
            break
        data += part
    return json.loads(data)

def ask(message):
    with open_(message) as s:
        return answer(s)

def attend(fresh=True):
    s = open_({'op': 'attend', 'fresh': fresh})
    assert answer(s)['ok']
    return s

def out(*cmd):
    return subprocess.run(cmd, capture_output=True, text=True).stdout

def core():
    return out('pgrep', '-x', 'amnezia-box').split()

def dns():
    names = [n for n in out('networksetup', '-listallnetworkservices').splitlines()[1:] if not n.startswith('*')]
    return {n: out('networksetup', '-getdnsservers', n).strip() for n in names}

def state():
    return ask({'op': 'status'})['status']['state']

def start():
    reply = ask({'op': 'start', 'config': CONFIG, 'groups': []})
    assert reply['ok'], reply

def wait_off(what, limit=20):
    began = time.time()
    while time.time() - began < limit:
        try:
            if state() == 'stopped' and not core() and dns() == before:
                code = subprocess.run(['curl', '-sS', '-m', '15', '-o', '/dev/null', 'https://www.apple.com']).returncode
                assert code == 0, f'{what}: VPN выключен, а интернета нет ({code})'
                print(f'{what}: VPN выключен за {time.time() - began:.1f} с, DNS и интернет на месте', flush=True)
                return
        except (OSError, ValueError):
            pass  # служба перезапускается
        time.sleep(0.3)
    log = out('sudo', '-n', 'tail', '-40', '/Library/Application Support/vampn/core.log')
    sys.exit(f'{what}: VPN остался без программы: ядро {core()}, DNS {dns()}, было {before}\n{log}')

before = dns()
assert state() == 'stopped' and not core()

window = attend()
start()
assert state() == 'running' and core()
assert '1.1.1.1' in dns().values(), dns()
window.close()
wait_off('программу закрыли')

for pause in (0.05, 0.3, 1.0):
    window = attend()
    pending = open_({'op': 'start', 'config': CONFIG, 'groups': []})
    time.sleep(pause)
    window.close()
    time.sleep(3)
    wait_off(f'программу закрыли через {pause} с после включения')
    pending.close()

window = attend()
start()
subprocess.run(['sudo', '-n', 'pkill', '-9', '-f', 'vampn --service'], check=True)
time.sleep(2)
window.close()
wait_off('служба упала', 40)

window = attend()
start()
window.close()
window = attend(fresh=False)
time.sleep(8)
assert state() == 'running', 'связь оборвалась на миг, а VPN выключился'
window.close()
wait_off('программу закрыли после обрыва связи')
PY
