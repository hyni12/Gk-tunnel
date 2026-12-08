# Deploying GK Tunnel: Ubuntu 20.04, 1 GB RAM, gktunnel.duckdns.org

> **Real accounts need one more step.** This guide installs the dashboard. To let it create and manage real SSH accounts, follow `docs/GO-LIVE-REAL-ACCOUNTS.md` afterwards. Per-customer bandwidth is not measured.

> **Ubuntu 20.04 left standard support in 2025.** Security updates need Ubuntu Pro (`sudo pro status`). Plan a move to a newer release.

Run each block in order and stop at the first error. The commands assume a normal sudo user (such as `ubuntu`), not a root shell.

## 0. Inspect first (changes nothing)

```bash
git clone https://github.com/hyni12/Gk-tunnel.git ~/gk-tunnel-check
sudo bash ~/gk-tunnel-check/scripts/inspect-vps.sh 2>&1 | tee ~/gk-inspect.txt
```

(Private repository: use a read-only personal access token as the password.)

Check before going on:

```bash
sudo ss -tulpn | grep -E ':(80|443|3000)\b' || echo "80, 443 and 3000 are free"
command -v node; node -v; npm -v
swapon --show; free -m; df -h /
```

- **Ports 80/443** must be free or held by Nginx. If an SSH WebSocket proxy, stunnel, sslh or Xray holds them, **stop**.
- **Port 3000** must be free.
- **Node** must be `/usr/bin/node`. A copy under a home folder (nvm) will not work: the service cannot read home folders. Install a system-wide Node 22 (for example the NodeSource `node_22.x` package), after checking nothing else depends on the current one.
- **Swap** of 2 GB must be active. Without it, `npm ci` runs out of memory.
- **Disk**: keep at least 4 GB free.

## 1. DNS and Oracle network

- In DuckDNS, point `gktunnel` at the server's public IP. Never paste your DuckDNS token anywhere.
- `getent hosts gktunnel.duckdns.org` must show that IP.
- In the Oracle console, allow inbound TCP 80 and 443 (Security List or NSG). Leave the SSH rule alone.
- Review the local firewall: `sudo iptables -L INPUT -n --line-numbers`. If there is a REJECT rule and no accept for 80/443, insert accepts **above** it (replace `N` with the REJECT line number):

```bash
sudo iptables -I INPUT N -p tcp -m state --state NEW -m multiport --dports 80,443 -j ACCEPT
sudo netfilter-persistent save     # if installed; otherwise the rule is lost on reboot
```

If `sudo ufw status` says active, use `sudo ufw allow 80,443/tcp` instead. Do not enable a firewall that is off.

## 2. Install

```bash
sudo apt-get update
sudo apt-get install -y git nginx certbot build-essential python3

id gktunnel >/dev/null 2>&1 || sudo useradd --system --home /var/lib/gk-tunnel --shell /usr/sbin/nologin gktunnel
sudo install -d -o "$USER" -g "$(id -gn)" -m 755 /opt/gk-tunnel
git clone https://github.com/hyni12/Gk-tunnel.git /opt/gk-tunnel
sudo install -d -o gktunnel -g gktunnel -m 700 /var/lib/gk-tunnel
sudo install -d -o root -g root -m 755 /etc/gk-tunnel
sudo install -o root -g root -m 644 /opt/gk-tunnel/deploy/production.env.example /etc/gk-tunnel/gk-tunnel.env
```

`gk-tunnel.env` holds configuration only. It is world-readable so the build can read it: **never put a password or token in it.**

```bash
cd /opt/gk-tunnel
ln -sfn /etc/gk-tunnel/gk-tunnel.env .env
npm ci --no-audit --no-fund
NODE_OPTIONS=--max-old-space-size=768 NEXT_TELEMETRY_DISABLED=1 npm run build
```

Run `npm ci` and the build as your own user, not with `sudo`. If `better-sqlite3` tries to compile and fails (its prebuilt download was unavailable), Ubuntu 20.04's default compiler is too old:

```bash
sudo apt-get install -y g++-10 && CC=gcc-10 CXX=g++-10 npm ci --no-audit --no-fund
```

## 3. Database and administrator

```bash
cd /opt/gk-tunnel
sudo -H -u gktunnel npm run db:migrate
sudo -H -u gktunnel npm run admin:init      # password: 12+ characters, typed at a hidden prompt
```

## 4. Start the service

