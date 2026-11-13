-- F1.1: all tables from docs/PLAN.md. users.email is case-insensitive (citext).
CREATE EXTENSION IF NOT EXISTS citext;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "telegram_chat_id" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "applicant_profiles" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "display_name" TEXT,
    "household_size" INTEGER,
    "occupation" TEXT,
    "net_income_eur" INTEGER,
    "move_in_date" DATE,
    "pets" BOOLEAN NOT NULL DEFAULT false,
    "smoker" BOOLEAN NOT NULL DEFAULT false,
    "about_text" TEXT,
    "message_language" TEXT NOT NULL DEFAULT 'de',

    CONSTRAINT "applicant_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "applicant_members" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "role" TEXT NOT NULL,

    CONSTRAINT "applicant_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portal_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "portal" TEXT NOT NULL,
    "username" TEXT,
    "password_enc" BYTEA,
    "session_state_enc" BYTEA,
    "status" TEXT NOT NULL DEFAULT 'needs_login',
    "last_ok_at" TIMESTAMPTZ,

    CONSTRAINT "portal_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "searches" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "city" TEXT,
    "radius_km" INTEGER,
    "min_rooms" DECIMAL(4,1),
    "max_rooms" DECIMAL(4,1),
    "min_m2" INTEGER,
    "max_m2" INTEGER,
    "min_rent_eur" INTEGER,
    "max_rent_eur" INTEGER,
    "area_places" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "area_zips" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "description" TEXT,
    "portals" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "portal_search_urls" JSONB NOT NULL DEFAULT '{}',
    "check_interval" TEXT NOT NULL DEFAULT '4min',
    "auto_apply" BOOLEAN NOT NULL DEFAULT false,
    "min_score" INTEGER NOT NULL DEFAULT 70,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "searches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listings" (
    "id" UUID NOT NULL,
    "portal" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "address" TEXT,
    "zip" TEXT,
    "city" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "rooms" DECIMAL(4,1),
    "m2" DECIMAL(7,2),
    "cold_rent_eur" DECIMAL(10,2),
    "warm_rent_eur" DECIMAL(10,2),
    "deposit_eur" DECIMAL(10,2),
    "available_from" DATE,
    "landlord_type" TEXT,
    "description" TEXT,
    "image_urls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "raw" JSONB,
    "fingerprint" TEXT,
    "first_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "gone_at" TIMESTAMPTZ,

    CONSTRAINT "listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_matches" (
    "id" UUID NOT NULL,
    "search_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "score" INTEGER,
    "reasons" JSONB,
    "decision" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listing_matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "applications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "portal_account_id" UUID,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "message" TEXT,
    "document_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "error" TEXT,
    "screenshot_key" TEXT,
    "sent_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "match_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "sent_at" TIMESTAMPTZ,
    "opened_at" TIMESTAMPTZ,
    "action" TEXT,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crawl_runs" (
    "id" UUID NOT NULL,
    "portal" TEXT NOT NULL,
    "search_id" UUID,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ,
    "found" INTEGER NOT NULL DEFAULT 0,
    "new" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'running',
    "error" TEXT,

    CONSTRAINT "crawl_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "applicant_profiles_user_id_key" ON "applicant_profiles"("user_id");

-- CreateIndex
CREATE INDEX "applicant_members_profile_id_idx" ON "applicant_members"("profile_id");

-- CreateIndex
CREATE INDEX "documents_profile_id_idx" ON "documents"("profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "portal_accounts_user_id_portal_key" ON "portal_accounts"("user_id", "portal");

-- CreateIndex
CREATE INDEX "searches_user_id_idx" ON "searches"("user_id");

-- CreateIndex
CREATE INDEX "listings_fingerprint_idx" ON "listings"("fingerprint");

-- CreateIndex
CREATE INDEX "listings_zip_idx" ON "listings"("zip");

-- CreateIndex
CREATE UNIQUE INDEX "listings_portal_external_id_key" ON "listings"("portal", "external_id");

-- CreateIndex
CREATE INDEX "listing_matches_listing_id_idx" ON "listing_matches"("listing_id");

-- CreateIndex
CREATE UNIQUE INDEX "listing_matches_search_id_listing_id_key" ON "listing_matches"("search_id", "listing_id");

-- CreateIndex
CREATE INDEX "applications_listing_id_idx" ON "applications"("listing_id");

-- CreateIndex
CREATE UNIQUE INDEX "applications_user_id_listing_id_key" ON "applications"("user_id", "listing_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_idx" ON "notifications"("user_id");

-- CreateIndex
CREATE INDEX "notifications_match_id_idx" ON "notifications"("match_id");

-- CreateIndex
CREATE INDEX "crawl_runs_portal_started_at_idx" ON "crawl_runs"("portal", "started_at");

-- CreateIndex
CREATE INDEX "crawl_runs_search_id_idx" ON "crawl_runs"("search_id");

-- AddForeignKey
ALTER TABLE "applicant_profiles" ADD CONSTRAINT "applicant_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applicant_members" ADD CONSTRAINT "applicant_members_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "applicant_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "applicant_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_accounts" ADD CONSTRAINT "portal_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "searches" ADD CONSTRAINT "searches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_matches" ADD CONSTRAINT "listing_matches_search_id_fkey" FOREIGN KEY ("search_id") REFERENCES "searches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_matches" ADD CONSTRAINT "listing_matches_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_portal_account_id_fkey" FOREIGN KEY ("portal_account_id") REFERENCES "portal_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "listing_matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crawl_runs" ADD CONSTRAINT "crawl_runs_search_id_fkey" FOREIGN KEY ("search_id") REFERENCES "searches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

