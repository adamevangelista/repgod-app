#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/adamevangelista/repgod-app.git}"
APP_DIR=/opt/repgod
RUN_USER="${SUDO_USER:-ubuntu}"
DUCKDNS_TOKEN_FILE=/etc/repgod-duckdns-token
SAVED_KEY_FILE=/root/repgod-deploy-key

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nError: %s\n' "$*" >&2; exit 1; }

ask() {
    local prompt="$1" default="${2:-}" answer
    if [ -n "$default" ]; then
        read -r -p "$prompt [$default]: " answer < /dev/tty
        printf '%s' "${answer:-$default}"
    else
        read -r -p "$prompt: " answer < /dev/tty
        printf '%s' "$answer"
    fi
}

[ "$(id -u)" -eq 0 ] || die "Run this with sudo: sudo bash setup.sh"
. /etc/os-release
[ "${ID:-}" = "ubuntu" ] || die "This script is for Ubuntu. Create the server with a Canonical Ubuntu image."
id "$RUN_USER" >/dev/null 2>&1 || die "User $RUN_USER does not exist."
RUN_HOME="$(getent passwd "$RUN_USER" | cut -d: -f6)"

say "Adding 2 GB of swap so small servers can build the app"
if [ -z "$(swapon --show=NAME --noheadings)" ]; then
    fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
    swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    echo "    swap on"
else
    echo "    swap already on"
fi

say "Installing git, curl and Docker"
if command -v cloud-init >/dev/null 2>&1; then
    echo "    waiting for the server's first-boot setup to finish"
    cloud-init status --wait >/dev/null 2>&1 || true
fi
export DEBIAN_FRONTEND=noninteractive
APT_WAIT=(-o DPkg::Lock::Timeout=600)
apt-get "${APT_WAIT[@]}" update -qq
apt-get "${APT_WAIT[@]}" install -y -qq git curl ca-certificates openssl >/dev/null
if ! command -v docker >/dev/null 2>&1; then
    curl -fsSL https://get.docker.com | sh >/dev/null
fi
systemctl enable --now docker >/dev/null 2>&1
usermod -aG docker "$RUN_USER"
docker --version

say "Opening ports 80 and 443 in the server's own firewall"
RULES_FILE=/etc/iptables/rules.v4
open_port() {
    local proto="$1" port="$2" rule reject_line
    rule="-p $proto -m state --state NEW -m $proto --dport $port -j ACCEPT"
    if iptables -C INPUT $rule 2>/dev/null; then
        echo "    $proto/$port already open"
    else
        reject_line="$(iptables -L INPUT --line-numbers -n | awk '$2 == "REJECT" { print $1; exit }')"
        if [ -n "$reject_line" ]; then
            iptables -I INPUT "$reject_line" $rule
        else
            iptables -A INPUT $rule
        fi
        echo "    opened $proto/$port"
    fi
    if [ -f "$RULES_FILE" ] && ! grep -qxF -- "-A INPUT $rule" "$RULES_FILE"; then
        awk -v line="-A INPUT $rule" '
            !done && /^-A INPUT .*-j REJECT/ { print line; done = 1 }
            /^COMMIT/ && !done && seen_filter { print line; done = 1 }
            /^\*filter/ { seen_filter = 1 }
            { print }
        ' "$RULES_FILE" > "$RULES_FILE.tmp" && mv "$RULES_FILE.tmp" "$RULES_FILE"
    fi
}
open_port tcp 80
open_port tcp 443
open_port udp 443
if command -v ufw >/dev/null 2>&1 && grep -q "Status: active" <<< "$(ufw status 2>/dev/null)"; then
    ufw allow 80/tcp >/dev/null
    ufw allow 443/tcp >/dev/null
    ufw allow 443/udp >/dev/null
fi

say "Downloading RepGod into $APP_DIR"
if [ ! -d "$APP_DIR/.git" ]; then
    install -d -o "$RUN_USER" -g "$RUN_USER" "$APP_DIR"
    sudo -u "$RUN_USER" git clone --quiet "$REPO_URL" "$APP_DIR"
else
    echo "    already there"
fi
chmod +x "$APP_DIR/deploy/update.sh"

ENV_FILE="$APP_DIR/.env"
if [ ! -f "$ENV_FILE" ]; then
    say "Settings"
    echo "Paste values and press Enter. They are saved in $ENV_FILE, readable only by $RUN_USER."
    DATABASE_URL="${DATABASE_URL:-$(ask 'Neon connection string (starts with postgresql://)')}"
    case "$DATABASE_URL" in
        postgres://*|postgresql://*) ;;
        *) die "That doesn't look like a Postgres connection string." ;;
    esac
    DOMAIN="${DOMAIN:-$(ask 'Web address without https:// (for example repgod.duckdns.org)')}"
    DOMAIN="${DOMAIN#https://}"
    DOMAIN="${DOMAIN#http://}"
    DOMAIN="${DOMAIN%/}"
    [ -n "$DOMAIN" ] || die "A web address is required for HTTPS."
    case "$DOMAIN" in
        *.*) ;;
        *) die "\"$DOMAIN\" isn't a full web address. Use something like repgod.duckdns.org." ;;
    esac
    if [ -z "${SIGNUP_CODE+x}" ]; then
        SIGNUP_CODE="$(ask 'Signup code friends must enter (leave empty to let anyone sign up)')"
    fi
    for value in "$DATABASE_URL" "$DOMAIN" "$SIGNUP_CODE"; do
        case "$value" in *"'"*) die "Values can't contain a single quote (')." ;; esac
    done
    SECRET_KEY="$(openssl rand -hex 32)"
    umask 077
    {
        printf "DATABASE_URL='%s'\n" "$DATABASE_URL"
        printf "SECRET_KEY='%s'\n" "$SECRET_KEY"
        printf "DOMAIN='%s'\n" "$DOMAIN"
        if [ -n "$SIGNUP_CODE" ]; then
            printf "SIGNUP_CODE='%s'\n" "$SIGNUP_CODE"
        fi
    } > "$ENV_FILE"
    umask 022
    chown "$RUN_USER:$RUN_USER" "$ENV_FILE"
    chmod 600 "$ENV_FILE"
    echo "    saved"