```bash
sudo cp deploy/gk-tunnel.service deploy/gk-tunnel-backup.service deploy/gk-tunnel-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now gk-tunnel
sudo systemctl enable --now gk-tunnel-backup.timer
sleep 5
curl -s http://127.0.0.1:3000/api/health; echo      # {"status":"ok"}
sudo ss -ltnp | grep ':3000'                        # must show 127.0.0.1:3000 only
```

## 5. Nginx and HTTPS

```bash
sudo tar czf ~/nginx-backup-$(date +%F-%H%M).tar.gz /etc/nginx
sudo install -d -m 755 /var/www/gk-acme
sudo cp deploy/gk-tunnel-proxy.conf /etc/nginx/snippets/
sudo cp deploy/nginx-gk-tunnel-bootstrap.conf /etc/nginx/sites-available/gk-tunnel
sudo ln -sfn /etc/nginx/sites-available/gk-tunnel /etc/nginx/sites-enabled/gk-tunnel
sudo nginx -t && sudo systemctl enable --now nginx && sudo systemctl reload nginx

sudo certbot certonly --webroot -w /var/www/gk-acme -d gktunnel.duckdns.org \
  --deploy-hook "systemctl reload nginx"

sudo cp deploy/nginx-gk-tunnel.conf /etc/nginx/sites-available/gk-tunnel
sudo nginx -t && sudo systemctl reload nginx
sudo certbot renew --dry-run
```

## 6. Verify

```bash
curl -s https://gktunnel.duckdns.org/api/health; echo
curl -sI https://gktunnel.duckdns.org/settings | head -5   # redirect to /login
free -m; systemctl status gk-tunnel --no-pager | head -12
```

From another computer, `http://YOUR_SERVER_IP:3000` must **not** connect. Then sign in at https://gktunnel.duckdns.org.

## Backups

Automatic daily backups keep the newest 14 in `/var/lib/gk-tunnel/backups`.

```bash
sudo systemctl start gk-tunnel-backup.service       # back up now
sudo journalctl -u gk-tunnel-backup -n 5 --no-pager
sudo ls -l /var/lib/gk-tunnel/backups
```

Backups on the same disk do not survive losing the server. Copy one off it regularly (it contains password hashes, so keep it private):

```bash
sudo sh -c 'cp "$(ls -1 /var/lib/gk-tunnel/backups/*.db | tail -1)" /home/ubuntu/gk-backup.db && chown ubuntu: /home/ubuntu/gk-backup.db && chmod 600 /home/ubuntu/gk-backup.db'
# on your computer:  scp ubuntu@YOUR_SERVER:gk-backup.db .     then delete the copy on the server
```

## Recovery

**Restore the database** (set `FILE` to a backup from the list above):

```bash
FILE=/var/lib/gk-tunnel/backups/gk-tunnel-YYYY-MM-DDTHH-MM-SS-sssZ.db
sudo test -f "$FILE" && sudo systemctl stop gk-tunnel \
 && sudo rm -f /var/lib/gk-tunnel/gk-tunnel.db-wal /var/lib/gk-tunnel/gk-tunnel.db-shm \
 && sudo install -o gktunnel -g gktunnel -m 600 "$FILE" /var/lib/gk-tunnel/gk-tunnel.db \
 && sudo systemctl start gk-tunnel
```

A restore also restores the old password and any sessions from that time. Reset the password afterwards if in doubt.

**Forgot the password or locked out:** `cd /opt/gk-tunnel && sudo -H -u gktunnel npm run admin:reset-password`

**Service will not start:** `sudo journalctl -u gk-tunnel -n 50 --no-pager`. After fixing: `sudo systemctl reset-failed gk-tunnel && sudo systemctl restart gk-tunnel`

**Nginx problem:** `sudo nginx -t`. To remove only this site: `sudo rm /etc/nginx/sites-enabled/gk-tunnel && sudo systemctl reload nginx`

## Update

The dashboard is offline during the build; this frees memory.

```bash
cd /opt/gk-tunnel
sudo systemctl start gk-tunnel-backup.service
git rev-parse HEAD | tee ~/gk-previous-commit
sudo systemctl stop gk-tunnel
git pull --ff-only
npm ci --no-audit --no-fund
NODE_OPTIONS=--max-old-space-size=768 NEXT_TELEMETRY_DISABLED=1 npm run build
sudo -H -u gktunnel npm run db:migrate
sudo cp deploy/gk-tunnel.service deploy/gk-tunnel-backup.service deploy/gk-tunnel-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl start gk-tunnel
```

**Roll back:** stop the service, `git checkout "$(cat ~/gk-previous-commit)"`, repeat `npm ci` and the build, restore the pre-update backup if a migration ran, start the service.
