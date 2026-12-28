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
CREATE TABLE "commerce"."lead_rule_people" (
	"rule_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"last_turn" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "lead_rule_people_rule_id_user_id_pk" PRIMARY KEY("rule_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "commerce"."lead_rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"size" text,
	"language" text,
	"listing_id" uuid,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalog"."listings" ADD COLUMN "logo" text;--> statement-breakpoint
ALTER TABLE "commerce"."leads" ADD COLUMN "assigned_to" uuid;--> statement-breakpoint
ALTER TABLE "commerce"."leads" ADD COLUMN "follow_up_on" date;--> statement-breakpoint
ALTER TABLE "commerce"."leads" ADD COLUMN "note_enc" text;--> statement-breakpoint
ALTER TABLE "commerce"."lead_rule_people" ADD CONSTRAINT "lead_rule_people_rule_id_lead_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "commerce"."lead_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "listing_logos_waiting_ux" ON "catalog"."listing_logos" USING btree ("listing_id") WHERE "catalog"."listing_logos"."status" = 'waiting';--> statement-breakpoint
CREATE UNIQUE INDEX "listing_logos_live_ux" ON "catalog"."listing_logos" USING btree ("listing_id") WHERE "catalog"."listing_logos"."status" = 'live';--> statement-breakpoint
CREATE INDEX "listing_logos_listing_idx" ON "catalog"."listing_logos" USING btree ("listing_id","created_at");--> statement-breakpoint
CREATE INDEX "listing_logos_file_idx" ON "catalog"."listing_logos" USING btree ("file") WHERE "catalog"."listing_logos"."status" = 'live';--> statement-breakpoint
CREATE INDEX "listing_logos_asker_idx" ON "catalog"."listing_logos" USING btree ("asked_by");--> statement-breakpoint
CREATE INDEX "lead_rule_people_user_idx" ON "commerce"."lead_rule_people" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "lead_rules_vendor_idx" ON "commerce"."lead_rules" USING btree ("vendor_id","position");--> statement-breakpoint
CREATE INDEX "leads_assigned_idx" ON "commerce"."leads" USING btree ("assigned_to") WHERE "commerce"."leads"."assigned_to" is not null;--> statement-breakpoint
ALTER TABLE "catalog"."listings" ADD CONSTRAINT "listings_logo_ck" CHECK ("catalog"."listings"."logo" ~ '^[0-9a-f]{32}[.](png|jpg|webp)$');--> statement-breakpoint
ALTER TABLE "commerce"."leads" ADD CONSTRAINT "leads_note_ck" CHECK ("commerce"."leads"."details_enc" is not null or ("commerce"."leads"."note_enc" is null and "commerce"."leads"."follow_up_on" is null));