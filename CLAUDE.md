# Apartment Hunter — agent context

Full plan and feature list: `docs/PLAN.md`. Implement ONE feature (e.g. F0.1) per task, in order. A feature is done only when its acceptance checks pass. Don't change working code outside the feature's scope.

## What this is
An app (open sign-up since 2026-11-27; every row keeps `user_id`) that watches German rental portals (ImmoScout24, Immowelt, Immonet, Kleinanzeigen, WG-Gesucht), matches new listings against saved searches + a free-text description, notifies inside the app only (bell with unread count; no Telegram/web push/e-mail, owner's decision 2026-11-18), and applies with a generated German message and the owner's PDF documents. Built and tested locally first; deployed to a VPS with Docker Compose at the end. Keep `user_id` on all tables so multi-user can come later.

## Stack
- pnpm monorepo: `apps/web` (Angular 19+, Angular Material, dark theme, teal #1ca698, 16px radius), `apps/api` (NestJS), `apps/worker` (Node + Playwright + pg-boss), `libs/shared` (types).
- PostgreSQL 16 + Prisma. pg-boss for jobs/cron (no Redis).
- Claude API: Haiku for match scoring, Sonnet for German application messages. **Optional** (owner's decision, 2026-11-19): without `ANTHROPIC_API_KEY` everything must still work (passed matches notified unscored, template messages).
- Notifications: in-app only (`notifications` table + bell in the Angular toolbar). E-mail-alert ingest (F2.5) dropped, so Immowelt/Immonet are not covered for now.

## Ground rules (must follow)
- Never automate portal account creation. The owner creates accounts by hand; the app stores credentials/sessions encrypted.
- Never solve or bypass captchas or bot protection. On captcha/block page throw `PortalBlockedError`, pause the portal, notify the owner.
- Human pace: each search polled at its `check_interval` (default 4 min ± 60 s, never more often), max 1 concurrent request/job per portal, max 10 applications per hour.
- Never notify swap offers or short-term sublets (owner's decision, 2026-11-13).
- Auto-apply only when the search has `auto_apply`, the portal is `autoApplySupported`, and score ≥ `min_score`. Default mode is one-tap.
- PDFs and portal credentials: AES-256-GCM with `APP_ENCRYPTION_KEY`; never logged, never in API responses, never public links.
- Never commit `.env`, `uploads/`, `sessions/`, PDFs or any real credentials.

## Key invariants
- A listing is "new" only when `INSERT ... ON CONFLICT (portal, external_id)` actually inserts it.
- `unique(user_id, listing_id)` on applications; also skip listings whose `fingerprint` was already applied to.
- First crawl of a new search is a baseline: no notifications.
