-- F1.6: portal search URLs move from each search to the Portals page (one list per user and portal).

-- CreateTable
CREATE TABLE "portal_urls" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "portal" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portal_urls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "portal_urls_user_id_portal_url_key" ON "portal_urls"("user_id", "portal", "url");

-- AddForeignKey
ALTER TABLE "portal_urls" ADD CONSTRAINT "portal_urls_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keep every URL the owner already pasted into a search.
INSERT INTO "portal_urls" ("id", "user_id", "portal", "url")
SELECT gen_random_uuid(), s."user_id", p.key, u.url
FROM "searches" s
CROSS JOIN LATERAL jsonb_each(s."portal_search_urls") AS p(key, value)
CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(p.value) = 'array' THEN p.value ELSE '[]'::jsonb END) AS u(url)
WHERE btrim(u.url) <> ''
ON CONFLICT DO NOTHING;

-- Portals without any URL yet get the defaults (same list as DEFAULT_PORTAL_URLS in libs/shared/src/search.ts).
WITH defaults(portal, url) AS (
  VALUES
    ('immoscout24', 'https://www.immobilienscout24.de/Suche/radius/wohnung-mieten?geocoordinates=47.99591;7.85222;20.0'),
    ('kleinanzeigen', 'https://www.kleinanzeigen.de/s-wohnung-mieten/freiburg/c203l9364r20'),
    ('wggesucht', 'https://www.wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau.43.2.1.0.html'),
    ('immosuchmaschine', 'https://www.immosuchmaschine.de/k/freiburg-im-breisgau/wohnung-mieten'),
    ('immosuchmaschine', 'https://www.immosuchmaschine.de/k/emmendingen/wohnung-mieten'),
    ('immosuchmaschine', 'https://www.immosuchmaschine.de/k/breisgau-hochschwarzwald/wohnung-mieten')
)
INSERT INTO "portal_urls" ("id", "user_id", "portal", "url")
SELECT gen_random_uuid(), us."id", d.portal, d.url
FROM "users" us
CROSS JOIN defaults d
WHERE NOT EXISTS (SELECT 1 FROM "portal_urls" pu WHERE pu."user_id" = us."id" AND pu."portal" = d.portal)
ON CONFLICT DO NOTHING;

-- AlterTable
ALTER TABLE "searches" DROP COLUMN "portal_search_urls";

-- DropIndex / CreateIndex: the last-crawl and baseline lookups go by portal and URL now.
DROP INDEX "crawl_runs_search_id_portal_search_url_started_at_idx";
CREATE INDEX "crawl_runs_portal_search_url_started_at_idx" ON "crawl_runs"("portal", "search_url", "started_at");
