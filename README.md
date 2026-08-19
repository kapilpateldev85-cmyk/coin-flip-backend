# Coin Flip — Backend API

Standalone Express + MongoDB REST API. Owns all game logic, the wallet ledger,
and the coin result. Runs and deploys independently of the frontend.

## Run

```bash
npm install
npm start         # http://localhost:5000/api/v1
```

`.env` is the single source of configuration and is **not** committed (it holds
your Atlas credentials and `JWT_SECRET`). On a fresh clone, create it from the
table in [Configuration](#configuration--env) below:

```bash
printf 'JWT_SECRET=%s\n' "$(openssl rand -hex 64)" >> .env
chmod 600 .env
```

`npm run dev` for watch mode. `npm run seed` creates the login account defined by
the `SEED_*` variables in `.env` — see [Seeding a login](#seeding-a-login).

A healthy start looks like this:

```
[info] Connecting to MongoDB at cluster0.xxxxx.mongodb.net ...
[info] MongoDB connected successfully — host: cluster0.xxxxx.mongodb.net, database: coinflip
[info] Topology: replica set "atlas-abc123-shard-0" — transactions available
[info] API listening on http://localhost:5000/api/v1 (development)
```

### Database: MongoDB Atlas

Set `MONGODB_URI` in `.env` to your Atlas connection string, including the
database name:

```
MONGODB_URI=mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/coinflip?retryWrites=true&w=majority
```

Atlas checklist:

- **Network Access** — allowlist the IP that will connect. For a PaaS host with
  rotating egress IPs (Render, Railway, Fly), that means `0.0.0.0/0`.
- **Database user** — a user with `readWrite` on the `coinflip` database.
- **Password** — URL-encode special characters (`@` → `%40`, `#` → `%23`,
  `:` → `%3A`), or the URI will parse wrongly.
- **Database name** — must appear before the `?`, or everything silently lands
  in Mongo's default `test` database. The server warns at boot if that happens.
- **Never** add `directConnection=true` to a `mongodb+srv` URI — it conflicts
  with SRV lookup and breaks transactions. Boot refuses that combination.

Why transactions matter: settlement moves money across several documents
atomically, which Mongo only allows on a replica set or sharded cluster. Atlas
clusters are replica sets, so this works out of the box. The server verifies the
topology at boot and **refuses to start** against a standalone `mongod` rather
than failing later on a player's first bet.

Self-hosting locally instead? Start a single-node replica set and initialise it:

```bash
mongod --replSet rs0 --bind_ip 127.0.0.1 --dbpath /your/data/path --fork \
       --logpath /your/data/path/mongod.log
npm run init:rs        # idempotent; not needed for Atlas
```

Credentials are never logged: the URI is redacted to `***:***@host` everywhere it
could reach a log file, including driver errors.

## Configuration — `.env`

There is exactly one config file, `.env`, and it is gitignored. This table is
the authoritative list of what belongs in it. Required values have no default.

| Variable | Required | Default | Notes |
| --- | :-: | --- | --- |
| `NODE_ENV` | | `development` | `production` hides stacks and hardens the cookie |
| `PORT` | | `5000` | Render/Heroku set this for you |
| `MONGODB_URI` | ✔ | — | Atlas `mongodb+srv://…/coinflip?retryWrites=true&w=majority` |
| `JWT_SECRET` | ✔ | — | 32+ chars; use `openssl rand -hex 64` |
| `JWT_EXPIRES_IN` | | `7d` | any `ms`-style duration |
| `CORS_ORIGIN` | | `http://localhost:3000,http://127.0.0.1:3000` | comma-separated allowlist; set to your frontend origin |
| `COOKIE_DOMAIN` | | — | only when API and web sit on different subdomains |
| `SEED_NAME` | | `Demo Player` | used by `npm run seed` only |
| `SEED_EMAIL` | | — | login for the seeded account |
| `SEED_PASSWORD` | | — | 8+ chars; the seeded account's password |
| `SEED_BALANCE` | | `SIGNUP_BONUS` | seeded starting balance in dollars |
| `BET_AMOUNT` | | `10` | fixed stake in dollars |
| `PAYOUT_MULTIPLIER` | | `2` | winner receives `stake × this` |
| `SIGNUP_BONUS` | | `100` | play-money starting balance on registration |
| `TIE_MIN_PARTICIPANTS` | | `2` | tie-refund rule applies from this many players up |
| `RATE_LIMIT_AUTH_MAX` | | `20` | per IP / 15 min |
| `RATE_LIMIT_ACTION_MAX` | | `30` | per user / min (bet + flip) |
| `RATE_LIMIT_GLOBAL_MAX` | | `300` | per IP / min |

Boot fails fast with a readable message if anything is missing or invalid —
including an Atlas URI that still contains a placeholder, or one that wrongly
carries `directConnection=true`.

## Seeding a login

```bash
npm run seed          # create (or update) the SEED_* account, safe to re-run
npm run seed:reset    # ALSO wipe all users, rounds, bets and ledger entries
```

`npm run seed` never deletes anything — important now that `MONGODB_URI` points
at a live cluster. Re-running it resets that account's password and balance to
the `.env` values, so it doubles as a password reset. `seed:reset` is destructive
and refuses to run when `NODE_ENV=production` unless you add `--force`.

The tie rule needs 2+ players in one round, so register a second account in the
app to try it.

## Endpoints — `/api/v1`

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/auth/register` | Create account, sets httpOnly session cookie |
| POST | `/auth/login` | Log in |
| POST | `/auth/logout` | Clear session |
| GET | `/auth/me` | Current user — the only source of identity |
| GET | `/wallet/balance` | Balance in dollars |
| GET | `/wallet/transactions` | Paginated ledger |
| GET | `/game/rounds/current` | Open round + your bet + game config |
| POST | `/game/bets` | `{ "choice": "HEADS" \| "TAILS" }` — debits the stake |
| POST | `/game/rounds/:roundId/flip` | Generates the result and settles everyone |
| GET | `/game/rounds/:roundId` | Round detail |
| GET | `/game/rounds/history` | Your bets, paginated |
| GET | `/game/rounds/:roundId/verify` | Re-derive a settled result from the revealed seed |
| GET | `/health` | Liveness + DB state |

One envelope: `{ success, message, data }` / `{ success: false, message, code, details? }`.

## Layout

```
src/
├── config/       env validation, db + transaction helper, logger
├── constants/    COIN_SIDE, ROUND_STATUS, BET_STATUS, TXN_TYPE
├── models/       User, Round, Bet, Transaction (append-only ledger)
├── middlewares/  auth, validate, rateLimit, error
├── modules/
│   ├── auth/     register / login / me / logout
│   ├── wallet/   atomic debit + credit, balance, ledger
│   └── game/     rng.service (the only source of results), round.service
├── validations/  shared request schemas
├── routes/       /api/v1 composition + /health
└── scripts/      seed, init-replica-set (self-hosted Mongo only)
```

`routes → controller → service → model`. Controllers hold no logic; services own
the transactions.

## Tests

```bash
npm test        # 31 tests; starts nothing — run `npm start` first
npm run test:unit   # RNG + module-load only, no server needed
```

If the suite trips the auth limiter, raise it for the run:

```bash
RATE_LIMIT_AUTH_MAX=5000 RATE_LIMIT_ACTION_MAX=5000 npm test
```

## Deploying (manual, no Docker)

On the server:

```bash
git clone <your-repo> && cd server
npm ci --omit=dev              # production dependencies only
# create .env from the Configuration table above (Atlas URI + JWT_SECRET), then:
npm run seed                   # optional: create your login account
NODE_ENV=production npm start
```

Keep it alive with systemd (`/etc/systemd/system/coinflip-api.service`):

```ini
[Unit]
Description=Coin Flip API
After=network.target mongod.service

[Service]
Type=simple
User=deploy
WorkingDirectory=/srv/coin-flip/server
EnvironmentFile=/srv/coin-flip/server/.env
Environment=NODE_ENV=production
ExecStart=/usr/bin/node src/server.js
Restart=always
RestartSec=3
# src/server.js handles SIGTERM: stops accepting connections, drains, closes Mongo
KillSignal=SIGTERM
TimeoutStopSec=15

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now coinflip-api
sudo systemctl status coinflip-api
```

`pm2 start src/server.js --name coinflip-api` works equally well if you prefer it.

### Pre-flight checklist

- [ ] `NODE_ENV=production` — hides stack traces and hardens the session cookie
- [ ] `JWT_SECRET` — a fresh 64-byte value, never the example one
- [ ] `MONGODB_URI` — authenticated replica set, not localhost
- [ ] `CORS_ORIGIN` — your real web origin; cookies cannot use a wildcard
- [ ] **HTTPS** — in production the cookie is `Secure; SameSite=None`, so
      browsers drop it over plain HTTP and every request will look logged-out
- [ ] `COOKIE_DOMAIN` — only if the API and web live on different subdomains
- [ ] `.env` is not committed (the shipped `.gitignore` covers it) and is
      readable only by the service user: `chmod 600 .env`

### Behind nginx

```nginx
location /api/ {
    proxy_pass http://127.0.0.1:5000;
    proxy_set_header Host              $host;
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

`trust proxy` is enabled, so rate limits key off the real client IP from
`X-Forwarded-For` rather than the proxy's address.

### Monitoring

`GET /health` returns 200 with `{ db: "up" }`, or **503** when Mongo is
unreachable — point your load balancer or uptime check at it. Logs are single-line
JSON when `NODE_ENV=production`, ready for any log collector.
