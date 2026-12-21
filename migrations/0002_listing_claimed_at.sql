ALTER TABLE "catalog"."listings" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
-- Listings claimed before this column existed: use the day their business proved its domain.
UPDATE "catalog"."listings" AS l SET "claimed_at" = v."verified_at" FROM "vendors"."vendors" AS v WHERE l."vendor_id" = v."id" AND l."state" = 'claimed' AND l."claimed_at" IS NULL;
