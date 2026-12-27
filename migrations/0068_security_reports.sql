CREATE TABLE "safety"."security_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "safety"."security_reports_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title" text NOT NULL,
	"body" text NOT NULL,
	"place" text,
	"email_enc" text,
	"status" text DEFAULT 'open' NOT NULL,
	"note" text,
	"closed_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "security_reports_number_unique" UNIQUE("number"),
	CONSTRAINT "security_reports_status_ck" CHECK ("safety"."security_reports"."status" in ('open','closed'))
);
--> statement-breakpoint
CREATE INDEX "security_reports_open_idx" ON "safety"."security_reports" USING btree ("created_at") WHERE "safety"."security_reports"."status" = 'open';