else
    say "Settings already exist in $ENV_FILE, keeping them"
    DOMAIN="$(sed -n 's/^DOMAIN=//p' "$ENV_FILE" | head -1 | tr -d "\"'" | tr -d '[:space:]')"
    [ -n "$DOMAIN" ] || die "DOMAIN is missing from $ENV_FILE. Add a line like DOMAIN='repgod.duckdns.org' and run this again."
fi

case "$DOMAIN" in
    *.duckdns.org)
        say "Keeping DuckDNS pointed at this server"
        if [ ! -s "$DUCKDNS_TOKEN_FILE" ]; then
            DUCKDNS_TOKEN="${DUCKDNS_TOKEN:-$(ask 'DuckDNS token (from duckdns.org, top of the page)')}"
            [ -n "$DUCKDNS_TOKEN" ] || die "The DuckDNS token is required for a .duckdns.org address."
            umask 077
            printf '%s\n' "$DUCKDNS_TOKEN" > "$DUCKDNS_TOKEN_FILE"
            umask 022
        fi
        SUBDOMAIN="${DOMAIN%.duckdns.org}"
        cat > /usr/local/bin/repgod-duckdns <<EOF
#!/bin/sh
[ "\$(curl -fsS "https://www.duckdns.org/update?domains=$SUBDOMAIN&token=\$(cat $DUCKDNS_TOKEN_FILE)&ip=")" = "OK" ]
EOF
        chmod 755 /usr/local/bin/repgod-duckdns
        echo "*/5 * * * * root /usr/local/bin/repgod-duckdns" > /etc/cron.d/repgod-duckdns
        if /usr/local/bin/repgod-duckdns; then
            echo "    $DOMAIN now points here"
        else
            rm -f "$DUCKDNS_TOKEN_FILE"
            die "DuckDNS rejected the update. Check that the subdomain $SUBDOMAIN exists on duckdns.org and that the token is right, then run this script again."
        fi
        ;;
esac

say "Creating the key GitHub uses to deploy updates"
SSH_DIR="$RUN_HOME/.ssh"
AUTH_KEYS="$SSH_DIR/authorized_keys"
install -d -m 700 -o "$RUN_USER" -g "$RUN_USER" "$SSH_DIR"
touch "$AUTH_KEYS"
chown "$RUN_USER:$RUN_USER" "$AUTH_KEYS"
chmod 600 "$AUTH_KEYS"
if grep -q 'repgod-github-deploy' "$AUTH_KEYS"; then
    if [ -s "$SAVED_KEY_FILE" ]; then
        echo "    already created; it's printed again below until you delete $SAVED_KEY_FILE"
    else
        echo "    already created and already copied to GitHub"
        echo "    (to make a new one, delete its line from $AUTH_KEYS and run this again)"
    fi
else
    KEY_DIR="$(mktemp -d)"
    ssh-keygen -q -t ed25519 -N '' -C repgod-github-deploy -f "$KEY_DIR/key"
    printf 'restrict,command="%s/deploy/update.sh" %s\n' "$APP_DIR" "$(cat "$KEY_DIR/key.pub")" >> "$AUTH_KEYS"
    install -m 600 -o root -g root "$KEY_DIR/key" "$SAVED_KEY_FILE"
    rm -rf "$KEY_DIR"
    echo "    created (it can only run the update script)"
fi

say "Building and starting RepGod (the first build takes a few minutes)"
if ! sudo -u "$RUN_USER" -H bash "$APP_DIR/deploy/update.sh"; then
    cat <<EOF >&2

Setup stopped because the app didn't start. The most common cause is a
mistyped Neon connection string. To fix it:
  sudo nano $ENV_FILE
then run this script again: sudo bash setup.sh
EOF
    exit 1
fi

say "Checking https://$DOMAIN from the internet side"
if curl -fsS --retry 10 --retry-delay 6 --retry-all-errors -o /dev/null "https://$DOMAIN/api/live"; then
    echo "    it works"
    SITE_OK=true
else
    SITE_OK=false
fi

HOST_KEY="$(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
cat <<EOF

=====================================================================
RepGod is running at https://$DOMAIN
EOF
if [ "$SITE_OK" != true ]; then
    cat <<EOF
The site didn't answer over HTTPS yet. Check that:
  - $DOMAIN points to this server's public IP address
  - Oracle's security list allows TCP ports 80 and 443 (README step 5)
Then open https://$DOMAIN again in a few minutes.
EOF
fi
cat <<EOF

To turn on automatic deploys, add these as GitHub repository secrets
(Settings > Secrets and variables > Actions > New repository secret):

ORACLE_HOST
$DOMAIN

ORACLE_USER
$RUN_USER

ORACLE_KNOWN_HOSTS
$DOMAIN $HOST_KEY
EOF
if [ -s "$SAVED_KEY_FILE" ]; then
    cat <<EOF

ORACLE_SSH_KEY  (copy everything from BEGIN to END, including those lines)
$(cat "$SAVED_KEY_FILE")

After you've saved ORACLE_SSH_KEY in GitHub, delete the server's copy:
  sudo rm $SAVED_KEY_FILE
EOF
fi
cat <<EOF

Log out and back in before running docker commands yourself, so your
account picks up its new Docker permission.
=====================================================================
EOF
