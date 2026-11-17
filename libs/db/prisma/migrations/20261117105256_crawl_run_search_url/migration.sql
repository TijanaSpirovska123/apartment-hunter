-- AlterTable
ALTER TABLE "crawl_runs" ADD COLUMN     "search_url" TEXT;

-- CreateIndex
CREATE INDEX "crawl_runs_search_id_portal_search_url_started_at_idx" ON "crawl_runs"("search_id", "portal", "search_url", "started_at");
