CREATE TABLE "commerce"."lead_pauses" (
	"listing_id" uuid PRIMARY KEY NOT NULL,
	"paused_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce"."leads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"listing_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"buyer_id" uuid,
	"kind" text NOT NULL,
	"details_enc" text,
	"status" text DEFAULT 'new' NOT NULL,
	"status_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"wiped_at" timestamp with time zone,
	CONSTRAINT "leads_public_id_unique" UNIQUE("public_id"),
	CONSTRAINT "leads_kind_ck" CHECK ("commerce"."leads"."kind" in ('demo','pricing')),
	CONSTRAINT "leads_status_ck" CHECK ("commerce"."leads"."status" in ('new','contacted','qualified','won','lost','withdrawn'))
);
--> statement-breakpoint
CREATE INDEX "leads_vendor_time_idx" ON "commerce"."leads" USING btree ("vendor_id","created_at");--> statement-breakpoint
CREATE INDEX "leads_buyer_idx" ON "commerce"."leads" USING btree ("buyer_id","listing_id");--> statement-breakpoint
CREATE INDEX "leads_wipe_idx" ON "commerce"."leads" USING btree ("created_at") WHERE "commerce"."leads"."details_enc" is not null;