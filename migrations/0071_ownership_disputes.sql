CREATE TABLE "vendors"."dispute_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"dispute_id" uuid NOT NULL,
	"side" text NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"store_key" text NOT NULL,
	"key_box" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "dispute_files_store_key_unique" UNIQUE("store_key"),
	CONSTRAINT "dispute_files_side_ck" CHECK ("vendors"."dispute_files"."side" in ('claimant','business')),
	CONSTRAINT "dispute_files_type_ck" CHECK ("vendors"."dispute_files"."content_type" in ('application/pdf','image/png','image/jpeg','image/webp'))
);
--> statement-breakpoint
CREATE TABLE "vendors"."ownership_disputes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"vendor_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"claimant_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"docs_due_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"decided_by" uuid,
	"note" text,
	CONSTRAINT "ownership_disputes_ref_unique" UNIQUE("ref"),
	CONSTRAINT "ownership_disputes_status_ck" CHECK ("vendors"."ownership_disputes"."status" in ('open','kept','moved','withdrawn'))
);
--> statement-breakpoint
ALTER TABLE "vendors"."dispute_files" ADD CONSTRAINT "dispute_files_dispute_id_ownership_disputes_id_fk" FOREIGN KEY ("dispute_id") REFERENCES "vendors"."ownership_disputes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors"."ownership_disputes" ADD CONSTRAINT "ownership_disputes_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "vendors"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dispute_files_dispute_idx" ON "vendors"."dispute_files" USING btree ("dispute_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ownership_disputes_open_uq" ON "vendors"."ownership_disputes" USING btree ("vendor_id") WHERE "vendors"."ownership_disputes"."status" = 'open';--> statement-breakpoint
CREATE INDEX "ownership_disputes_claimant_idx" ON "vendors"."ownership_disputes" USING btree ("claimant_id");