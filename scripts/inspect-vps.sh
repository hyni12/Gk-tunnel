#!/usr/bin/env bash
# READ-ONLY server inspection. Changes nothing. Run before deploying:
#   sudo bash scripts/inspect-vps.sh 2>&1 | tee ~/gk-inspect.txt
# The report describes your server: share it privately and never commit it.
section() { printf '\n===== %s =====\n' "$1"; }
run() { printf '$ %s\n' "$*"; "$@" 2>&1 || true; }

section "Operating system"; run cat /etc/os-release; run uname -m
section "Node.js / npm"; run command -v node npm; run node -v; run npm -v
section "Memory and disk"; run free -h; run df -h /
section "Listening ports"; run ss -tulpn
section "Running services"; run systemctl list-units --type=service --state=running --no-pager
section "PM2"; command -v pm2 >/dev/null && run pm2 list || echo "pm2 not found for this user"
section "Nginx"
if command -v nginx >/dev/null; then
  run nginx -v; run nginx -t; run ls -l /etc/nginx/sites-enabled /etc/nginx/conf.d
  run grep -RhnE '^\s*(listen|server_name|include|proxy_pass|stream)\b' /etc/nginx
else echo "nginx not installed"; fi
section "SSH (effective settings)"
run sshd -T -C user=root,host=localhost,addr=127.0.0.1 2>/dev/null | grep -Ei '^(port|listenaddress|permitrootlogin|passwordauthentication|pubkeyauthentication|allowtcpforwarding|allowusers|allowgroups) '
section "Firewall (view only)"; run ufw status verbose; run iptables -S; run nft list ruleset
section "Existing GK Tunnel files"; run ls -ld /opt/gk-tunnel /etc/gk-tunnel /var/lib/gk-tunnel; run id gktunnel
echo; echo "Also check in the Oracle Cloud console: the VCN Security List / Network Security Group ingress rules."
