CREATE TABLE "reviews"."review_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"review_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"reporter_id" uuid NOT NULL,
	"reporter_kind" text NOT NULL,
	"reason" text NOT NULL,
	"details" text NOT NULL,
	"priority" text NOT NULL,
	"status" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	CONSTRAINT "review_reports_reason_ck" CHECK ("reviews"."review_reports"."reason" in ('fake','conflict','personal_data','abuse','wrong_product','other','not_customer','duplicate','extortion')),
	CONSTRAINT "review_reports_kind_ck" CHECK ("reviews"."review_reports"."reporter_kind" in ('member','vendor')),
	CONSTRAINT "review_reports_priority_ck" CHECK ("reviews"."review_reports"."priority" in ('urgent','standard')),
	CONSTRAINT "review_reports_status_ck" CHECK ("reviews"."review_reports"."status" in ('open','upheld','dismissed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "review_reports_one_each" ON "reviews"."review_reports" USING btree ("review_id","reporter_id");--> statement-breakpoint
CREATE INDEX "review_reports_queue_idx" ON "reviews"."review_reports" USING btree ("status","due_at");