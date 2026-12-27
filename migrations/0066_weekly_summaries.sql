CREATE TABLE "vendors"."weekly_digests" (
	"listing_id" uuid NOT NULL,
	"week_start" timestamp with time zone NOT NULL,
	CONSTRAINT "weekly_digests_listing_id_week_start_pk" PRIMARY KEY("listing_id","week_start")
);
--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "weekly_emails" boolean DEFAULT false NOT NULL;