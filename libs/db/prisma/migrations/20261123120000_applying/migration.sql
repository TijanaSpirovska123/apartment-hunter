-- AlterTable
ALTER TABLE "applications" ADD COLUMN     "queued_at" TIMESTAMPTZ,
ADD COLUMN     "started_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "applications_status_idx" ON "applications"("status");

