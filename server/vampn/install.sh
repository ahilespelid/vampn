#!/bin/bash
# install.sh - разворачивает VPN-сервер vampn на ЧИСТОМ Debian 12/13 или Ubuntu 22.04+ (root) за несколько минут.
# Его запускает `vampn spawn` на homeserv (после аренды сервера в Timeweb); вручную тоже можно (vampn init).
# Что ставит: AmneziaWG (модуль DKMS из PPA Amnezia + утилиты из исходников, версия закреплена), nftables, sysctl, sshd только по ключам,
# скрипт vampn + таймер самопроверки, ключи и параметры маскировки САМОГО сервера (у каждой ячейки свои), ключи homeserv с ограничениями.
# Идемпотентен: повторный запуск ничего не ломает, существующие ключи и конфиги сервера не перезаписываются.
#
#   install.sh --net 10.77.4 --payload DIR --key-root 'ssh-ed25519 ...' --key-users '...' --key-mirror '...'
#              [--public-ip IP] [--span 4] [--limit 1000] [--port N] [--home-public-ip IP] [--admin-key '...']... [--no-game] [--name vampn_2]
#              [--standalone]                    сервер без homeserv (так работает `vampn init`): ключи homeserv не нужны, ssh открыт всем (по ключам, если они есть)
#              [--packages-only]                 только поставить пакеты, модуль AmneziaWG и утилиты awg (так работает `vampn init`)
#              [--render-only --root DIR]        только записать файлы в DIR (для проверки), ничего не ставить и не запускать
#              [--emergency --em-key 'ssh-ed25519 ...']   аварийный сервер (его ставит `vampn emergency add`): своих ключей и файрвола не создаёт,
#                                                настройки [Interface] основного сервера берёт из payload/awg0.iface, ключ homeserv работает только на `vampn remote`
#   В DIR (--payload): vampn (скрипт), amnezia.gpg (ключ PPA), secrets.env (почта через homeserv: MAIL_METHOD=relay ...), необязательно.
# В конце печатает строки "VAMPN_*=..." (порт, публичный ключ сервера, ключ для почты) - их читает spawn.
set -euo pipefail

TOOLS_TAG=v3.1.20260812 TOOLS_COMMIT=ee0f0a9aa34ff0a0da4b3433b9512781cfe02843   # amnezia-vpn/amneziawg-tools, как на рабочих серверах
NET="" SPAN=4 LIMIT=1000 PORT="" PUBLIC_IP="" HOME_PUB_IP="" PAYLOAD="" NAME="" GAME=1 RENDER_ONLY=0 ROOT="" PACKAGES_ONLY=0 STANDALONE=0 EMERGENCY=0 EM_KEY="" EM_FW=""
OS_ID="" OS_VER="" OS_CODENAME="" OS_PRETTY="" WAN_IF=${WAN_IF:-}
KEY_ROOT="" KEY_USERS="" KEY_MIRROR="" ADMIN_KEYS=()
say() { echo "[install] $*" >&2; }
die() { echo "install.sh: $*" >&2; exit 1; }

while (( $# )); do
  case $1 in
    --net) NET=$2; shift 2 ;;            --span) SPAN=$2; shift 2 ;;      --limit) LIMIT=$2; shift 2 ;;
    --port) PORT=$2; shift 2 ;;          --payload) PAYLOAD=$2; shift 2 ;; --name) NAME=$2; shift 2 ;;
    --home-public-ip) HOME_PUB_IP=$2; shift 2 ;;  --public-ip) PUBLIC_IP=$2; shift 2 ;;
    --key-root) KEY_ROOT=$2; shift 2 ;;  --key-users) KEY_USERS=$2; shift 2 ;; --key-mirror) KEY_MIRROR=$2; shift 2 ;;
    --admin-key) ADMIN_KEYS+=("$2"); shift 2 ;;
    --no-game) GAME=0; shift ;;
    --packages-only) PACKAGES_ONLY=1; shift ;;
    --standalone) STANDALONE=1; GAME=0; shift ;;
    --emergency) EMERGENCY=1; GAME=0; shift ;;  --em-key) EM_KEY=$2; shift 2 ;;
    --render-only) RENDER_ONLY=1; shift ;; --root) ROOT=${2%/}; shift 2 ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) die "неизвестный параметр $1" ;;
  esac
