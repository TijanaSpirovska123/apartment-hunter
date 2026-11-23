-- DropIndex
DROP INDEX "notifications_match_id_idx";

-- DropIndex
DROP INDEX "notifications_user_id_idx";

-- AlterTable
ALTER TABLE "notifications" DROP COLUMN "opened_at",
DROP COLUMN "sent_at",
ADD COLUMN     "acted_at" TIMESTAMPTZ,
ADD COLUMN     "body" TEXT,
ADD COLUMN     "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'match',
ADD COLUMN     "read_at" TIMESTAMPTZ,
ADD COLUMN     "title" TEXT NOT NULL,
ALTER COLUMN "match_id" DROP NOT NULL,
ALTER COLUMN "channel" SET DEFAULT 'in_app';

-- CreateIndex
CREATE UNIQUE INDEX "notifications_match_id_key" ON "notifications"("match_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at");


-- Backfill: one unread notification per user and flat for matches already decided "notify" (F3.1/F3.2 ran
-- before the bell existed). A flat that matched two of the user's searches is notified once (earliest match).
INSERT INTO "notifications" ("id", "user_id", "kind", "title", "body", "match_id", "created_at")
SELECT DISTINCT ON (s."user_id", m."listing_id")
  gen_random_uuid(), s."user_id", 'match', l."title", m."reasons"->>'reason', m."id", m."created_at"
FROM "listing_matches" m
JOIN "searches" s ON s."id" = m."search_id"
JOIN "listings" l ON l."id" = m."listing_id"
WHERE m."decision" IN ('notify', 'auto_apply')
ORDER BY s."user_id", m."listing_id", m."created_at", m."id";
