# Apartment Hunter — Build Plan & Agent Feature List

_As of 2026-11-12_

## Summary

The app watches the German rental portals, matches new listings against your filters and free-text description, notifies you within minutes, and applies with a generated message and your PDF documents.

- **Watch** ImmoScout24, Immowelt, Immonet, Kleinanzeigen and WG-Gesucht for new listings every few minutes, and store every listing once in Postgres.
- **Match** each new listing against your structured filters plus the free-text description on your account, using an LLM for the free-text part.
- **Notify** you within minutes, **inside the app only**: a bell with an unread count and a list you mark read/unread. No Telegram, web push or e-mail (owner's decision, 2026-11-18).
- **Apply** with a generated, personalised German message and your PDF documents: one-tap "Apply" from the notification by default, fully automatic per portal only where it works and you turn it on.
- **Accounts** on each portal are created by you once, by hand. The app stores your login for that portal and reuses it.

**Scope for version 1:** one user (you). Everything is built and tested on your own computer first, and deployed to the VPS only at the end (Phase 5). Every table still keeps `user_id`, so more users can be added later without a rewrite.

There is no official API from any of these portals for tenants. ImmoScout24's official API serves agents' own listings, not search results. So every connector is unofficial and can break when a portal changes its site; treat that as normal maintenance, not an edge case.

## Can the app connect to the sites?

Reading listings works on all five portals; logging in with an account you made works; automatic applying is realistic on WG-Gesucht, possible but fragile on ImmoScout24, and not recommended on the rest.

| Portal | Read new listings | How | Log in with your account | Auto-apply | Notes |
| --- | --- | --- | --- | --- | --- |
| ImmoScout24 | Yes | The app's mobile JSON API, as Fredy does; the website itself blocks scrapers hard | Yes (browser session) | Possible, fragile | Biggest portal. Its own search alerts and app push are already instant — the bar to beat. |
| Immowelt / Immonet | Yes | Headless browser on the search page sorted by newest | Yes | Not recommended | Same company; often contact form only. |
| Kleinanzeigen | Yes | Headless browser; bot detection present | Yes | Not recommended | Private landlords; messages go through their chat. |
| WG-Gesucht | Yes | Plain HTTP or headless browser | Yes | **Yes** | Several open-source bots already log in and message landlords here. Mostly WGs and small flats. |
| Any portal (fallback) | Yes | Parse the portal's own alert e-mails via IMAP | Not needed | — | Most robust trigger: you create a saved search on the portal, the app reads the e-mail. **Dropped for now** (F2.5, owner's decision 2026-11-18): Immowelt/Immonet are not covered. |

Phase 0 is a spike that proves each connector from your own computer before anything else is built.

## Ground rules

The app acts as you, on your own accounts, at a human pace — it does not create accounts, solve captchas or dodge blocks.

- **No automatic account creation.** You register once per portal by hand; the app stores the credentials (encrypted) and reuses the login session.
- **Captcha = stop and hand over.** If a portal shows a captcha or a block page, the connector pauses that portal, marks it "needs attention" and notifies you. Logging in again by hand with the login helper (F1.5) clears it. No captcha-solving services.
- **Human pace.** Poll each saved search at its chosen interval (default every 4 minutes, never more often), with random jitter, one request at a time per portal, and at most a handful of applications per hour.
- **Terms of service.** All portals restrict automated access in their terms. Personal, low-volume use is a grey zone, not a guarantee: the realistic consequence is a blocked account or IP, so accept that a connector can be switched off.
- **Personal data.** The PDFs hold income, ID and SCHUFA data. Store them encrypted at rest, serve them only to the logged-in owner, never via public links, and add a delete-everything button. Never log document contents or portal passwords.
- **Only apply where you'd really move.** Auto-apply sends real messages to real landlords in your name. Every automatic application is logged, and all of them can be paused with one switch.

## How it works

The trigger is a database constraint, not a page comparison: a listing counts as new the first time its `(portal, external_id)` is inserted, and only then does anything downstream run.

```
Rental portals ──search pages / mobile API──▶ Crawler ──▶ Ingest (upsert on unique (portal, external_id))
      │                                          ▲                │
      └──alert e-mails (IMAP fallback)───────────┼────────────────┘
                                                 │                ▼
                              Scheduler (pg-boss cron, every 4 min ± 60 s)   New rows only → match job
                                                                  ▼
                 Applier ◀── You decide (Apply / Skip / auto) ◀── Notifier ◀── Matcher (SQL filters + Claude score)
```

Every step is a pg-boss job in Postgres, so a crash or restart loses nothing: jobs retry, and the unique keys stop retries from notifying or applying twice. The e-mail path feeds the same ingest, so a portal can switch between crawler and alert e-mails without any other change.

## Tech stack

One language end to end — TypeScript — because the hard part is browser automation, and Playwright is first-class in Node.

| Layer | Choice | Why |
| --- | --- | --- |
| Frontend | Angular 19+ with Angular Material, dark theme, teal #1ca698, 16 px radius | Notifications live in the app itself (bell). |
| API | NestJS (TypeScript) | Angular-style modules and DI; REST + auth + file upload out of the box. |
| Workers | Node + Playwright (Chromium), separate process/container from the API | Crawlers and the applier crash or hang sometimes; they must not take the API down. |
| Job queue / scheduler | pg-boss on Postgres | Cron, retries, rate limits and per-portal concurrency without adding Redis. |
| Database | PostgreSQL 16 + Prisma | One DB for users, listings, matches, applications and the queue. |
| LLM | Claude API: Haiku for matching, Sonnet for writing the German application message | Cheap per listing; good German. |
| Notifications | In-app only: `notifications` rows shown under a bell in the toolbar | Owner's decision (2026-11-18): everything about the account, searches and flats stays in the app; no Telegram, web push or e-mail. |
| Files | Encrypted folder (or S3-compatible bucket), AES-256-GCM per file | PDFs never leave the server except into an application you approved. |
| Deploy | Docker Compose + Caddy (automatic HTTPS) | Simple on one VPS. |

## Postgres schema

```sql
-- people and their application profile
users (id uuid pk, email citext unique, password_hash, telegram_chat_id, created_at)
sessions (id text pk,                                      -- sha256 of the random cookie token (F1.2)
  user_id fk, created_at, expires_at)
applicant_profiles (id uuid pk, user_id fk, display_name, household_size, occupation,
  net_income_eur int, move_in_date date, pets bool, smoker bool,
  about_text text,              -- the free text you write about yourselves
  message_language text default 'de')
applicant_members (id, profile_id fk, full_name, role)   -- you + partner
documents (id uuid pk, profile_id fk, kind text,           -- schufa | income | id | self_disclosure | cv | other
  filename, mime, size_bytes, storage_key, sha256, created_at)

-- portal logins (you create the accounts by hand)
portal_accounts (id uuid pk, user_id fk, portal text,      -- immoscout24 | immowelt | immonet | kleinanzeigen | wggesucht
  username, password_enc bytea, session_state_enc bytea,  -- Playwright storageState, encrypted
  status text,                                             -- ok | needs_login | blocked
  last_ok_at, unique(user_id, portal))
portal_urls (id uuid pk, user_id fk, portal text, url,     -- F1.6: optional extra search URLs, read for every search ticking the portal
  created_at, unique(user_id, portal, url))
portal_locations (portal, query, location_id, label,      -- F1.7: Kleinanzeigen's location id per town, looked up once
  looked_up_at, pk(portal, query))

-- what you are looking for
searches (id uuid pk, user_id fk, name, active bool,
  city, place_zip, center_lat, center_lng, radius_km,       -- F1.7: the place (any German town) and radius the portal URLs are built from
  min_rooms numeric, max_rooms numeric, min_m2 int, max_m2 int,
  min_rent_eur int, max_rent_eur int,                      -- compared with warm rent, or cold rent when warm is unknown
  area_places text[],                                      -- towns in the area: Freiburg, Denzlingen, Waldkirch, Emmendingen ...
  area_zips text[],                                        -- their postcodes: 79098–79117, 79211, 79183, 79312 ...
  description text,                                        -- free text: "balcony, quiet, near S-Bahn ..."
  portals text[],
  check_interval text default '4min',                      -- 4min | hourly | daily (owner picks in the UI)
  auto_apply bool default false, min_score int default 70, created_at)

-- what the crawlers found
listings (id uuid pk, portal text, external_id text, url,
  title, address, zip, city, lat, lng, rooms numeric, m2 numeric,
  cold_rent_eur, warm_rent_eur, deposit_eur, available_from date,
  landlord_type text, description text, image_urls text[], raw jsonb,
  fingerprint text,                                        -- normalised street + zip + m2 + warm rent
  first_seen_at timestamptz default now(), last_seen_at, gone_at,
  unique(portal, external_id))

listing_matches (id, search_id fk, listing_id fk, score int, reasons jsonb,
  decision text,                                           -- notify | skip | auto_apply
  created_at, unique(search_id, listing_id))

applications (id uuid pk, user_id fk, listing_id fk, portal_account_id fk,
  mode text,                                               -- manual | one_tap | auto
  status text,                                             -- draft | queued | sending | sent | failed | needs_user
  message text, document_ids uuid[], error text, screenshot_key,
  sent_at, created_at, unique(user_id, listing_id))

notifications (id, user_id fk, match_id fk, channel text, sent_at, opened_at, action text)
                                                           -- F3.3 reshapes it for the in-app bell: kind, match_id optional, read_at
crawl_runs (id, portal, search_id, started_at, finished_at, found int, new int, status, error)
```

