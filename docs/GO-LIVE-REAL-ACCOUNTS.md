# Going live with real SSH accounts

Prerequisites already in place on your server: the dashboard (`gk-tunnel`), the customer sshd on 127.0.0.1:2222 (`gktunnel-sshd`, `AllowGroups gktunnel-users`) and the gateway (`gk-tunnel-ws`). Run each block in order and stop at the first error.

What this changes: the dashboard stops using the removed mock and starts creating, locking, expiring and deleting **real Linux users** in the group `gktunnel-users`, through a root helper. Admin SSH (port 22) and port 2222 exposure are not touched.

## 1. Look first (changes nothing)

```bash
getent group gktunnel-users gktunnel; id gktest01; sudo grep -E "^(AllowGroups|Port|ListenAddress|AllowTcpForwarding)" /etc/ssh/gktunnel/sshd_config
```

`gktunnel-users` and `gktunnel` must both exist. Customer accounts must be able to log in only through 2222 (`AllowGroups gktunnel-users`).

## 2. Back up, then update the code

```bash
cd /opt/gk-tunnel
sudo systemctl start gk-tunnel-backup.service
git rev-parse HEAD | tee ~/gk-previous-commit
sudo systemctl stop gk-tunnel
git pull --ff-only
npm ci --no-audit --no-fund
NODE_OPTIONS=--max-old-space-size=768 NEXT_TELEMETRY_DISABLED=1 npm run build
sudo -H -u gktunnel npm run db:migrate
```

The migration drops the old mock table. Dashboard records made in mock mode stay and are reported by **Server Sync** (step 5).

## 3. Install the helper (root-owned) and switch the provider

```bash
sudo install -d -m 0755 -o root -g root /usr/local/lib/gk-helper
sudo install -m 0755 -o root -g root /opt/gk-tunnel/helper/gk-helper.mjs /usr/local/lib/gk-helper/gk-helper.mjs
sudo cp deploy/gk-tunnel-helper.service deploy/gk-tunnel.service /etc/systemd/system/
sudo cp /etc/gk-tunnel/gk-tunnel.env ~/gk-tunnel.env.bak
sudo sed -i 's/^SSH_PROVIDER=.*/SSH_PROVIDER="helper"/' /etc/gk-tunnel/gk-tunnel.env
grep -q '^GK_HELPER_SOCKET=' /etc/gk-tunnel/gk-tunnel.env || echo 'GK_HELPER_SOCKET="/run/gk-tunnel/helper.sock"' | sudo tee -a /etc/gk-tunnel/gk-tunnel.env >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now gk-tunnel-helper
sleep 2
ls -l /run/gk-tunnel/helper.sock
sudo journalctl -u gk-tunnel-helper -n 5 --no-pager
```

The socket must be `srw-rw---- root gktunnel`. If the helper fails to start, the dashboard still works but refuses account changes.

## 4. Start the dashboard and check it

```bash
sudo systemctl start gk-tunnel
sleep 5
curl -s http://127.0.0.1:3000/api/health; echo
systemctl is-active gk-tunnel gk-tunnel-helper gk-tunnel-ws gktunnel-sshd nginx
```

In the browser: **Overview** should show CPU, RAM, disk, uptime and five service cards. The service cards run `systemctl is-active` from the dashboard user, which is unverified until you see them: if a card says Unknown, tell me.

## 5. Server Sync

Open **Server Sync**. Expect: accounts made in mock mode listed as "missing on the server" (remove the record, then create the account again), and `gktest01` listed as "on the server, not in the dashboard" if it is in the group. Leave it if you still use it for tests.

## 6. Real end-to-end test

1. **SSH Accounts, New account**: create `realtest01` with a password you choose, 1 connection, expiry in the future.
2. Check on the server: `getent passwd realtest01` and `sudo chage -l realtest01`.
3. Connect NPV with that username and password. **Connections** must show the session. Press **Disconnect**: NPV must drop.
4. **Suspend** the account while connected: the connection must close within about 5 seconds and a new login must fail. **Reactivate**: login works again.
5. Delete the test account; `getent passwd realtest01` must print nothing.

## Roll back

```bash
cd /opt/gk-tunnel
sudo systemctl stop gk-tunnel gk-tunnel-helper
git checkout "$(cat ~/gk-previous-commit)"
npm ci --no-audit --no-fund
NODE_OPTIONS=--max-old-space-size=768 NEXT_TELEMETRY_DISABLED=1 npm run build
sudo cp ~/gk-tunnel.env.bak /etc/gk-tunnel/gk-tunnel.env
```

Then restore the backup taken in step 2 (the migration dropped a table), and start `gk-tunnel`. Real Linux users already created stay on the server; delete them with `sudo userdel NAME`.

## Data limits (bandwidth)

The helper reads the kernel's byte counters for every connection to the customer sshd (`ss -tinp` on port 2222) and adds them up per account (both directions, SSH overhead included, so it is slightly above what a speed test shows). Totals are saved in `/var/lib/gk-helper/state.json`. At the limit the helper closes the account's connections and locks the account; raising the limit or pressing **Reset usage** unlocks it. Counting runs every 2 seconds, so a few MB can pass before the cut. Usage is never reset automatically: reset it yourself when a customer renews. Traffic of a connection that ends within 2 seconds of its last sample is not counted. Usage is counted from the moment the helper runs, so older traffic is not included.

Update an existing install (after `git pull`, build and migrate as in step 2):

```bash
sudo install -m 0755 -o root -g root /opt/gk-tunnel/helper/gk-helper.mjs /usr/local/lib/gk-helper/gk-helper.mjs
sudo systemctl restart gk-tunnel-helper && sudo systemctl restart gk-tunnel
```

Accounts created before this update have a limit recorded in the dashboard but none on the server: open **Server Sync**; they show "Data limit differs", and **Apply dashboard settings** pushes the limit to the server.

## Known limits

- Data limits are counted from kernel TCP counters on the customer sshd port; they are verified against a real sshd in a test environment, and must be verified on your server (see the data-limit test above).
- Only traffic through the customer sshd is counted. Anything else on the server is not.
- The helper unit's hardening is deliberately light and has not been run under systemd in my test environment.
- Ubuntu 20.04 is out of standard support.
