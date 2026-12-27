CREATE TABLE "catalog"."listing_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"asked_by" uuid,
	"what" text NOT NULL,
	"from_text" text NOT NULL,
	"to_name" text,
	"to_category_id" uuid,
	"reason" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"answer" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "listing_changes_what_ck" CHECK ("catalog"."listing_changes"."what" in ('name','category')),
	CONSTRAINT "listing_changes_status_ck" CHECK ("catalog"."listing_changes"."status" in ('open','approved','refused')),
	CONSTRAINT "listing_changes_to_ck" CHECK (("catalog"."listing_changes"."what" = 'name' and "catalog"."listing_changes"."to_name" is not null) or ("catalog"."listing_changes"."what" = 'category' and "catalog"."listing_changes"."to_category_id" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "listing_changes_open_ux" ON "catalog"."listing_changes" USING btree ("listing_id") WHERE "catalog"."listing_changes"."status" = 'open';--> statement-breakpoint
CREATE INDEX "listing_changes_listing_idx" ON "catalog"."listing_changes" USING btree ("listing_id","created_at");--> statement-breakpoint
CREATE INDEX "listing_changes_asker_idx" ON "catalog"."listing_changes" USING btree ("asked_by");