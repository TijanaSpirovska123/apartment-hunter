# Connector report (F0.4)

Soak test from the owner's home connection, 2026-11-13, 14:36 – ~15:40 (stopped early by the owner; the plan
asked for 24 h). One portal at a time, every 5 min ± 30 s, the same search URLs as the spikes. Log:
`apps/worker/.spike/soak-2026-11-13-14-36.jsonl` (not committed: contains listing data).

| Portal | Runs | OK | Empty | Blocked | Errors | Success | New listings seen | Avg time | First block |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| immoscout24 | 12 | 12 | 0 | 0 | 0 | 100 % | 1 | 348 ms | — |
| kleinanzeigen | 12 | 12 | 0 | 0 | 0 | 100 % | 2 | 4567 ms | — |
| wggesucht | 12 | 12 | 0 | 0 | 0 | 100 % | 1 | 1578 ms | — |

Search URLs:

- ImmoScout24: radius 20 km around Freiburg (`/Suche/radius/wohnung-mieten?geocoordinates=47.99591;7.85222;20.0`), read through the mobile JSON API; 50 listings per page.
- Kleinanzeigen: Freiburg + 20 km (`/s-wohnung-mieten/freiburg/c203l9364r20`), Playwright; ~25 listings per page.
- WG-Gesucht: Freiburg flats (`/wohnungen-in-Freiburg-im-Breisgau.43.2.1.0.html`); 20 listings per page.

## Observations

- No captcha, block page or HTTP 401/403/429 on any of the three portals.
- About 4 new listings per hour across the three searches on a weekday afternoon. The 5-day cleanup (F2.6) keeps
  the database small at this rate.
- ImmoScout24's mobile API is fast (≈ 0.35 s). Kleinanzeigen's first runs took 12–18 s (browser start + page),
  later ~2 s.
- Immowelt answered HTTP 403 already in the F0.3 spike, so it was not part of the soak. Immonet has merged into Immowelt.

## Decision (go / no-go)

| Portal | Decision |
| --- | --- |
| ImmoScout24 | **Live** — mobile API, default check interval 4 min |
| Kleinanzeigen | **Live** — Playwright |
| WG-Gesucht | **Live** — one URL per town |
| Immowelt (incl. Immonet) | **E-mail-alert fallback** (F2.5): the owner sets up a saved-search e-mail alert on immowelt.de, the app reads the mailbox |

## Caveats

- One hour, not 24 h: blocks that appear only after many hours were not tested. F2.4 (pause + one Telegram alert on
  `PortalBlockedError`) and the `crawl_runs` table cover this once the scheduler runs continuously.
- Home connection only. Portals are stricter with VPS IPs: rerun `pnpm soak` from the VPS before going live there (Phase 5).
