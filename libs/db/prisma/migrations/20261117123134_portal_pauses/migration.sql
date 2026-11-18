-- CreateTable
CREATE TABLE "portal_pauses" (
    "portal" TEXT NOT NULL,
    "paused_until" TIMESTAMPTZ NOT NULL,
    "reason" TEXT NOT NULL,
    "blocked_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "alerted_at" TIMESTAMPTZ,

    CONSTRAINT "portal_pauses_pkey" PRIMARY KEY ("portal")
);
