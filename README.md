# Apartment Hunter

Watches German rental portals, matches new listings against saved searches, notifies and applies.
Full plan: [docs/PLAN.md](docs/PLAN.md).

## Layout

| Path | What |
| --- | --- |
| `apps/web` | Angular 22 + Angular Material (dark, teal `#1ca698`, 16px radius) — http://localhost:4280 |
| `apps/api` | NestJS 12 (ESM) — http://localhost:3000/api, proxied from the web app at `/api` |
| `apps/worker` | Node + Playwright + pg-boss: crawl scheduler (F2.1) for every active search, stores listings and queues a `match` job per new one (F2.2), pauses a blocked portal for 30 min (F2.4), checks each new listing against every active search's hard filters and skips swap offers, short-term lets and wanted ads (F3.1), marks the rest "notify", scored by Claude Haiku against the search's wishes only when `ANTHROPIC_API_KEY` is set (F3.2, optional), puts each notified flat and each portal alert in the in-app bell (F3.3), sends queued applications (F4.2: max 10/hour, one at a time per portal, kill switch on the Portals page), nightly cleanup of data older than 5 days (F2.6); `[scheduler]` / `[crawl]` / `[match]` / `[score]` / `[notify]` / `[apply]` / `[blocks]` / `[ALERT]` / `[cleanup]` lines in the `pnpm dev` log |
| `libs/shared` | `@apartment-hunter/shared` — TypeScript types used by api and worker |
| `libs/db` | `@apartment-hunter/db` — Prisma 7 schema, migrations, seed and `createPrismaClient()` for api and worker |

## Prerequisites

- Node.js ≥ 22.22 (Angular 22 requirement)
- pnpm (`npm install -g pnpm`)
- Docker (for Postgres)

## Setup

```sh
pnpm install
cp .env.example .env                 # never commit .env
# set APP_ENCRYPTION_KEY in .env (command in .env.example) and back it up: without it uploaded PDFs cannot be decrypted
pnpm db:up                           # Postgres 16 on localhost:5432 (docker-compose.dev.yml)
pnpm db:migrate                      # apply migrations (prisma migrate deploy)
pnpm db:seed                         # one demo user (cannot log in)
pnpm --filter @apartment-hunter/worker exec playwright install chromium   # only needed from F0.3 on
```

## Scripts (from the repo root)

| Command | Does |
| --- | --- |
| `pnpm dev` | Builds `libs/shared`, then runs web, api, worker and a shared-lib watcher together |
| `pnpm lint` | oxlint in every package |
| `pnpm test` | Vitest in every package (Angular via `ng test`) |
| `pnpm build` | Production build of every package |
| `pnpm db:up` / `pnpm db:down` | Start / stop the dev database (data stays in the `apartment-hunter-pgdata` volume) |
| `pnpm db:migrate` | Apply pending migrations (`prisma migrate deploy`) |
| `pnpm db:migrate:dev --name <change>` | After editing `libs/db/prisma/schema.prisma`: create and apply a new migration |
| `pnpm db:seed` | Create the demo user (idempotent) |
| `pnpm --filter @apartment-hunter/worker test:db` | Worker database tests (ingest, baseline, blocks, cleanup, matcher, scoring, notifications, applier; needs `pnpm db:up`), on a per-run `apartment_hunter_test_<time>` database dropped afterwards |
| `pnpm --filter @apartment-hunter/api test:e2e` | API end-to-end tests (needs `pnpm db:up`); each run creates its own `apartment_hunter_test_<time>` database and drops it afterwards |
| `pnpm db:generate` | Regenerate the Prisma client (the root `dev`, `lint` and `test` do this) |
| `pnpm spike <portal> "<searchUrl>" [--debug] [--raw]` | F0.3 connector spike: prints the 20 newest listings as JSON. `--debug` saves page HTML + screenshot to `.spike/`. Exit codes: 0 ok, 1 error, 2 blocked (captcha/block page), 3 no listings |
| `pnpm soak [--hours 24]` | F0.4 soak test: every spike URL every 5 min ± 30 s, one portal at a time; log in `apps/worker/.spike/soak-*.jsonl`. Blocked portal → paused 60 min, dropped after 3 blocks |
| `pnpm soak --report <file>` | Summarise a soak log as a markdown table (success rate, blocks, new listings) |
| `pnpm portal-login <portal>` | F1.5: needs `pnpm dev` running. Asks for your app e-mail + password (hidden), opens a visible browser on the portal and fills in the username saved on the Portals page; you type the password and log in by hand (captchas too), press Enter, and the portal's cookies are stored encrypted for your account. Set `AH_EMAIL` to skip the e-mail prompt, `--api=<url>` or `API_URL` for another API |
| `pnpm apply-check "<WG-Gesucht listing URL>"` | F4.3 dry run: opens the listing's WG-Gesucht message form with your saved login, fills in your template message and saves screenshots to `apps/worker/.spike/`. **Never presses Senden.** Needs `pnpm portal-login wggesucht` first |
| `pnpm score-check "<search name>"` | F3.2 acceptance check: shows 10 recent listings for the search, asks for your 3 favourites, scores all 10 with Claude Haiku and prints PASS when the favourites rank in the top 4. Needs `ANTHROPIC_API_KEY` in `.env`; changes nothing in the database |

### Spike search URLs

Set up the search on the portal's website (city, price, rooms, **sorted by newest**), then paste the URL in quotes. Portals: `immoscout24` (website URL from `/Suche/...`, read through the mobile API), `immowelt`, `immonet`, `kleinanzeigen`, `wggesucht`.

## Notes

- The api, worker and shared packages are ESM: relative imports end in `.js`.
- `libs/shared` is consumed from its `dist/` build; the root `dev`, `lint` and `test` scripts build it first.
- Never commit `.env`, `uploads/`, `sessions/`, PDFs or credentials (see `.gitignore` and `CLAUDE.md`).
