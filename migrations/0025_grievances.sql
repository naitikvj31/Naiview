CREATE TABLE "safety"."grievances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"case_id" text NOT NULL,
	"topic" text NOT NULL,
	"link" text DEFAULT '' NOT NULL,
	"body" text NOT NULL,
	"name_enc" text NOT NULL,
	"email_enc" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"decision" text,
	"decided_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "grievances_case_id_unique" UNIQUE("case_id"),
	CONSTRAINT "grievances_status_ck" CHECK ("safety"."grievances"."status" in ('open','decided')),
	CONSTRAINT "grievances_topic_ck" CHECK ("safety"."grievances"."topic" in ('content','data','account','other'))
);
--> statement-breakpoint
CREATE INDEX "grievances_open_idx" ON "safety"."grievances" USING btree ("due_at") WHERE "safety"."grievances"."status" = 'open';