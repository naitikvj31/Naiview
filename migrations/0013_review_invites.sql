CREATE SCHEMA "invites";
--> statement-breakpoint
CREATE TABLE "invites"."batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"file_name" text NOT NULL,
	"rows_enc" text,
	"counts" jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "invite_batches_status_ck" CHECK ("invites"."batches"."status" in ('draft','sent'))
);
--> statement-breakpoint
CREATE TABLE "invites"."sends" (
	"email_hash" text NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invites"."stops" (
	"email_hash" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invites"."review_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"batch_id" uuid,
	"created_by" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"prev_code_hash" text,
	"email_hash" text,
	"email_enc" text,
	"first_name_enc" text,
	"test" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resends" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"opened_at" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	"used_review_id" uuid,
	"cancelled_by" text,
	"closed_at" timestamp with time zone,
	"scrubbed_at" timestamp with time zone,
	CONSTRAINT "review_links_code_hash_unique" UNIQUE("code_hash"),
	CONSTRAINT "review_links_prev_code_hash_unique" UNIQUE("prev_code_hash"),
	CONSTRAINT "review_links_status_ck" CHECK ("invites"."review_links"."status" in ('open','used','cancelled','ended')),
	CONSTRAINT "review_links_cancelled_by_ck" CHECK ("invites"."review_links"."cancelled_by" is null or "invites"."review_links"."cancelled_by" in ('business','customer'))
);
--> statement-breakpoint
CREATE INDEX "invite_batches_created_idx" ON "invites"."batches" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "invite_sends_email_idx" ON "invites"."sends" USING btree ("email_hash","at");--> statement-breakpoint
CREATE UNIQUE INDEX "review_links_one_open_uq" ON "invites"."review_links" USING btree ("listing_id","email_hash") WHERE "invites"."review_links"."status" = 'open' and not "invites"."review_links"."test";--> statement-breakpoint
CREATE INDEX "review_links_listing_idx" ON "invites"."review_links" USING btree ("listing_id","created_at");--> statement-breakpoint
CREATE INDEX "review_links_vendor_idx" ON "invites"."review_links" USING btree ("vendor_id","created_at");--> statement-breakpoint
CREATE INDEX "review_links_open_idx" ON "invites"."review_links" USING btree ("expires_at") WHERE "invites"."review_links"."status" = 'open';--> statement-breakpoint
CREATE INDEX "review_links_email_open_idx" ON "invites"."review_links" USING btree ("email_hash") WHERE "invites"."review_links"."status" = 'open';