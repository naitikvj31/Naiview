CREATE SCHEMA "safety";
--> statement-breakpoint
CREATE TABLE "safety"."scam_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "safety"."scam_reports_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1001 CACHE 1),
	"body" text NOT NULL,
	"asked" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"email_enc" text,
	"status" text DEFAULT 'open' NOT NULL,
	"done_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"done_at" timestamp with time zone,
	CONSTRAINT "scam_reports_number_unique" UNIQUE("number"),
	CONSTRAINT "scam_reports_status_ck" CHECK ("safety"."scam_reports"."status" in ('open','done'))
);
--> statement-breakpoint
CREATE INDEX "scam_reports_open_idx" ON "safety"."scam_reports" USING btree ("created_at") WHERE "safety"."scam_reports"."status" = 'open';