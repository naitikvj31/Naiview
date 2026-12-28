CREATE TABLE "catalog"."listing_logos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"asked_by" uuid,
	"status" text DEFAULT 'waiting' NOT NULL,
	"file" text NOT NULL,
	"content_type" text NOT NULL,
	"side" smallint NOT NULL,
	"size" integer NOT NULL,
	"store_key" text,
	"key_box" text,
	"created_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"answer" text,
	CONSTRAINT "listing_logos_store_key_unique" UNIQUE("store_key"),
	CONSTRAINT "listing_logos_status_ck" CHECK ("catalog"."listing_logos"."status" in ('waiting','live','refused','taken_down')),
	CONSTRAINT "listing_logos_type_ck" CHECK ("catalog"."listing_logos"."content_type" in ('image/png','image/jpeg','image/webp')),
	CONSTRAINT "listing_logos_decided_ck" CHECK (("catalog"."listing_logos"."status" = 'waiting') = ("catalog"."listing_logos"."decided_by" is null)),
	CONSTRAINT "listing_logos_file_ck" CHECK (("catalog"."listing_logos"."status" in ('waiting','live')) = ("catalog"."listing_logos"."store_key" is not null) and ("catalog"."listing_logos"."store_key" is null) = ("catalog"."listing_logos"."key_box" is null))
);
--> statement-breakpoint
ALTER TABLE "catalog"."listings" ADD COLUMN "logo" text;--> statement-breakpoint
CREATE UNIQUE INDEX "listing_logos_waiting_ux" ON "catalog"."listing_logos" USING btree ("listing_id") WHERE "catalog"."listing_logos"."status" = 'waiting';--> statement-breakpoint
CREATE UNIQUE INDEX "listing_logos_live_ux" ON "catalog"."listing_logos" USING btree ("listing_id") WHERE "catalog"."listing_logos"."status" = 'live';--> statement-breakpoint
CREATE INDEX "listing_logos_listing_idx" ON "catalog"."listing_logos" USING btree ("listing_id","created_at");--> statement-breakpoint
CREATE INDEX "listing_logos_file_idx" ON "catalog"."listing_logos" USING btree ("file") WHERE "catalog"."listing_logos"."status" = 'live';--> statement-breakpoint
CREATE INDEX "listing_logos_asker_idx" ON "catalog"."listing_logos" USING btree ("asked_by");--> statement-breakpoint
ALTER TABLE "catalog"."listings" ADD CONSTRAINT "listings_logo_ck" CHECK ("catalog"."listings"."logo" ~ '^[0-9a-f]{32}[.](png|jpg|webp)$');