done

# ---------- проверка входных данных ----------
okkey() { [[ $1 =~ ^ssh-(ed25519|rsa)\ [A-Za-z0-9+/=]+(\ [^\"\']*)?$ ]]; }
if (( PACKAGES_ONLY )); then [[ $EUID == 0 ]] || die "нужен root"; ROOT=""
elif (( EMERGENCY )); then
  okkey "$EM_KEY" || die "--em-key: открытый ключ ssh homeserv (ssh-ed25519 ...)"
  [[ -n $PAYLOAD && -f $PAYLOAD/vampn && -s $PAYLOAD/awg0.iface ]] || die "--payload DIR: нужны скрипт vampn и awg0.iface (настройки [Interface] основного сервера)"
  { grep -q '^\[Interface\]' "$PAYLOAD/awg0.iface" && grep -q '^PrivateKey *=' "$PAYLOAD/awg0.iface" && grep -q '^ListenPort *=' "$PAYLOAD/awg0.iface" \
      && grep -q '^Address *=' "$PAYLOAD/awg0.iface"; } || die "awg0.iface не похож на настройки сервера AmneziaWG (нужны [Interface], PrivateKey, ListenPort, Address)"
  ! grep -q '^\[Peer\]' "$PAYLOAD/awg0.iface" || die "в awg0.iface не должно быть пиров"
  if (( ! RENDER_ONLY )); then [[ $EUID == 0 ]] || die "нужен root"; ROOT=""; else [[ -n $ROOT ]] || die "--render-only требует --root DIR"; fi
  D=$ROOT/etc/amnezia/amneziawg V=$ROOT/root/vampn
else
[[ $NET =~ ^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$ ]] || die "--net: три октета, например 10.77.4"
[[ $SPAN =~ ^[1-4]$ ]] || die "--span: от 1 до 4 подряд идущих /24"
[[ $LIMIT =~ ^[0-9]+$ ]] || die "--limit: число"
[[ -z $PORT || $PORT =~ ^[0-9]{4,5}$ ]] || die "--port: число"
[[ -z $PUBLIC_IP || $PUBLIC_IP =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || die "--public-ip: адрес IPv4"
[[ -z $HOME_PUB_IP || $HOME_PUB_IP =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || die "--home-public-ip: адрес IPv4"
okkey() { [[ $1 =~ ^ssh-(ed25519|rsa)\ [A-Za-z0-9+/=]+(\ [^\"\']*)?$ ]]; }
for k in "$KEY_ROOT" "$KEY_USERS" "$KEY_MIRROR" "${ADMIN_KEYS[@]}"; do [[ -z $k ]] || okkey "$k" || die "не похоже на открытый ключ ssh: ${k:0:30}"; done
(( STANDALONE )) || [[ -n $KEY_ROOT && -n $KEY_USERS && -n $KEY_MIRROR ]] || die "нужны --key-root, --key-users и --key-mirror (открытые ключи homeserv)"
[[ -n $PAYLOAD && -f $PAYLOAD/vampn ]] || die "--payload DIR: в каталоге должен лежать скрипт vampn"
if (( ! RENDER_ONLY )); then [[ $EUID == 0 ]] || die "нужен root"; ROOT=""; else [[ -n $ROOT ]] || die "--render-only требует --root DIR"; fi

HOME_TIP=$NET.3 SRV_TIP=$NET.1
case $SPAN in 1) CIDR=24 ;; 2) CIDR=23 ;; *) CIDR=22; SPAN=4 ;; esac   # три /24 подряд в одну маску не уложить - берём /22 (третий октет сети кратен числу /24)
(( ${NET##*.} % SPAN == 0 )) || die "--net: третий октет ${NET##*.} не кратен $SPAN (сеть /$CIDR должна начинаться на границе)"
D=$ROOT/etc/amnezia/amneziawg V=$ROOT/root/vampn
fi

# ---------- система и сеть сервера ----------
os_check() { # Debian 12 и новее, Ubuntu 22.04 и новее; на другой системе ничего не ставим
  local rel=${OS_RELEASE_FILE:-/etc/os-release}
  [[ -r $rel ]] || die "нет /etc/os-release: не могу определить систему сервера"
  eval "$(. "$rel"; printf 'OS_ID=%q OS_VER=%q OS_CODENAME=%q OS_PRETTY=%q' "${ID:-}" "${VERSION_ID:-}" "${VERSION_CODENAME:-}" "${PRETTY_NAME:-${ID:-?}}")"
  case $OS_ID in
    debian) [[ ${OS_VER%%.*} =~ ^[0-9]+$ ]] && (( ${OS_VER%%.*} >= 12 )) || die "поддерживаются Debian 12 и новее и Ubuntu 22.04 и новее (здесь: $OS_PRETTY)" ;;
    ubuntu) [[ $(printf '%s\n' 22.04 "$OS_VER" | sort -V | head -1) == 22.04 ]] || die "поддерживаются Debian 12 и новее и Ubuntu 22.04 и новее (здесь: $OS_PRETTY)" ;;
    *) die "поддерживаются Debian 12 и новее и Ubuntu 22.04 и новее (здесь: $OS_PRETTY)" ;;
  esac
}

detect_wan() { # внешний интерфейс - тот, через который идёт маршрут по умолчанию (у Debian на облаке eth0, у Ubuntu бывает ens3, enp1s0 и др.)
  [[ -n $WAN_IF ]] || WAN_IF=$(ip -4 route show default 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit }}')
  [[ $WAN_IF =~ ^[a-zA-Z0-9_.:-]{1,15}$ ]] || WAN_IF=eth0
}

fw_guard() { # ufw или firewalld включены: наш /etc/nftables.conf сбросил бы их правила и мог закрыть ssh
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q '^Status: active'; then
    die "на сервере включён ufw, а vampn ставит свой файрвол (nftables): выполните ufw disable и запустите установку снова"
  fi
  if systemctl is-active --quiet firewalld 2>/dev/null; then
    die "на сервере работает firewalld, а vampn ставит свой файрвол (nftables): systemctl disable --now firewalld и запустите установку снова"
  fi
}

em_fw_detect() { # аварийный сервер: как открывать порт VPN. nftset - в таблице inet filter уже есть набор em_ports (так настроен прежний аварийный
  # сервер), ufw - включён ufw, none - файрвола нет. Любой другой файрвол с запретом по умолчанию: отказ, чужие правила не трогаем.
  if command -v nft >/dev/null 2>&1 && nft list set inet filter em_ports >/dev/null 2>&1; then EM_FW=nftset; return 0; fi
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q '^Status: active'; then EM_FW=ufw; return 0; fi
  if systemctl is-active --quiet firewalld 2>/dev/null; then
    die "на сервере работает firewalld: порт VPN автоматически не открыть. Отключите его или откройте UDP-порт вручную и подключите другой сервер"
  fi
  if { command -v nft >/dev/null 2>&1 && nft list ruleset 2>/dev/null | grep -Eq 'hook input .*policy drop'; } \
     || { command -v iptables >/dev/null 2>&1 && iptables -S INPUT 2>/dev/null | grep -q '^-P INPUT DROP'; }; then
    die "на сервере уже есть файрвол с запретом по умолчанию (nftables или iptables): создайте в таблице inet filter набор em_ports (type inet_service) и правило 'udp dport @em_ports accept' и повторите"
  fi
  EM_FW=none
}

# ---------- что записать: функции без побочных эффектов, кроме файлов ----------
rnd() { shuf -i "$1-$2" -n 1; }

gen_params() {  # параметры маскировки AmneziaWG 2.0 (как setup_awg.sh на основном сервере); ключи сервера - только если конфига ещё нет
  [[ -n $PORT ]] || PORT=$(rnd 30000 60999)
  JC=$(rnd 4 8); JMIN=$(rnd 40 80); JMAX=$(rnd 600 1000)
  while :; do S1=$(rnd 15 150); S2=$(rnd 15 150); (( S1 + 56 != S2 )) && break; done
  S3=$(rnd 15 64); S4=$(rnd 4 24)
  local b; b=$(rnd 100000000 400000000)
  H1="$b-$((b + 50000000))"; H2="$((b + 60000000))-$((b + 110000000))"; H3="$((b + 120000000))-$((b + 170000000))"; H4="$((b + 180000000))-$((b + 230000000))"
  I1="<b 0xc30000000108><r 8><b 0x0000449e><r 1150>"   # имитация QUIC v1 Initial
}

write_awg() {
  install -d -m 700 "$D" "$V" "$V/clients"
  [[ -n $PUBLIC_IP ]] && ! [[ -f $V/endpoint ]] && echo "$PUBLIC_IP" > "$V/endpoint"
  if [[ -f $D/awg0.conf ]]; then say "awg0.conf уже есть - ключи и параметры сервера не трогаю"; return 0; fi
  [[ -f $V/endpoint ]] || { PUBLIC_IP=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p'); [[ -n $PUBLIC_IP ]] && echo "$PUBLIC_IP" > "$V/endpoint"; }
  gen_params
  local sk pk; sk=$(awg genkey); pk=$(echo "$sk" | awg pubkey)
  ( umask 077
    cat > "$D/awg0.conf" <<EOF
[Interface]
Address = $SRV_TIP/$CIDR
ListenPort = $PORT
PrivateKey = $sk
Jc = $JC
Jmin = $JMIN
Jmax = $JMAX
S1 = $S1
S2 = $S2
S3 = $S3
S4 = $S4
H1 = $H1
H2 = $H2
H3 = $H3
H4 = $H4
EOF
    cat > "$V/server.env" <<EOF
SERVER_PUBKEY=$pk
PORT=$PORT
JC=$JC
JMIN=$JMIN
JMAX=$JMAX
S1=$S1
S2=$S2
S3=$S3
S4=$S4
H1=$H1
H2=$H2
H3=$H3
H4=$H4
I1='$I1'
MTU=$((1420 - S4 - 20))
SUBNET=$NET
SUBNET_SPAN=$SPAN
SUBNET_CIDR=$CIDR
CLIENT_LIMIT=$LIMIT
EOF
  )
}

write_sysctl() {
  install -d "$ROOT/etc/sysctl.d"
  cat > "$ROOT/etc/sysctl.d/90-vampn.conf" <<'EOF'
net.ipv4.ip_forward = 1
net.ipv4.icmp_echo_ignore_all = 1
net.ipv6.icmp.echo_ignore_all = 1
net.ipv4.tcp_syncookies = 1
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
net.mptcp.enabled = 0
EOF
}

write_nft() {
  detect_wan
  local port; port=$(awk -F' *= *' '/^ListenPort/{print $2; exit}' "$D/awg0.conf")
  local ssh_pub="" game_fwd="" game_nat="" ssh_in="iifname \$VPN ip saddr $HOME_TIP tcp dport 22 accept"
  (( ! STANDALONE )) || ssh_in="iifname \$WAN tcp dport 22 accept"
  [[ -z $HOME_PUB_IP ]] || ssh_pub="        # homeserv по публичному адресу (если туннель лёг): только ssh и только с него
        ip saddr $HOME_PUB_IP tcp dport 22 accept"
  if (( GAME )); then
    game_fwd="        # Minecraft и голосовой чат на homeserv ($HOME_TIP) - только для клиентов VPN
        iifname \$VPN oifname \$VPN ip daddr $HOME_TIP tcp dport 25565 accept
        iifname \$VPN oifname \$VPN ip daddr $HOME_TIP udp dport 24454 accept"
    game_nat="        ip saddr $NET.0/$CIDR ip daddr $HOME_TIP tcp dport 25565 oifname \$VPN masquerade
        ip saddr $NET.0/$CIDR ip daddr $HOME_TIP udp dport 24454 oifname \$VPN masquerade"
  fi
  install -d "$ROOT/etc"
  cat > "$ROOT/etc/nftables.conf" <<EOF
#!/usr/sbin/nft -f
# vampn firewall (install.sh): наружу открыт порт AmneziaWG; ssh - из туннеля с адреса homeserv (в режиме standalone - отовсюду).
flush ruleset

define WAN = "$WAN_IF"
define VPN = "awg0"
define AWG_PORT = $port

table inet filter {
    chain input {
        type filter hook input priority 0; policy drop;
        iif lo accept
        ct state invalid drop
        ct state established,related accept
        meta l4proto ipv6-icmp icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert, nd-router-advert, packet-too-big } accept
        iifname \$WAN udp dport \$AWG_PORT accept
        $ssh_in
${ssh_pub}
    }

    chain forward {
        type filter hook forward priority 0; policy drop;
        tcp flags syn tcp option maxseg size set rt mtu
        ct state invalid drop
        ct state established,related accept
        iifname \$VPN oifname \$WAN accept
${game_fwd}
    }

    chain output {
        type filter hook output priority 0; policy accept;
    }
}

table ip nat {
    chain postrouting {
        type nat hook postrouting priority 100;
        ip saddr $NET.0/$CIDR oifname \$WAN masquerade
${game_nat}
    }
}
EOF
  chmod 755 "$ROOT/etc/nftables.conf"
}

write_ssh() {
  install -d -m 700 "$ROOT/root/.ssh"; install -d "$ROOT/etc/ssh/sshd_config.d"
  local ak=$ROOT/root/.ssh/authorized_keys
  if (( STANDALONE )); then
    # без homeserv: вход по паролю отключаем только если у root уже есть ключ, иначе хозяин останется за дверью
    if grep -E '^(ssh-|ecdsa-|sk-)' "$ak" 2>/dev/null | grep -qvE ' homeserv$'; then
      printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' > "$ROOT/etc/ssh/sshd_config.d/00-vampn.conf"
    else
      say "ВНИМАНИЕ: у root нет ssh-ключа - вход по паролю оставлен. Добавьте ключ в /root/.ssh/authorized_keys, тогда пароль можно отключить"
    fi
    return 0
  fi
  cat > "$ROOT/etc/ssh/sshd_config.d/00-vampn.conf" <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
EOF
  local tmp k; tmp=$(mktemp)
  [[ -f $ak ]] && grep -vE ' (homeserv|homeserv-mirror|homeserv-users|vampn-admin)$' "$ak" > "$tmp" || true
  for k in "${ADMIN_KEYS[@]}"; do echo "$k"; done | awk 'NF' | sed -E 's/^(ssh-[a-z0-9-]+ [A-Za-z0-9+\/=]+).*/\1 vampn-admin/' >> "$tmp"
  echo "restrict,from=\"$HOME_TIP\",command=\"tar -C /root/vampn -czf - server.env endpoint clients\" $(awk '{print $1, $2}' <<<"$KEY_MIRROR") homeserv-mirror" >> "$tmp"
  echo "restrict,from=\"$HOME_TIP\",command=\"/usr/local/sbin/vampn remote\" $(awk '{print $1, $2}' <<<"$KEY_USERS") homeserv-users" >> "$tmp"
  echo "$(awk '{print $1, $2}' <<<"$KEY_ROOT") homeserv" >> "$tmp"
  install -m 600 "$tmp" "$ak"; rm -f "$tmp"
}

write_units() {
  install -d "$ROOT/etc/systemd/system" "$ROOT/usr/local/sbin"
  install -m 755 "$PAYLOAD/vampn" "$ROOT/usr/local/sbin/vampn"
  cat > "$ROOT/etc/systemd/system/vampn.service" <<'EOF'
[Unit]
Description=vampn: self-check (firewall, awg0, network, public IP change)
Wants=network-online.target
After=network-online.target awg-quick@awg0.service nftables.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/vampn check
EOF
  cat > "$ROOT/etc/systemd/system/vampn.timer" <<'EOF'
[Unit]
Description=vampn: self-check every minute
[Timer]
OnBootSec=30
OnUnitActiveSec=60
AccuracySec=10
[Install]
WantedBy=timers.target
EOF
  install -d -m 700 "$ROOT/etc/vampn"
  detect_wan; echo "$WAN_IF" > "$ROOT/etc/vampn/wan"   # внешний интерфейс: на него смотрят самолечение сети и правила аварийного сервера
  (( EMERGENCY )) && return 0   # аварийный сервер почту не шлёт
  if [[ -f $PAYLOAD/secrets.env ]]; then install -m 600 "$PAYLOAD/secrets.env" "$ROOT/etc/vampn/secrets.env"
  elif (( STANDALONE )); then printf 'MAIL_METHOD=smtp\n' > "$ROOT/etc/vampn/secrets.env"; chmod 600 "$ROOT/etc/vampn/secrets.env"
  else printf 'MAIL_METHOD=relay\nRELAY_HOST=%s\nRELAY_PORT=777\n' "$HOME_TIP" > "$ROOT/etc/vampn/secrets.env"; chmod 600 "$ROOT/etc/vampn/secrets.env"; fi
  grep -q '^RELAY_HOST=' "$ROOT/etc/vampn/secrets.env" || printf 'RELAY_HOST=%s\n' "$HOME_TIP" >> "$ROOT/etc/vampn/secrets.env"
}

write_em() { # аварийный сервер: роль, настройки [Interface] основного сервера (VPN выключен, пиры придут с `vampn on`), ключ homeserv с одной командой
  install -d -m 700 "$D" "$ROOT/etc/vampn" "$ROOT/root/.ssh"
  [[ -n $EM_FW ]] || EM_FW=none   # --render-only: режим не определяется (на проверочной машине чужие правила не смотрим)
  printf 'emergency\n' > "$ROOT/etc/vampn/role"
  printf '%s\n' "$EM_FW" > "$ROOT/etc/vampn/emfw"
  install -m 600 "$PAYLOAD/awg0.iface" "$D/awg0.conf"
  local ak=$ROOT/root/.ssh/authorized_keys tmp; tmp=$(mktemp)
  [[ -f $ak ]] && grep -vE ' homeserv-emergency$' "$ak" > "$tmp" || true
  echo "restrict,command=\"/usr/local/sbin/vampn remote\" $(awk '{print $1, $2}' <<<"$EM_KEY") homeserv-emergency" >> "$tmp"
  install -m 600 "$tmp" "$ak"; rm -f "$tmp"
}

# ---------- то, что делается только на живом сервере ----------
PKGS=(curl jq nftables python3 ca-certificates gnupg git make gcc build-essential dkms perl openssh-server unattended-upgrades systemd-timesyncd traceroute qrencode)
PKGS_EM=(curl jq nftables python3 ca-certificates gnupg git make gcc build-essential dkms perl)   # аварийный сервер чужой: ставим только нужное для AmneziaWG
hdr_pkg() { # заголовки ядра: пакет под работающее ядро; в репозитории его нет (облачное ядро) - общий пакет
  local k; k=linux-headers-$(uname -r)
  if apt-cache show "$k" >/dev/null 2>&1; then echo "$k"
  elif [[ $OS_ID == ubuntu ]]; then echo linux-headers-generic
  else echo "linux-headers-$(dpkg --print-architecture)"; fi
}
ppa_series() { # серия PPA Amnezia: у Ubuntu своя, если она в PPA есть; иначе noble (так же работает и на Debian)
  if [[ $OS_ID == ubuntu && -n $OS_CODENAME && $OS_CODENAME != noble ]] \
     && curl -fsIL -m 15 "https://ppa.launchpadcontent.net/amnezia/ppa/ubuntu/dists/$OS_CODENAME/Release" >/dev/null 2>&1; then echo "$OS_CODENAME"; else echo noble; fi
}
PRC=0
install_packages() {
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a NEEDRESTART_SUSPEND=1   # Ubuntu: needrestart не должен спрашивать и перезапускать службы
  local -a want=("${PKGS[@]}"); (( EMERGENCY )) && want=("${PKGS_EM[@]}")
  # повторный запуск (усыновление сервера, поднятого vampn init): всё уже стоит и модуль грузится - сеть к apt не трогаем
  if dpkg -s "${want[@]}" "linux-headers-$(uname -r)" amneziawg-dkms >/dev/null 2>&1 && { modprobe amneziawg 2>/dev/null || false; }; then say "пакеты уже стоят"; return 0; fi
  say "пакеты"
  local nft_was; nft_was=$(systemctl is-enabled nftables 2>/dev/null || true)
  if (( EMERGENCY )) && [[ ! -e /usr/sbin/policy-rc.d ]]; then   # чужой сервер: пакеты не должны запускать службы (nftables при старте сбросил бы чужие правила)
    printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d; chmod 755 /usr/sbin/policy-rc.d; PRC=1
    trap '[[ $PRC == 1 ]] && rm -f /usr/sbin/policy-rc.d' EXIT
  fi
  # у новых серверов Timeweb сеть бывает с потерями: apt сам повторяет загрузки
  local -a APT=(apt-get -o Acquire::Retries=8 -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30)
  "${APT[@]}" update -qq
  "${APT[@]}" install -y -qq "${want[@]}" "$(hdr_pkg)" >/dev/null
  if (( EMERGENCY )) && [[ $nft_was != enabled ]]; then systemctl disable nftables >/dev/null 2>&1 || true; fi   # не останавливаем: ExecStop у неё сбрасывает правила
  if [[ -f $PAYLOAD/amnezia.gpg ]]; then install -m 644 "$PAYLOAD/amnezia.gpg" /usr/share/keyrings/amnezia.gpg
  elif [[ ! -s /usr/share/keyrings/amnezia.gpg ]]; then
    # на чистом сервере ключа ещё нет (его кладёт spawn): пробуем взять с сервера ключей Ubuntu
    local g; g=$(mktemp -d); chmod 700 "$g"
    GNUPGHOME=$g gpg -q --batch --keyserver hkps://keyserver.ubuntu.com --recv-keys 75C9DD72C799870E310542E24166F2C257290828 >/dev/null 2>&1 \
      && GNUPGHOME=$g gpg -q --batch --export 75C9DD72C799870E310542E24166F2C257290828 > /usr/share/keyrings/amnezia.gpg 2>/dev/null || true
    rm -rf "$g"
    [[ -s /usr/share/keyrings/amnezia.gpg ]] || die "нет ключа PPA Amnezia: положите amnezia.gpg в /usr/share/keyrings или в --payload"
  fi
  echo 'deb [signed-by=/usr/share/keyrings/amnezia.gpg] https://ppa.launchpadcontent.net/amnezia/ppa/ubuntu '"$(ppa_series)"' main' > /etc/apt/sources.list.d/amnezia.list
  "${APT[@]}" update -qq
  "${APT[@]}" install -y -qq amneziawg-dkms >/dev/null
  modprobe amneziawg 2>/dev/null || dkms autoinstall >/dev/null 2>&1 || true
  modprobe amneziawg || die "модуль amneziawg не загрузился (dkms status: $(dkms status 2>&1 | head -2 | tr '\n' ' '))"
  if [[ $PRC == 1 ]]; then rm -f /usr/sbin/policy-rc.d; PRC=0; fi
}

install_tools() {
  if command -v awg >/dev/null && awg --version 2>&1 | grep -q "${TOOLS_TAG#v}"; then say "утилиты awg уже стоят"; return 0; fi
  say "утилиты awg ($TOOLS_TAG)"
  local src=/usr/local/src/amneziawg-tools
  if [[ ! -d $src/.git ]]; then
    local t; for t in 1 2 3 4 5; do rm -rf "$src"; git clone -q https://github.com/amnezia-vpn/amneziawg-tools "$src" && break; sleep 5; done
    [[ -d $src/.git ]] || die "не удалось скачать amneziawg-tools с GitHub"
  fi
  git -C "$src" fetch -q --tags origin 2>/dev/null || true
  git -C "$src" checkout -q "$TOOLS_COMMIT"
  make -C "$src/src" -j2 >/dev/null
  make -C "$src/src" install PREFIX=/usr WITH_SYSTEMDUNITS=yes WITH_WGQUICK=yes >/dev/null
  command -v awg >/dev/null || die "awg не установился"
}

activate() {
  say "запуск"
  systemctl daemon-reload
  sysctl -q --system
  systemctl enable --now nftables >/dev/null 2>&1; nft -f /etc/nftables.conf
  sshd -t && systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
  systemctl enable --now awg-quick@awg0 >/dev/null
  systemctl enable --now vampn.timer >/dev/null
  if [[ -n $NAME ]]; then hostnamectl set-hostname "$NAME" 2>/dev/null || hostnamectl set-hostname "${NAME//_/-}" 2>/dev/null || true; fi
  [[ -f /root/.ssh/mailrelay ]] || ssh-keygen -q -t ed25519 -N '' -C "vampn-mailrelay" -f /root/.ssh/mailrelay
  # настройки автообновлений безопасности остаются по умолчанию Debian
}

verify() {
  ip link show awg0 >/dev/null 2>&1 || die "интерфейс awg0 не поднялся"
  ss -lunH "sport = :$(awk -F' *= *' '/^ListenPort/{print $2; exit}' "$D/awg0.conf")" | grep -q . || die "порт VPN не слушается"
  nft list table inet filter >/dev/null 2>&1 || die "nftables не загружен"
  [[ $(sysctl -n net.ipv4.ip_forward) == 1 ]] || die "ip_forward выключен"
  /usr/local/sbin/vampn status >/dev/null 2>&1 || die "vampn status не отработал"
}

em_preflight() { # аварийный сервер: чужой настроенный VPN не трогаем; как открывать порт, решаем до установки
  local role=""; [[ -f /etc/vampn/role ]] && role=$(< /etc/vampn/role)
  if [[ -n $role && $role != emergency ]] || { [[ -z $role ]] && { [[ -f /etc/amnezia/amneziawg/awg0.conf ]] || [[ -d /root/vampn/clients ]]; }; }; then
    die "на этом сервере уже есть настроенный VPN (роль «${role:-server}»): аварийным его не делаю. Подключите другой сервер"
  fi
  em_fw_detect
}

install_emergency() {
  write_em; write_units
  systemctl daemon-reload
  systemctl disable --now awg-quick@awg0 >/dev/null 2>&1 || true   # VPN здесь включает только vampn emergency on
  systemctl enable --now vampn.timer >/dev/null
  [[ $(< /etc/vampn/role) == emergency ]] || die "роль emergency не записалась"
  command -v awg >/dev/null || die "awg не установился"
  /usr/local/sbin/vampn status >/dev/null 2>&1 || die "vampn status на аварийном сервере не отработал"
  ! ip link show awg0 >/dev/null 2>&1 || die "awg0 поднят: на аварийном сервере VPN должен быть выключен"
  echo "VAMPN_EM_PORT=$(awk -F' *= *' '/^ListenPort/{print $2; exit}' "$D/awg0.conf")"
  echo "VAMPN_EM_FW=$EM_FW"
  echo "VAMPN_EM_OK=1"
}

# ---------- ход ----------
if (( RENDER_ONLY )); then
  [[ -z ${FAKE_BIN:-} ]] || PATH=$FAKE_BIN:$PATH
  if (( EMERGENCY )); then write_em; write_units; else write_awg; write_sysctl; write_nft; write_ssh; write_units; fi
  say "записано в $ROOT (render-only)"
  exit 0
fi
os_check
if (( EMERGENCY )); then em_preflight; elif (( ! PACKAGES_ONLY )); then fw_guard; fi
install_packages
install_tools
if (( PACKAGES_ONLY )); then say "пакеты и утилиты awg готовы"; echo "VAMPN_INIT_OK=1"; exit 0; fi
if (( EMERGENCY )); then install_emergency; exit 0; fi
write_awg; write_sysctl; write_nft; write_ssh; write_units
if (( STANDALONE )); then : > "$V/standalone"; else rm -f "$V/standalone"; fi   # метка: сервер сам следит за своим адресом (homeserv нет); при усыновлении снимается
activate
(( STANDALONE )) || "/usr/local/sbin/vampn" homeinit >/dev/null     # создаёт пира homeserv (адрес $NET.3); его конфиг homeserv заберёт командой `vampn homeconf`
verify
echo "VAMPN_PORT=$(awk -F' *= *' '/^ListenPort/{print $2; exit}' "$D/awg0.conf")"
echo "VAMPN_SERVER_PUBKEY=$(sed -n 's/^SERVER_PUBKEY=//p' "$V/server.env")"
echo "VAMPN_MAILRELAY_PUB=$(awk '{print $1, $2}' /root/.ssh/mailrelay.pub)"
echo "VAMPN_INSTALL_OK=1"