`unique(user_id, listing_id)` stops a retrying worker from applying twice. The same flat on two portals gets two listing rows, so skip any match whose `fingerprint` you already applied to.

## Matching and notifications

1. **Hard filters (SQL, no cost).** City/radius, min rooms, min m², max warm rent, available-from. A listing that fails is stored but never notified.
2. **Description score (LLM).** Send the listing's title, facts and text plus the search `description` to Claude Haiku with fixed JSON output: `{score 0–100, must_haves_met[], deal_breakers_hit[], one_line_reason}`.
3. **Decision.** `score < min_score` → skip. `score ≥ min_score` → notify. `score ≥ min_score` and `auto_apply` on and the portal supports it → queue an application, then notify that it was sent.
4. **Notification.** An unread entry under the bell in the app with photo, rent, m², rooms, the one-line reason and buttons **Apply**, **Open**, **Skip**. Target: under 5 minutes from the listing going live.
5. **Learn.** Store every Skip/Apply; later use them as few-shot examples in the scoring prompt.

## Applying with the PDFs

Every application is a per-portal Playwright script that fills the portal's own contact form in the logged-in session.

- **Manual** — notification only.
- **One-tap (default)** — the app drafts the message; you tap Apply, it sends.
- **Auto** — sends without asking when the score clears the bar. Only on portals marked `autoApplySupported` (WG-Gesucht only; ImmoScout24 is sent by hand, see F4.4).

The message: Claude Sonnet writes a short, polite German message from `about_text`, household, income, move-in date and the listing (asks for a viewing, mentions documents are ready). Template fallback if the LLM call fails.

The documents: attach the selected PDFs where the form accepts attachments; otherwise the message says documents are ready on request. Never put public download links to documents in messages.

Every send records final message, documents used, confirmation screenshot, or error + screenshot. Captcha / login wall / changed form → status `needs_user` and a notification, no blind retries.

## Deployment (Phase 5, at the end)

- `docker compose up -d` runs `caddy`, `web`, `api`, `worker`, `postgres`.
- At least 2 vCPU and 4 GB RAM (headless Chromium).
- Secrets only in `.env` on the server: DB password, `APP_ENCRYPTION_KEY` (32 bytes), Anthropic API key.
- Domain + Caddy for HTTPS (the session cookie is `secure`).
- Nightly `pg_dump` + encrypted documents, copied off-server, 14 days.
- Portals are stricter with VPS IPs than home connections: rerun the connector test from the VPS before enabling auto-apply.
- `/health` page with each portal's last successful crawl; an in-app alert (bell) after 30 min of silence.

## Feature list

One feature per prompt, in order. A feature is done only when its acceptance checks pass.

### Phase 0 — Prove the connectors (go / no-go)

- [x] **F0.1 Scaffold.** pnpm monorepo: `apps/web` (Angular), `apps/api` (NestJS), `apps/worker` (Node + Playwright + pg-boss), `libs/shared` (types). `docker-compose.dev.yml` with Postgres 16. `.gitignore` excludes `.env`, `uploads/`, `sessions/`, `*.pdf`.
  - `pnpm dev` starts all three; `pnpm lint` and `pnpm test` pass.
- [x] **F0.2 Connector interface.** In `libs/shared`: `PortalConnector { portal; search(params): Promise<NormalizedListing[]>; login?(account); apply?(listing, application) }` and a `NormalizedListing` type matching the `listings` table.
  - Unit tests cover normalising rent strings ("1.150 €"), m² and rooms ("3,5").
- [x] **F0.3 Read connectors.** ImmoScout24 (mobile JSON API), Immowelt, Immonet, Kleinanzeigen (Playwright), WG-Gesucht. CLI `pnpm spike <portal> <searchUrl>` prints the 20 newest listings as JSON.
  - Each returns ≥ 1 listing for a Freiburg search with external_id, url, title, rent, m², rooms.
  - Captcha or block page → throws `PortalBlockedError` instead of returning nothing.
  - **Status 2026-11-13 (live spikes from home):** Kleinanzeigen ✅ 20 listings (Freiburg + 20 km); WG-Gesucht ✅ 20 listings (Freiburg = city `43`; one URL per town); ImmoScout24 ✅ 20 listings for both a region URL and a radius URL (Freiburg + 20 km incl. Denzlingen, Emmendingen; the API needs literal `;` in `geocoordinates`); Immowelt 🚫 HTTP 403 → `PortalBlockedError` as designed, candidate for the e-mail fallback (F2.5); Immonet has merged into Immowelt, so it is covered by Immowelt.
- [x] **F0.4 Local soak test.** Run the spike on your own computer every 5 min for 24 h; write `docs/connector-report.md`: portal, success rate, blocks seen.
  - Decision recorded: which portals go live, which use the e-mail-alert fallback.
  - **Done 2026-11-13** ([connector-report.md](connector-report.md)): 1 h soak, 36/36 runs OK, no blocks. Live: ImmoScout24, Kleinanzeigen, WG-Gesucht. Immowelt (incl. Immonet): e-mail-alert fallback (F2.5).

### Phase 1 — Account, profile, searches

- [x] **F1.1 Schema.** Prisma schema + migration for all tables above.
  - `prisma migrate deploy` runs clean on an empty DB; seed creates one demo user.
- [x] **F1.2 Auth.** One owner account for now: e-mail + password (argon2id), sign-up closed after the first user, session in an httpOnly secure cookie, login/logout pages in Angular Material dark theme.
  - Unauthenticated calls to any `/api` route except auth return 401.
  - Built with argon2id from Node's own `crypto` (no native package), a `sessions` table (cookie `ah_session`, 30 days, only the token's SHA-256 stored), `@nestjs/throttler` (10 sign-in/up attempts per 15 min) and Zod body validation. `/api/health` stays public (no private data). e2e tests run on a per-run throwaway database.
- [x] **F1.3 Profile and documents.** Edit applicant profile and members; upload PDFs (max 10 MB, `application/pdf` only), encrypted with AES-256-GCM using `APP_ENCRYPTION_KEY`; list, download, delete.
  - File on disk is not readable as a PDF; download returns original bytes (sha256 matches).
  - Files: `uploads/<uuid>.bin` = `AHE1` | IV | GCM tag | ciphertext; PDF checked by MIME type **and** `%PDF-` header; 413 over 10 MB, 415 for non-PDF; API never returns storage key or hash; download is `Cache-Control: no-store`. Back up `APP_ENCRYPTION_KEY` outside the repo.
