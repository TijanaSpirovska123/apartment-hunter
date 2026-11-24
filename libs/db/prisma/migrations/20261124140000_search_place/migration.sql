-- F1.7: a search has a place and a radius; portal URLs are built from it.

-- AlterTable
ALTER TABLE "searches" ADD COLUMN "place_zip" TEXT,
ADD COLUMN "center_lat" DOUBLE PRECISION,
ADD COLUMN "center_lng" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "portal_locations" (
    "portal" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "location_id" INTEGER,
    "label" TEXT,
    "looked_up_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portal_locations_pkey" PRIMARY KEY ("portal","query")
);
