# GK Tunnel

Private, browser-based VPN management command center for a single administrator.

**Status: Phase 2 (SSH account management, simulation only).** Accounts are managed through a mock provider: **nothing is created or changed on any server.** Bandwidth accounting and enforcement, live SSH integration, notifications, server monitoring, CloudFront and configuration export are **not** implemented. The dashboard shows "Not available" wherever there is no data source.

## Requirements

- Node.js 22 LTS recommended (minimum 20.19) and npm 10+. Ubuntu's default `nodejs` package is too old on 20.04 and 24.04.
- `build-essential` and `python3` in case the SQLite native module has no prebuilt binary for your CPU.
- Internet access during install (npm packages and Prisma engine download).
- Production: Ubuntu 20.04 or newer, Nginx, systemd, 2 GB swap on a 1 GB server.

## Stack

Next.js 16 (UI and the Node.js REST API in one process), TypeScript, Tailwind CSS 4, shadcn/ui-style components, Lucide, Prisma 7, SQLite.

## Installation (local)

```bash
npm ci
cp .env.example .env
npm run db:migrate
npm run admin:init      # prompts for username, display name, password
npm run dev             # http://localhost:3000
```

## Environment variables

| Name | Required | Meaning |
|---|---|---|
| `DATABASE_URL` | yes | `file:` path to the SQLite database; relative to the project folder |
| `APP_ORIGIN` | in production | Exact browser address, e.g. `https://gktunnel.duckdns.org`. Writes from other origins are refused |
| `COOKIE_SECURE` | no | Defaults to on in production. `false` only for plain-http localhost access |
| `TRUST_PROXY` | no | `true` only behind the provided Nginx config (reads `X-Real-IP`) |
| `PORT` | no | Port for `npm start` (set in the shell; the systemd unit uses 3000) |
| `BACKUP_KEEP` | no | Number of backups to keep, default 14 |
| `SSH_PROVIDER` | no | `mock` (default). Any other value disables account changes; no live provider exists yet |
| `BACKUP_DIR` | no | Backup folder, default `./backups` |

## Database

SQLite, schema in `prisma/schema.prisma`.

| Table | Purpose |
|---|---|
| `Administrator` | The single admin (a CHECK constraint allows only `id = 1`), password hash, theme preference |
| `Session` | Hashed session tokens and expiry |
| `LoginAttempt` | Rate-limit counters |
| `AppSetting` | Key/value application settings |
| `AuditLog` | Activity records |
| `SshAccount` | SSH account records: expiry, suspension, allowance, connection limit, notes. No passwords |
| `MockSshUser` | The mock provider's pretend server, with scrypt password hashes |
| `_migrations` | Applied migrations |

`npm run db:migrate` applies `prisma/migrations/*/migration.sql` once each. It is a small runner in `scripts/migrate.mjs`; **use it instead of `prisma migrate deploy`**, which keeps a separate history. To change the schema, edit `schema.prisma`, add a new numbered folder with the SQL (never edit an applied file), then run `npx prisma generate` and `npm run db:migrate`.

## Administrator

- Create: `npm run admin:init` (refuses if one exists).
- Forgot password or locked out: `npm run admin:reset-password` (also signs out all sessions and clears lockouts).

There is no registration page and no default password.

## Commands

| Command | Action |
|---|---|
| `npm run dev` | Development server on 127.0.0.1 |
| `npm run build` / `npm start` | Production build / run |
| `npm run typecheck` / `npm run lint` | Checks |
| `npm test` | Unit, migration and end-to-end tests |
| `npm run test:e2e` | End-to-end tests (after `build`; needs Playwright with Chromium: `npm i --no-save playwright && npx playwright install chromium`) |
| `npm run db:backup` | Online database backup |

## SSH accounts

- Status is derived: **suspended** (set by you) takes priority, then **expired**, otherwise **active**.
- An expiry date is valid through the end of that day, UTC. It can only be moved later.
- Usernames: 3-32 lowercase letters, numbers, `_` or `-`, starting with a letter; system names are reserved.
- Passwords: 10-128 printable ASCII characters. They are passed to the provider and not kept in readable form.
- Allowance and connection limit are recorded only. Nothing measures or enforces them yet.

| Method and path | Action |
|---|---|
| `GET /api/accounts?q=&status=` | List, search, filter |
| `POST /api/accounts` | Create |
| `GET /api/accounts/:id` | Details |
| `PUT /api/accounts/:id` | Change allowance, connection limit, notes |
| `DELETE /api/accounts/:id` | Delete (body must repeat the username) |
| `POST /api/accounts/:id/suspend`, `/reactivate` | Suspend, reactivate |
| `PUT /api/accounts/:id/password`, `/expiry` | Reset password, extend expiry |

All require the administrator session; writes also require a matching `Origin`.

### Before a live provider can exist

Implement `SshAccountProvider` (`src/lib/server/ssh/provider.ts`) as a client of a small root-owned helper reached over a local socket. The web service keeps `NoNewPrivileges` and never gets sudo. The helper must accept only these fixed operations, re-validate input, avoid a shell, take passwords on stdin, and touch only users in a dedicated group that it created. Also needed: VPS inspection, a disposable test server, enforcement of the connection limit (for example PAM limits), ending open sessions on suspend/delete, a restricted login shell, and reconciliation between database and server. Records created in mock mode must be deleted or deliberately re-provisioned when switching.

## Security

- Passwords: scrypt (N=65536, r=8, p=2) with a random salt.
- Sessions: random 256-bit token; only its SHA-256 is stored. `HttpOnly`, `SameSite=Strict`, `Secure` (`__Host-` prefix). 12 h maximum, 2 h idle.
- Rate limit: 5 attempts per IP and 30 overall per 15 minutes, plus an Nginx limit. Note: someone hammering the login from many addresses can trigger the overall limit and delay your own sign-in. Without `TRUST_PROXY`, all visitors share one counter.
- Writes require a matching `Origin` and a JSON body, validated with Zod.
- Per-request script nonce Content-Security-Policy (styles allow inline), anti-framing and related headers.
- The app listens on 127.0.0.1 only. No browser request runs a shell command.
- No two-factor authentication yet.

## Production deployment, backups and recovery

See **[docs/DEPLOY-UBUNTU-20.04.md](docs/DEPLOY-UBUNTU-20.04.md)** (Ubuntu 20.04, 1 GB RAM plus 2 GB swap, `gktunnel.duckdns.org`).

Without a domain, you can reach the app through `ssh -L 3000:127.0.0.1:3000 user@server` with `APP_ORIGIN="http://localhost:3000"`, `COOKIE_SECURE="false"` and `TRUST_PROXY="false"`.

## Layout

```
prisma/          schema and SQL migrations
scripts/         admin setup, migrate, backup, VPS inspection
deploy/          systemd units, Nginx configs, production env template
docs/            deployment guide
src/app/         pages and REST API (src/app/api)
src/components/  UI
src/lib/server/  auth, sessions, rate limit, audit, database
src/proxy.ts     CSP and early redirect
tests/e2e.mjs    end-to-end tests
```