- [x] **F1.4 Searches.** CRUD: hard filters, free-text description, portals, optional portal search URLs, auto-apply toggle, min score.
  - **Check interval** per search, chosen in the UI: every ~4 min (default), hourly, or daily. A new flat is notified after the run that finds it.
  - The owner sets everything in the UI: **towns** (pick Freiburg, Denzlingen, Waldkirch, Emmendingen, …; postcodes filled in), **rent from–to**, **rooms from–to**, **m² from–to**. Each bound optional.
  - A search covers an **area**, not one city: e.g. Freiburg + Denzlingen, Waldkirch, Emmendingen. Stored as `area_places` + `area_zips`.
  - **Several search URLs per portal**: a radius ("Umkreis") URL where the portal has one (ImmoScout24, Kleinanzeigen `…r20`, Immowelt/Immonet), otherwise one URL per town (WG-Gesucht). The scheduler (F2.1) crawls each URL.
  - Form validation; list shows each search's last crawl time and match count.
  - Built: `/api/searches` (list, get, create, PUT, `PATCH :id/active` to pause/resume, delete), always scoped to the signed-in user (another user's search → 404). Zod checks each from ≤ to, rooms in 0.5 steps, 5-digit postcodes, ≥ 1 portal, and that every URL is on its portal's site and belongs to a selected portal. Match count = matches with decision `notify` or `auto_apply`. Angular pages `/searches` and `/searches/new` / `/searches/:id`; the town list (Freiburg + 20 nearby towns) fills postcodes, which stay editable. Immonet is not offered separately (merged into Immowelt). Search URLs stay optional; the list warns when a selected portal has none.
- [x] **F1.5 Portal accounts.** Save username/password per portal (encrypted). Helper `pnpm portal-login <portal>` opens a visible browser, you log in by hand, it saves the Playwright storageState to your account via the API.
  - Status `ok` / `needs_login` / `blocked`; passwords never in API responses or logs.
  - Built: `/api/portal-accounts` (list; `PUT :portal` username + optional password, empty keeps the stored one; `PUT :portal/session` storageState; `DELETE :portal/session`; `DELETE :portal`). Password and session are AES-256-GCM with `APP_ENCRYPTION_KEY` (same `AHE1` format as documents); responses only carry `hasPassword` / `hasSession`. Only the portal's own cookies/localStorage are kept (trackers dropped); a session without a portal cookie is refused. JSON body limit raised to 2 MB for sessions. Saving a session sets `ok` + `last_ok_at`; forgetting it sets `needs_login`; `blocked` is set by the worker (F2.4). CLI in `apps/worker/src/portal-login.ts` signs in to the app (kept for future multi-user), fills the saved **username** into the portal's login form (`login-prefill.ts`: waits for a visible password field, also in pop-ups and iframes; fills once, never overwrites, never submits); the owner types the password, since the API never returns it (owner's decision, 2026-11-16). Signs out of the app again when done, prints no secrets. Angular page `/portals` (Immonet not offered: merged into Immowelt).
- [ ] **F1.6 Portal URLs** (owner's decision, 2026-11-24). The portal search URLs move from each search to the Portals page, once per portal, with built-in defaults; a search only ticks portals, and its own area, rent, rooms and m² decide what is notified. **Changed by F1.7:** the Freiburg defaults are gone; the lists are optional extra URLs.
  - Built: table `portal_urls` (`user_id`, `portal`, `url`, unique per user, portal and URL; migration `portal_urls`): every URL already pasted into a search was kept, portals without any got the defaults, `searches.portal_search_urls` dropped. Defaults `DEFAULT_PORTAL_URLS` (`libs/shared/src/search.ts`, Freiburg region): ImmoScout24 20 km radius, Kleinanzeigen r20, WG-Gesucht Freiburg, immosuchmaschine.de Freiburg + district Emmendingen + district Breisgau-Hochschwarzwald (checked 2026-11-24: Denzlingen, Endingen … / Bad Krozingen, Breisach …); a new user gets them at sign-up. API `/api/portal-urls` (crawled portals only): list with defaults, `PUT :portal {urls}` (one list, ≤ 10, each on the portal's site, line breaks inside a URL removed, repeats dropped), `POST :portal/defaults` (adds the missing defaults, keeps the own ones). Worker: a crawl target is a portal URL that an active search of the same user ticks; crawled **once** however many searches use it, at the fastest of their intervals; every search is matched as before (F3.1). Crawl runs belong to the URL (`search_id` null); the baseline goes by portal + URL, and runs made by a search before F1.6 still count, so the switch started no baseline (checked on dev 2026-11-24). New floor: a URL is never crawled twice within 180 s, whatever queued the job (right after the switch, jobs queued under the old per-search keys ran next to the new ones once). Web: Portals page shows for each crawled portal a URL list (one per line, checked against the portal's site), Save URLs and "Add default URLs (n)"; immosuchmaschine.de has a card with URLs only (no login); Immowelt no list (never crawled). The search form has only the portal checkboxes, with "Read from n URL(s) on the Portals page" or a warning when there is none; the Searches list warns the same way.
  - Acceptance check (owner): Portals page shows your URLs; "Add default URLs" on immosuchmaschine.de adds the two districts; a search form has no URL fields; the worker log shows each URL crawled once (`[crawl] <portal> <url>: ok …`), no baseline for the old URLs, a baseline for the new district URLs.
- [x] **F1.7 Search anywhere** (owner's decision, 2026-11-24: "search whenever I want, not just fixed around Freiburg"; only sites with flats from the whole of Germany). A search has a **place** (a German town or postcode, anywhere) and a **radius**; the app builds every portal's search URL from it, and a flat further away than the radius is never notified.
  - Built: place data bundled in `libs/shared/data` (built by `node libs/shared/scripts/build-geo.mjs <raw-dir>`, sources in the script): GeoNames postcodes DE (CC BY 4.0; 18,390 postcode areas with town, district and centre, company and office postcodes dropped), WG-Gesucht's 574 German towns with flats from its sitemap (563 placed), immosuchmaschine.de's districts from its sitemap (411 of 425 mapped). Nothing is sent to an outside geocoder. `@apartment-hunter/shared/geo`: `searchPlaces`, `distanceKm`, `locateListing` (coordinates, else postcode centre, else town), URL builders: ImmoScout24 radius URL from the coordinates; Kleinanzeigen `/s-wohnung-mieten/<town>/c203l<id>r<km>` (radius rounded up to 5/10/20/30/50/100/150/200) with the location id looked up once per town on Kleinanzeigen itself (`/s-ort-empfehlungen.json`, the suggestions its search box uses; a crawl-queue job, so still one request at a time; cached in `portal_locations`, an unknown town asked again after a day; block page → portal paused); WG-Gesucht one page per WG-Gesucht town inside the radius (≤ 5, nearest first); immosuchmaschine.de one page per district the radius touches (≤ 8). Searches: columns `city`, `place_zip`, `center_lat`, `center_lng`, `radius_km` (migration `search_place`); API `place {zip, name, lat, lng}` + `radiusKm` (both or neither, Germany only, ≤ 200 km), `GET /api/places?q=` (postcode or town start), `POST /api/searches/preview-sources`. A search's "last crawl" is the newest crawl of the URLs it reads. Worker: targets = URLs built from each active search's place for its ticked portals + the owner's extra URLs (F1.6), each crawled once at the fastest interval. Area filter: within the radius of the place (unknown place passes, like any unknown value); towns or postcodes in the search narrow it further. Web: Place card (town or postcode with suggestions, radius 5–50 km, optional "only these towns / postcodes"); under each ticked portal the pages it will read, a warning when a portal has none within the radius, a note when Kleinanzeigen is looked up first; Searches list shows "Leipzig · 10 km". Freiburg defaults removed (F1.6 lists stay as optional extras; your old URLs are still there). Live check 2026-11-24, Leipzig 10 km: ImmoScout24 50, Kleinanzeigen 27 (lookup → 4233), WG-Gesucht 20 (Leipzig, Markkleeberg), immosuchmaschine.de 10 (Leipzig, Landkreis Leipzig, Nordsachsen).
  - Follow-up (owner's request, 2026-11-24, committed 2026-11-25): "only these towns / postcodes" are dropdowns instead of typed text. `townsWithin` (`libs/shared/src/geo/places.ts`); `GET /api/places/nearby?lat&lng&radiusKm` (towns with their postcodes inside the radius, nearest first); search form: towns multi-select with distance ("Denzlingen · 9 km"), postcodes multi-select (those of the chosen towns, or all in the radius; unticking a town drops its postcodes; older choices outside the radius stay listed as "outside the radius").
  - Acceptance check (owner): edit each search and pick its place and radius (older searches have none and read only the extra URLs); make a new search somewhere else (e.g. Leipzig, 10 km); the form lists the pages read; the worker log shows `[crawl] kleinanzeigen "Leipzig" is location …`, then baseline crawls of the new URLs, and later new flats inside the radius in the bell. **Passed 2026-11-25 (owner), with the towns / postcodes dropdowns.**

### Phase 2 — New-listing trigger

- [x] **F2.1 Scheduler.** pg-boss cron: one `crawl` job per active search × portal URL at the search's `check_interval` (4 min ± 60 s, hourly ± 5 min, daily ± 30 min); max 1 concurrent job per portal.
  - Pausing a search stops its jobs within one cycle.
  - Built (`apps/worker/src/scheduler/`): pg-boss (schema `pgboss`) runs `crawl-tick` every minute; it queues each due URL of every active search on its portal's queue `crawl-<portal>` (policy `stately`, singletonKey per search × portal × URL → at most one waiting crawl per URL), `startAfter` = last crawl start + base ± jitter; never-crawled or overdue URLs start within 60 s, spread at random. One worker per portal queue, concurrency 1, no retries (the next cycle is the retry). The crawl job re-reads the search and skips it when paused, deleted, or the portal/URL was removed. Only `CRAWL_PORTALS` (ImmoScout24, Kleinanzeigen, WG-Gesucht) are crawled; Immowelt/Immonet never (e-mail fallback). Each crawl writes a `crawl_runs` row (new column `search_url`, migration `crawl_run_search_url`) with status `ok` / `empty` / `blocked` / `error` and `found`; listings are not stored yet (F2.2). Verified live 2026-11-17: 3 URLs crawled one portal at a time, next runs 3–5 min later; pausing → the 3 queued crawls were skipped, nothing new queued.
  - Calmer pace (owner's decision, 2026-11-25, after Kleinanzeigen blocked the owner's IP range on login): new interval **every ~10 minutes** (10 min ± 2 min) in the search form, between 4 min and hourly; and a gap per portal across all its URLs and searches, crawls and town lookups together (`PORTAL_GAP_SECONDS`, `createPortalPacer` in `apps/worker/src/scheduler/timing.ts`): Kleinanzeigen at least **90 s** between two requests. A job that comes too early waits for the rest of the gap (the portal's queue runs one job at a time, so it holds the queue) and logs `[crawl] kleinanzeigen: waited N s (calm pace between requests)`. Kept in memory: after a worker restart the first request does not wait.
- [x] **F2.2 Ingest.** `INSERT … ON CONFLICT (portal, external_id) DO UPDATE SET last_seen_at = now() RETURNING id, (xmax = 0) AS inserted`; enqueue a `match` job per new row; write `crawl_runs`.
  - Same crawl twice → zero new matches the second time.
  - Built (`apps/worker/src/ingest/ingest.ts`): one batched upsert per crawl (duplicates inside a crawl removed first, `gone_at` reset on conflict), `fingerprint` from `makeFingerprint` (null when zip, m² or warm rent is missing, e.g. most WG-Gesucht cards). A `match` job `{ listingId, searchId, crawlRunId }` is queued per inserted row **in the same transaction** (pg-boss `fromPrisma(tx)`): if queuing fails, the listings roll back and stay "new". Queue `match`: 3 retries, unclaimed jobs dropped after 1 day (stale flats are not worth a notification). `crawl_runs.new` = inserted rows. The worker closes `running` runs left over from a stopped worker at start. DB tests: `pnpm --filter @apartment-hunter/worker test:db` (own throwaway database, like the API e2e tests).
- [x] **F2.3 Baseline.** First crawl of a new search records existing listings without notifying.
  - Built (`apps/worker/src/ingest/baseline.ts`): a crawl is a baseline when the same search has no successful (`ok`/`empty`) crawl of that portal URL in the last 24 h — so per URL (a town URL added later gets its own baseline) and again after a long pause (otherwise everything posted meanwhile, and after the 5-day cleanup older flats too, would arrive at once; a laptop off overnight stays inside the 24 h). Blocked/failed crawls don't end the baseline. A baseline crawl stores its listings but queues no `match` jobs; `crawl_runs.baseline` marks it (migration `crawl_run_baseline`). The owner's existing search: its first ingest runs (2026-11-17, before F2.3) were marked baseline and their 95 queued match jobs removed.
- [x] **F2.4 Blocks.** On `PortalBlockedError`: pause that portal 30 min, set account status, one owner alert (not one per job).
  - Built (`apps/worker/src/blocks/blocks.ts`, table `portal_pauses`, one row per blocked portal: the block is on our connection, not per user): a blocked crawl pauses the portal for 30 min and sets every saved account on it to `blocked`; the tick queues nothing for it before the pause ends, and crawls queued earlier skip themselves. One alert per **episode**: blocked again while paused or right after → pause extended, no new alert; an alert that failed to send is retried on the next block. The next successful crawl (`ok`/`empty`) ends the episode: pause removed, accounts back to `ok` (session saved) or `needs_login`. Alerts go through `OwnerNotifier`: an `[ALERT]` line in the worker log until F3.3, since then an entry in the bell. Ordinary errors (timeouts …) are not blocks.
- [ ] ~~**F2.5 E-mail-alert ingest (fallback).** IMAP poller on a dedicated mailbox; per-portal parsers feed the same ingest.~~
  - **Dropped for now (owner's decision, 2026-11-18):** no e-mail in the app. Immowelt/Immonet (HTTP 403 to the crawler) are therefore not covered; the app watches ImmoScout24, Kleinanzeigen and WG-Gesucht. Can be picked up again later without other changes (it feeds the same ingest).
- [x] **F2.6 Cleanup (owner's decision, 2026-11-13: keep 5 days).** Nightly pg-boss job:
  - Delete `crawl_runs` older than 5 days.
  - Delete listings whose `last_seen_at` is older than 5 days (gone from the portal or no longer among the newest), together with their skipped matches.
  - Never delete a listing that is still being seen (it would come back as "new" and notify twice), was notified, or has an application.
  - A flat that the landlord re-posts after 5 days may be notified again; that is accepted.
  - Built (`apps/worker/src/cleanup/cleanup.ts`): pg-boss queue `cleanup`, scheduled `30 3 * * *` Europe/Berlin, and run once at every worker start (pg-boss does not catch up on schedules missed while a laptop is off). One transaction: delete `crawl_runs` started more than 5 days ago, and listings with `last_seen_at` older than 5 days that have no application, no `notify`/`auto_apply` match and no notification on any match; their remaining (skipped) matches go by cascade. A search paused for over 5 days loses its old listings, and its next crawl is a baseline (F2.3), so nothing old is notified. Logs `[cleanup] removed N listing(s) …`. Verified 2026-11-18 on the dev worker: job ran at start, schedule stored.

### Phase 2b — More portals (owner's decision, 2026-11-24)

Add every rental site the app can reach without a block page; built before F4.4b (F4.4b since dropped). **Since F1.7 (owner's decision, 2026-11-24): only sites with flats from the whole of Germany whose search page can be built from a place and radius; sites for one town are dropped.** **Survey 2026-11-24** (headless, one visit per page, ≥ 8 s apart; the Freiburg results page was checked, not just the home page):

| Site | Result | Decision |
| --- | --- | --- |
| immosuchmaschine.de | ✅ Freiburg page `/k/freiburg-im-breisgau/wohnung-mieten`, sort "Aktuellste zuerst", 7 rentals; aggregates ohne-makler.net, wohnglück.de and others; `robots.txt` allows | **F2.7** |
| Familienheim Freiburg (cooperative) | ✅ `/wohnungen/vermietung/freiburg.php` + `umland.php`; offers published on the 1st and 15th for 3 days, apply by their form, members first; none right now | **F2.8** |
| Bauverein Breisgau (cooperative) | ✅ `/vermietung/nicht-mitglieder.php` (membership 930 € + 400 € fee needed); none right now; main allocation via Immomio | **F2.9** |
| ohne-makler.net | ✅ list page (3,319 private rentals in Germany); town pages with radius and newest-first sort (spike 2026-11-25) | **F2.10** |
| Vonovia | ✅ `/meine-stadt/wohnungen-in-freiburg` exists; its search `/zuhause-finden/immobilien` searches a radius around coordinates (spike 2026-11-25) | **F2.11** |
| 1a-immobilienmarkt.de | ✅ town pages `/suchen/<town>/wohnung-mieten.html`, newest first; no radius in the URL (spike 2026-11-25) | **F2.12** |
| immopool.de | ⚠️ old frameset site; searches need a server session id (spike 2026-11-25) | ~~F2.13~~ dropped |
| immobilien.de | 🚫 Cloudflare "Attention Required" (HTTP 403) on the second page | Not added (bot protection) |
| Freiburger Stadtbau | no listings: you register once as an applicant on wohneninfreiburg.de and they offer flats | Not added (register by hand) |
| Immowelt / Immonet | 🚫 HTTP 403 | Skipped for now, maybe later via F2.5 |
| wohnungsboerse.net / studenten-wg.de | forward to ImmoScout24 / HousingAnywhere (furnished short stays, excluded) | Not added |
| meinestadt.de, null-provision.de | connection errors | Not added |

Expect few extra flats: the big three (ImmoScout24, Kleinanzeigen, WG-Gesucht) carry most of Freiburg. Each feature: a `pnpm spike <portal> <searchUrl>` reads the current Freiburg rentals (or the site is dropped with a note); `robots.txt` allows the pages; connector + host + search-form option + crawl queue; listings feed the same ingest, matching, swap/sublet filter and bell. Applying: Copy & open / Mark as sent (F4.4) from day one; a form sender only in its own later feature, and only where the site shows no bot protection. Same human pace. The cooperatives publish rarely: an hourly check is enough.

- [x] **F2.7 immosuchmaschine.de** (aggregator; the listing link goes to the source site; `fingerprint` merges duplicates of portals we already watch).
  - Built (`apps/worker/src/connectors/immosuchmaschine.ts`, portal `immosuchmaschine`, crawl queue `crawl-immosuchmaschine`): headless read of the result page (default sort "Aktuellste zuerst"); cards `li.block_item[id^="item_"]`, skipping those marked "vergeben" (`inactive`); external id = the card's item number; the link is the source site (tracking `utm_*` parameters removed) or, for exposé-hosted cards, `immosuchmaschine.de/expose/<id>`; zip/town from "79104 Freiburg • Wohnung mieten" (a street when shown; districts like "79102 Wiehre" become the town, the area check goes by postcode first); "Miete / Monat" stored as cold rent; m², rooms, photo (lazy `data-src`, also fixed in the shared card reader), description plus features and "Quelle: <site>". `autoApplySupported = false`; applying is Copy & open (F4.4) on the flat's own site. Search form: option "immosuchmaschine.de", one URL per town; no card on the Portals page (no login). `robots.txt` allows `/k/…` (only `/merkliste` disallowed). Spike 2026-11-24: `pnpm spike immosuchmaschine "https://www.immosuchmaschine.de/k/freiburg-im-breisgau/wohnung-mieten"` → 7 listings in 1.6 s (ohne-makler.net ×3, wohnglück.de, immobilien.de, 1a-immobilienmarkt.de, regionalimmobilien24.de), all with zip, rooms, m², rent and photo; one is "befristet 6 Mon" and is excluded at ingest as short-term.
  - Acceptance check (owner): add the Freiburg URL to a search (immosuchmaschine.de, hourly is enough); the worker log shows a baseline crawl with ~7 listings and no notification; a later new flat that passes the filter appears in the bell, Apply offers "Copy & open on the flat's own site". **Passed 2026-11-24 (owner): baseline 12:05, 7 listings, 0 notified; later crawls ok.** Since F1.6 the URL is on the Portals page.
- [ ] ~~**F2.8 Familienheim Freiburg.**~~ Dropped (owner's decision, 2026-11-24): Freiburg only.
- [ ] ~~**F2.9 Bauverein Breisgau (non-member offers).**~~ Dropped (owner's decision, 2026-11-24): Freiburg only.
- [x] **F2.10 ohne-makler.net** (nationwide; page built from the search's place).
  - Built (`apps/worker/src/connectors/ohnemakler.ts`, portal `ohnemakler`, crawl queue `crawl-ohnemakler`): headless read of the town page `/immobilien/wohnung-mieten/<state>/<town>/?sort=date_desc&radius=<km>` (the site's radii 10/25/50/100; `sort` and `radius` work as URL parameters, the site's own search form goes through a session and `/immobilie/list/` is disallowed in `robots.txt`, town and exposé pages are allowed). Cards `a[data-om-id][data-om-type="RENT"]`, but only those before the "Ähnliche Angebote außerhalb Ihrer Filter" heading (`#similar-listings`; the farther flats the site adds when few match come after it as siblings). External id = `data-om-id` (letters and digits), link `/immobilie/<id>/`; zip and town from "06114 Halle (Giebichenstein)" (district kept in the address); the card price is the cold rent ("Kaltmiete (zzgl. NK)" on the exposé); m², rooms, photo; `landlordType = private` (the site only has private offers). `autoApplySupported = false`; applying is Copy & open (F4.4) on ohne-makler.net. URL from the search's place (`ohneMaklerUrls`, `libs/shared/src/geo/sources.ts`): the nearest ohne-makler town inside the radius, with the smallest site radius covering the whole search circle (search radius + distance to that town, a town centre within 3 km counts as the same spot), one URL per search; none when no town of the site lies inside the radius. Town data `libs/shared/data/om-towns.json` (10,038 towns with coordinates) built by `build-geo.mjs` from the site's sitemap (`sitemap-immobilien-search.xml?p=1…20`, 13,305 rental town pages; district pages such as `stuttgart-feuerbach` or `kreis-…` left out, the site ignores the radius on them; 129 not placed); the build script now rebuilds only the outputs whose raw file is present (GeoNames states are matched by state code). Search form: option "ohne-makler.net", Portals page: URL-only card (no login). Spike 2026-11-25: Leipzig 10 km → 20 listings shown in 5.2 s (the spike prints at most 20; the page holds up to 24); Freiburg 20 km (built URL `…/baden-wurttemberg/freiburg-breisgau/?sort=date_desc&radius=25`) → 12 listings (the site's own count), all with zip, rooms, m², rent and photo.
  - Acceptance check (owner): tick ohne-makler.net on a search; the form lists the page it reads; the worker log shows a baseline crawl `[crawl] ohnemakler …: ok` with no notification, later new flats inside the radius in the bell; Apply offers "Copy & open" on ohne-makler.net. **Passed 2026-11-25 (owner).**
- [ ] **F2.11 Vonovia** (nationwide landlord; `/meine-stadt/wohnungen-in-<town>` for the towns inside the radius).
  - Spike 2026-11-25 changed the approach: the 47 `/meine-stadt/` pages are text only; the search page `/zuhause-finden/immobilien?rentType=miete&immoType=wohnung&city=<town>&latitude=…&longitude=…&perimeter=<km>&orderBy=date_asc` does a radius search around the coordinates (slider 0–50 km; without coordinates it matches only the start of Vonovia's town name, "Freiburg im Breisgau" finds nothing). So one URL per search, built from its place (`vonoviaUrls`, `libs/shared/src/geo/sources.ts`, radius capped at 50 km). `robots.txt` allows the site (only the exposé PDF API is disallowed).
  - Built (`apps/worker/src/connectors/vonovia.ts`, portal `vonovia`, crawl queue `crawl-vonovia`): the page loads its flats from Vonovia's own `/api/real-estate/list` (15 per page, with a short-lived search token the page fetches itself); the connector opens the page in a headless browser like a visitor and reads those answers, it never calls the API itself (a bigger page size is refused with HTTP 406, so it is not tried). The "neuste zuerst" order (`date_asc`) comes back by property id, so it is not trusted: every result page is read by pressing the page's own "next" button, 2 s apart, at most 8 pages (120 flats); new flats are found by the ingest as everywhere. Per flat: `wrk_id` (external id), title, street, postcode, town ("Leipzig OT Gohlis-Nord" → Leipzig), coordinates, rooms, m², `preis` = cold rent (checked on an exposé: 588,48 € Kaltmiete, 882,48 € Warmmiete), photos without Vonovia's advert pictures (`CAMP-…`), link `/zuhause-finden/immobilien/<slug>`, `landlordType = commercial`; flats for sale skipped. Status 401/403/429 or a block page → `PortalBlockedError`; no list loaded → error (maintenance page named). `autoApplySupported = false`; applying is Copy & open (F4.4) on Vonovia's contact form. Search form: option "Vonovia"; Portals page: URL-only card (no login). Spike 2026-11-25: Leipzig 10 km → 57 flats (4 pages, 14 s; the site's own count 57), all with postcode, coordinates, rooms, m², rent and photo; Freiburg 20 km → 2 (Bad Krozingen, Breisach am Rhein).
  - Acceptance check (owner): tick Vonovia on a search (hourly is enough: Vonovia publishes few flats and each crawl reads every page); the form lists the page it reads; the worker log shows a baseline crawl `[crawl] vonovia …: ok` with no notification, later new flats inside the radius in the bell; Apply offers "Copy & open" on Vonovia.
- [ ] **F2.12 1a-immobilienmarkt.de** (nationwide; only if its result URL can be built from a place).
  - Spike 2026-11-25: every town the site knows has a page `/suchen/<town>/wohnung-mieten.html` (slug as `slugify`: "muenchen", "freiburg-im-breisgau"; an unknown town such as Denzlingen redirects to the home page) listing the town's flats plus "weitere … im Umkreis"; `?sort_type=newest` sorts newest first. A radius only exists in the search form, which posts to `*.cfm` pages that `robots.txt` disallows, so it is not used. Few flats: Leipzig 10, Markkleeberg 7, Freiburg 1 (immosuchmaschine.de already carries some of them).
  - Built (`apps/worker/src/connectors/immobilienmarkt1a.ts`, portal `immobilienmarkt1a`, crawl queue `crawl-immobilienmarkt1a`): one URL per search, the page of its town (`immobilienmarkt1aUrls`); headless read of the cards `div.tabelle` with an object id; external id from the exposé link `/expose/<id>.html`; title without the " - <town>" the site appends; address "Delitzscher Straße 140, 04129 Leipzig / Eutritzsch" → zip and town; m² and rooms from the data boxes; price as cold rent when labelled "Kaltmiete", as warm rent when "Warmmiete"/"Gesamtmiete"; the agent's name as "Anbieter: …" in the description; photo. A town the site does not know gives an empty crawl (the home page has no cards). `autoApplySupported = false`; applying is Copy & open (F4.4) on the exposé's contact form. Search form: option "1a-immobilienmarkt.de"; Portals page: URL-only card. Spike 2026-11-25: Leipzig → 10 listings in 1.8 s (the site's count), all with zip, rooms, m², cold rent and photo; Denzlingen → 0 (unknown town).
  - Acceptance check (owner): tick 1a-immobilienmarkt.de on a search in a bigger town (hourly is enough); the form lists the town page; the worker log shows a baseline crawl `[crawl] immobilienmarkt1a …: ok` with no notification, later new flats in the bell; Apply offers "Copy & open".
- [ ] ~~**F2.13 immopool.de**~~ Dropped (spike 2026-11-25, by the rule "only if its result URL can be built from a place"): the site is an old frameset (`/ASP/Start.asp`, `<meta name="robots" content="index, nofollow">`); its search `/ASP/immo/obj/immosel.asp` takes a town name or a postcode range (`plzvon`/`plzbis`) plus its own region codes (`GeoSL`), has no radius and no sort, and without a server session id (`LASID`) every search is sent to a session gate (`/ASP/Allg/ohneLASID.asp`). No stable result URL, so not added.

### Phase 3 — Matching and notifications

- [x] **F3.1 Hard filter** in SQL for each new listing against each active search.
  - **Never notify swap offers** ("Tausch", "Tauschwohnung", "biete … suche …"): flagged at ingest, excluded here for every search.
  - **Never notify short-term sublets** ("Zwischenmiete", "Untermiete", "befristet", "auf Zeit", or an end date within ~12 months): flagged at ingest, excluded the same way.
  - Area check by postcode (`zip` in `area_zips`), falling back to town name in `city`/`address` when the zip is missing. Not by distance: many listings have no coordinates.
  - Built: at ingest `classifyExclusion` (`apps/worker/src/ingest/exclusion.ts`) sets the new column `listings.exclusion` (migration `listing_exclusion`): `swap` (Tausch…, Wohnungstausch, "biete … suche …" in the title; not "Austausch"), `short_term` (Zwischenmiete, Untermiete, befristet but not "unbefristet"/"nicht befristet", auf Zeit, Ferienwohnung, Monteurzimmer, or a WG-Gesucht date range of ≤ 1 year), and `wanted` (someone looking for a flat, "Wohnung gesucht", mixed into Kleinanzeigen offers; "Nachmieter gesucht" is still an offer). The `match` worker (`apps/worker/src/matching/`) checks each new listing against **every** active search watching its portal (all users, not only the search whose crawl found it) with `hardFilter`, a pure, unit-tested function (deterministic, no LLM cost; kept in TypeScript instead of SQL so every failure has a readable reason): exclusion, rent (warm, else cold), rooms, m², area (postcode, else accent-insensitive town name). Unknown values pass. One `listing_matches` row per search: failed → `decision = 'skip'`, `reasons.hardFilter` = the reasons; passed → `decision` null, waiting for the score (F3.2). Idempotent on retry. Log: `[match] <portal> "<title>" → search "<name>": passes the hard filter | skipped (<reasons>)`. Dev data 2026-11-18: 160 listings backfilled (54 swap, 22 short-term, 2 wanted, all checked by hand); 42 new listings re-matched → 2 passed, 65 search × listing pairs skipped.
- [ ] **F3.2 LLM score.** Claude Haiku, JSON output; store in `listing_matches`; one retry, then fallback score 50.
  - **Optional, not needed before the deploy (owner's decision, 2026-11-25):** the hard filter (rent, rooms, m², area) is what the owner needs; the score check runs only if a key is added later.
  - 10 hand-labelled listings: your 3 favourites rank in the top 4. **Deferred until an API key is added** (`pnpm score-check`); the owner runs without AI for now.
  - Built (`apps/worker/src/matching/score.ts`, `matcher.ts`): `@anthropic-ai/sdk`, model `claude-haiku-5-5`, effort `low`, structured output via Zod (`score`, `must_haves_met`, `deal_breakers_hit`, `one_line_reason` in English). The prompt gives the listing facts and the search's limits and free-text wishes; unmentioned wishes count as unknown, contradicted ones as deal breakers; with no wishes it rates the offer's overall quality. Scored right after the hard filter in the same `match` job; SDK retries off, our own single retry, then score 50 (`reasons.fallback = true`). Score clamped to 0–100. Decision: `score ≥ min_score` → `notify`, else `skip` (`auto_apply` comes with F4.5). Reasons stored as `{ hardFilter: [], mustHavesMet, dealBreakersHit, reason, fallback }`. **AI scoring is optional (owner's decision, 2026-11-19):** without `ANTHROPIC_API_KEY` every match that passes the hard filter is `notify` with an empty score (`reasons.scored = false`); adding the key later switches scoring on, no code change. At worker start, matches left undecided by a stopped worker (last 24 h) are decided. Log: `[score] <portal> "<title>" → search "<name>": 78/100 (min 70) → NOTIFY: <reason>`. Acceptance check: `pnpm score-check "<search name>"` shows 10 recent listings, asks for your 3 favourites, scores them and prints PASS/FAIL (10 Haiku calls).
- [x] **F3.3 In-app notifications (bell).** **Passed 2026-11-25 (owner): bell speed is fine.** Owner's decision (2026-11-18): notifications only inside the app, for every portal; no Telegram, web push or e-mail.
  - Bell icon in the toolbar with the unread count (also in the browser tab title, e.g. "(3) Apartment Hunter"); refreshed every ~30 s while the app is open.
  - Clicking the bell opens the list, newest first: each flat match with photo, rent, m², rooms, town, portal and the one-line reason; buttons Open (the listing on the portal), Apply, Skip; presses update `notifications.action`.
  - Mark one as read / unread, and "mark all as read". Opening a notification marks it read.
  - App alerts go to the bell too: a portal blocked us (F2.4, replaces the `[ALERT]` log line), a portal works again, later an application needing you (`needs_user`).
  - Schema: `notifications` gets `kind` (`match` | `portal_blocked` | …), a title/text for alerts, optional `match_id`, `read_at`; `channel` becomes `in_app`. Always scoped to the signed-in user.
  - Under 5 min from `first_seen_at` to the unread entry, measured on 20 matches.
  - Built: table `notifications` reshaped (migration `in_app_notifications`): `kind`, `title`, `body`, optional unique `match_id`, `created_at`, `read_at`, `action`/`acted_at`, `channel = in_app`; the 4 flats already marked notify were backfilled as unread. Worker (`apps/worker/src/notify/owner.ts`): a match decided `notify` gets one bell entry right away in the same `match` job, **once per user and flat** (a flat matching two of your searches shows once); at worker start, notify matches of the last 24 h without an entry get one. Portal alerts (`DbOwnerNotifier`, replaces the `[ALERT]`-only log): "<portal> blocked us" once per block episode, and "<portal> works again" when an episode you were alerted about ends; they go to every user with an active search or a saved account on that portal. The nightly cleanup also deletes read alerts older than 5 days. API (`/api/notifications`): list (newest 100 + unread count), `unread-count`, `PATCH :id/read {read}`, `POST read-all`, `POST :id/action {open|apply|skip}` (marks read; flats only), all scoped to the signed-in user (404 otherwise). Web: bell with badge in the toolbar (polls every 30 s; count also in the tab title), page `/notifications` with photo, rent, m², rooms, town, portal, reason/score, search name; Open (portal in a new tab), Skip, Apply shown disabled until Phase 4; click marks read, toggle read/unread, "Mark all as read". Latency check: `notifications.created_at − listings.first_seen_at` over the next 20 flat notifications.
- [ ] ~~**F3.4 Web push and e-mail**, channel settings, quiet hours.~~ Dropped (owner's decision, 2026-11-18): notifications are in-app only.
- [x] **F3.5 Matches page.** List with score, reason, portal, status; filter by search; Apply / Skip.
  - Built: `GET /api/matches?searchId=&all=true` (`apps/api/src/matches/`): the newest 200 flats that one of the user's searches notified, **one row per flat**, with photo, rent, m², rooms, town, portal, best score, and every search of the user that checked it (passed / skipped, score, the one-line reason or the hard-filter reasons). Status: new, seen (bell entry read), opened, skipped, applied (an application exists), or filtered (no search notified it; listed only with `all=true`). Scoped to the user (another user's search id → 404). Web page `/matches` (toolbar link; the match count on the Searches page links to it filtered): search filter and "Show filtered-out flats" toggle, kept in the URL; Open (portal in a new tab) and Skip are recorded through the flat's bell entry, so the bell and this page agree; Apply shown disabled until Phase 4.

### Phase 4 — Applying

- [x] **F4.1 Message writer.** Claude Sonnet German message (≤ 1,200 chars); template fallback; editable before sending in one-tap mode.
  - **No AI for now (owner's decision, 2026-11-23):** the German template is the normal path; a Claude-written message can be added later behind `ANTHROPIC_API_KEY`, like the scoring (F3.2).
  - Built: `writeApplicationMessage` (`libs/shared/src/message.ts`, shared by api and the later appliers): greeting ("Guten Tag" for private landlords), the listing's title and town, name, household (size, other members with role), occupation, net household income, move-in date (or "flexibel"), non-smoker / no pets, the owner's about-text, the chosen documents by name (never links), request for a viewing, signature; ≤ 1,200 characters (the about-text is shortened first). API `/api/applications`: `POST draft {listingId}` (one per user and flat; only flats one of the user's searches checked; message from the template, all documents except "other" ticked), `GET :id`, `PUT :id {message, documentIds}`, `POST :id/regenerate {documentIds}`, `DELETE :id`; changes only while `draft` (409 otherwise); user-scoped. Web: Apply on the Matches page and in the bell opens a dialog with the editable message (character counter), document checkboxes, Reset to template, Discard, Save draft; Send stays disabled until F4.2/F4.3. Matches status `draft` ("Draft saved"); saving records Apply on the bell entry.
- [x] **F4.2 Applier framework.** `apply` jobs, per-portal concurrency 1, max 10 sends/hour, global kill switch, screenshots, `needs_user` on captcha/login wall/unknown form.
  - Built: Send (API `POST /api/applications/:id/send`) only saves the final text and documents and sets `queued` (the API never touches pg-boss); `POST :id/cancel` takes it back to draft while still queued. Worker (`apps/worker/src/apply/apply.ts`): `apply-tick` every minute claims queued applications oldest first → `sending` (`started_at`): nothing while the kill switch is on (`settings.applying_paused`, toggle on the Portals page, `GET/PUT /api/sending`), none on a portal paused after a block, one at a time per portal, at most 10 started per user per hour; each goes to the portal's `apply-<portal>` queue (one worker, concurrency 1, no retries). The send decrypts the login session, password and the chosen PDFs (helpers moved to `@apartment-hunter/db`), calls the portal's `connector.apply` (F4.3/F4.4), stores the screenshot encrypted under `uploads/screenshots/`, sets `sent` / `failed` / `needs_user` with the error, and puts the outcome in the bell. `needs_user`: portal without a sender yet, no saved login, captcha / block page / login wall (`PortalBlockedError`, also pauses the portal like a blocked crawl), or a send left `sending` for 15 min by a stopped worker (never re-sent blindly). Send is refused (422, reason shown in the dialog) for portals in no `APPLY_PORTALS` yet or without a saved login; `APPLY_PORTALS` is empty until F4.3.
- [ ] **F4.3 WG-Gesucht applier** (first portal allowed for auto mode).
  - **Not used for now (owner's decision, 2026-11-25):** the owner sends every application by hand (copy the message, send on the portal); the first real send is not needed before the deploy. The sender stays in place, off unless Send is pressed.
  - Built (`apps/worker/src/connectors/wggesucht-apply.ts`, `APPLY_PORTALS = ['wggesucht']`): opens `/nachricht-senden/<listing>.html` in a headless browser with the saved login (the page answers HTTP 404 even with the form, so the content decides), closes the informational "Wichtige Sicherheitstipps" dialog, fills `#message_input`, presses `button.create_new_conversation`, and counts it as sent when the page leaves `/nachricht-senden/` or shows the message in the thread; a validation error → `failed`; no confirmation → `needs_user` (check by hand, never re-sent). Deactivated listing ("Diese Anzeige ist deaktiviert") → `failed` with that reason. Logged-out page → `needs_user`, the account becomes `needs_login` and its session is cleared; captcha/block page → `PortalBlockedError` (portal paused); no form (listing offline, conversation exists) → `needs_user`. After each send the refreshed WG-Gesucht cookies (only those) are stored encrypted again, so the login lasts its ~30 days. **Text only:** attachments would upload the PDFs to the owner's WG-Gesucht file storage, and WG-Gesucht advises against sending personal documents up front; the message names the documents as ready on request. Dry run without sending: `pnpm apply-check "<listing URL>"` (verified 2026-11-23: form found, dialog closed, message filled, not sent). **Open: the first real send** (Apply → Send on a WG-Gesucht match, then check the WG-Gesucht inbox: exactly one message); tick F4.3 when it has worked. Session note: `pnpm portal-login wggesucht` must be done in its own browser window; a login with "Angemeldet bleiben" stores `login_token` / `X-Refresh-Token` valid 30 days.
- [x] **F4.4 ImmoScout24: Copy & open** (owner's decision, 2026-11-24; replaces the ImmoScout24 form sender). The ImmoScout24 website answers the app's headless browser with HTTP 401 "Ich bin kein Roboter" (checked 2026-11-24 on an exposé; crawling is unaffected, it uses the mobile API), and bot protection is never worked around, so the app does not send there.
  - Built: the application DTO gets `listingUrl` and `sendByHand` (portal not in `APPLY_PORTALS`); `sendBlockedReason` for those portals is `handSendReason()` (`libs/shared/src/applying.ts`), for ImmoScout24 "ImmoScout24 blocks automated browsers, so you send this one yourself …". API `POST /api/applications/:id/mark-sent {message, documentIds}`: only a draft (409), only on a hand-send portal (422 "Use Send" otherwise), user-scoped; saves the final text and documents, sets `sent`, `mode = manual`, `sent_at`; not counted in the 10 per hour (the app sent nothing), never queued. Apply dialog on those portals: **Copy & open on ImmoScout24** (copies the message and opens the listing in a new tab inside the click, then saves the edits) and **Mark as sent** instead of Send; a hand-sent application reads "Sent by you on ImmoScout24". Documents are named in the message; attach them on the portal yourself if its form allows it. Also covers Kleinanzeigen until F4.4b.
  - Acceptance check: on an ImmoScout24 match, Apply → Copy & open → paste and send on ImmoScout24 → Mark as sent; the Matches page shows the flat as applied, the dialog reads "Sent by you". **Passed 2026-11-24 (owner).**
- [ ] ~~**F4.4b Kleinanzeigen one-tap sender**~~ **Dropped (owner's decision, 2026-11-25):** Kleinanzeigen is sent by hand like ImmoScout24 (Copy & open, then Mark as sent; the reason text in the Apply dialog says so). Trigger: `pnpm portal-login kleinanzeigen` showed Kleinanzeigen's page "In deinem IP-Bereich kam es vor Kurzem mehrfach zu unsicheren Versuchen … zeitweilig von der Nutzung von Kleinanzeigen ausgeschlossen" (IP range blocked for a while); an automated sender from the same connection would only add to the risk. Crawling Kleinanzeigen was unaffected at the time (crawls `ok`). Original plan: (owner's decision, 2026-11-23; confirmed one-tap only 2026-11-24). One-tap only, never auto-apply (`autoApplySupported = false`): the message goes into the landlord chat only when the owner presses Send, through the same applier framework (saved login, max 10/hour, one at a time, captcha/block page → `PortalBlockedError`, portal paused). Text only, no PDFs. Accepted risk: Kleinanzeigen has bot detection, so a send could get the account flagged; human pauses between steps.
- [ ] **F4.5 Auto-apply policy.** Not used for now (owner sends by hand, no API key; 2026-11-25); its check is not needed before the deploy. Only if search `auto_apply`, portal `autoApplySupported`, score ≥ `min_score`, no prior application with the same fingerprint.
  - Built (`apps/worker/src/apply/auto-apply.ts`, called from the matcher right after a match is scored `notify`): `autoApplyBlocker` checks, first failing rule wins: the search has auto-apply on; the portal is in `APPLY_PORTALS` **and** its connector is `autoApplySupported` (today WG-Gesucht only; Kleinanzeigen, ImmoScout24 and the Phase 2b sites never); a real Claude score (none without `ANTHROPIC_API_KEY`, and not the fallback 50 after Claude failed); score ≥ `min_score`; no application for this flat yet; no application in `queued`/`sending`/`sent`/`needs_user` for a flat with the same `fingerprint` (the same flat on another portal); a saved portal login; a filled-in profile. When all hold, the application is created `mode = auto`, `status = queued` with the template message and the profile's documents except "other", and the match becomes `auto_apply`; the apply tick (F4.2) then sends it like a one-tap send (max 10/hour, one at a time per portal, kill switch, outcome in the bell). Otherwise the flat is notified as before, and for an auto-apply search the log says why: `[auto-apply] … not sent automatically: <reason>`. Two searches of the same user on one flat: `unique(user_id, listing_id)` keeps it to one application. The search form explains the rules under "Apply automatically". Tests: rule table (unit) and the whole path on the test database (queued with message and documents; low score, hand-send portal, no score, same fingerprint, missing login → only notified).
  - Acceptance check (owner, needs an API key and a WG-Gesucht login): a WG-Gesucht search with "Apply automatically" and min score e.g. 70; a new flat scoring ≥ 70 → the worker log shows `[auto-apply] … queued to send`, then the send, and the bell reports it; a flat below 70 or on another portal → only the bell entry.
- [ ] **F4.6 Applications page.** Message, documents, status, screenshot; retry for `failed`.
  - Built: API `GET /api/applications` (the user's applications, newest first, with the flat's photo, rent, town, the documents as they are now on the Profile page, `hasScreenshot`, start/queue/sent times); `GET /api/applications/:id/screenshot` (the send's screenshot decrypted to PNG, owner only, `Cache-Control: no-store`, never a public link); `POST /api/applications/:id/retry` (only `failed` → `queued` again with the same text and documents, checked like Send; `needs_user` is never repeated from here because the message may have arrived). Web: page **Applications** in the toolbar (`/applications`): each application with photo, rent, town, portal, status (Draft, Waiting to send, Sending, Sent, Failed, Needs you), mode (One-tap, Automatic, Sent by you), dates, the error, a hint for "Needs you", the message and documents (folded), the screenshot on demand (loaded through the signed-in API as a blob), Open flat, Edit / send for drafts (the Apply dialog), Send again for failed ones; filter All / Needs a look / Waiting / Sent / Drafts with counts. Tests: API e2e (list, other user sees nothing, screenshot bytes and headers, retry once) and web (list, retry, screenshot on demand, filter).
  - Acceptance check (owner): open Applications; your earlier hand-sent ImmoScout24 application shows as Sent · Sent by you with its message; after the first WG-Gesucht send (F4.3) its screenshot opens; a failed send can be sent again once. Since the owner sends by hand (2026-11-25), the screenshot and retry parts apply only if the app sender is used later.
- [ ] **F4.7 My message** (owner's request, 2026-11-25): the owner's own message, kept on the Profile page, to copy when applying by hand; optional AI help to fix mistakes or write it from notes in a chosen language.
  - Built: column `applicant_profiles.own_message` (migration `own_message`, ≤ 3,000 characters; the editor warns above 1,200 because portal forms cut longer messages). Placeholders `{title}` and `{town}` are filled per flat (`fillOwnMessage`, `startingMessage` in `libs/shared/src/message.ts`); when the own message is set, every new draft (Apply dialog, auto-apply, `apply-check`) starts from it instead of the template, and "Reset message" in the Apply dialog goes back to it. API: `ownMessage` on `GET/PUT /api/profile` (left out = kept, empty = cleared); `GET /api/message-assist` → `{available}`, `POST /api/message-assist {mode: correct|write, text, language: de|en|fr|it|es|pl|tr}` → `{text}`: Claude Sonnet (`claude-sonnet-5-5`, effort low, server-side refusal fallback), "correct" sends only the text (fixes spelling and grammar, keeps the wording, translates into the chosen language if needed), "write" sends the notes plus the profile facts (never documents or logins) and asks for a message with `{title}`/`{town}` and no invented facts; at most 30 per user per hour; without `ANTHROPIC_API_KEY` → 503 with the reason. Web: Profile card **My message**: text box with character count, Insert {title} / Insert {town}, Copy, Save message; AI help with language, **Fix my mistakes**, **Write from my notes**, Undo; without a key a note explains how to switch it on. Tests: shared (placeholders, template fallback), API e2e with a fake Claude (save/keep/clear, draft starts from it, prompts, 400/401, 503 without key), web (load/save, AI write + Undo, no-key note, length warning).
  - Acceptance check (owner): write your message on the Profile page with {title} and {town}, Save message; on a match press Apply: the dialog shows your message with the flat's title and town; Copy & open, paste on the portal. With a key (optional): Fix my mistakes on a text with errors, Write from my notes on rough notes in another language.

### Phase 5 — Production (VPS)

- [ ] **F5.1 Deploy and VPS check.** `docker-compose.prod.yml` with Caddy and the five containers, healthchecks, restart policies, `.env.example`; rerun the F0.4 connector test from the VPS for 24 h before enabling auto-apply.
- [ ] **F5.2 Backups** (nightly `pg_dump` + documents, 14 days, off-server) and a tested restore script.
- [ ] **F5.3 Health page** + 30-minute silence alert.
- [ ] **F5.4 Delete my data** button.

## Sources

- Fredy: https://github.com/orangecoding/fredy
- flathunter: https://github.com/flathunters/flathunter
- pg-boss: https://github.com/timgit/pg-boss
- ImmoScout24 consumer terms: https://www.immobilienscout24.de/agb/verbraucher-agb.html
