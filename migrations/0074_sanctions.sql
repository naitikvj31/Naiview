CREATE TABLE "vendors"."sanctions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"case_id" text NOT NULL,
	"vendor_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"step" text NOT NULL,
	"finding" text NOT NULL,
	"removed" smallint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"until" timestamp with time zone,
	"opened_by" uuid NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	CONSTRAINT "sanctions_case_id_unique" UNIQUE("case_id"),
	CONSTRAINT "sanctions_step_ck" CHECK ("vendors"."sanctions"."step" in ('warning','strike','closed','alert')),
	CONSTRAINT "sanctions_status_ck" CHECK ("vendors"."sanctions"."status" in ('waiting','active','ended','sent_back')),
	CONSTRAINT "sanctions_active_ck" CHECK ("vendors"."sanctions"."status" <> 'active' or "vendors"."sanctions"."until" is not null)
);
--> statement-breakpoint
ALTER TABLE "catalog"."listings" ADD COLUMN "alert" jsonb;--> statement-breakpoint
CREATE INDEX "sanctions_vendor_idx" ON "vendors"."sanctions" USING btree ("vendor_id","status");--> statement-breakpoint
CREATE INDEX "sanctions_due_idx" ON "vendors"."sanctions" USING btree ("status","until");--> statement-breakpoint
CREATE UNIQUE INDEX "sanctions_one_closed" ON "vendors"."sanctions" USING btree ("vendor_id") WHERE "vendors"."sanctions"."step" = 'closed' and "vendors"."sanctions"."status" in ('waiting','active');--> statement-breakpoint
CREATE UNIQUE INDEX "sanctions_one_alert" ON "vendors"."sanctions" USING btree ("listing_id") WHERE "vendors"."sanctions"."step" = 'alert' and "vendors"."sanctions"."status" in ('waiting','active');