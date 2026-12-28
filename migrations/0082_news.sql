CREATE SCHEMA "news";
--> statement-breakpoint
CREATE TABLE "news"."issues" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"kind" text NOT NULL,
	"month" text,
	"lead" text,
	"items" jsonb,
	"path" text,
	"period" text,
	"numbers" jsonb,
	"status" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"sent_through" uuid,
	"queued" integer DEFAULT 0 NOT NULL,
	"queued_at" timestamp with time zone,
	"sent" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "issues_ref_unique" UNIQUE("ref"),
	CONSTRAINT "issues_kind_ck" CHECK ("news"."issues"."kind" in ('newsletter','report')),
	CONSTRAINT "issues_status_ck" CHECK ("news"."issues"."status" in ('waiting','approved','withdrawn')),
	CONSTRAINT "issues_two_people_ck" CHECK ("news"."issues"."status" <> 'approved' or ("news"."issues"."decided_by" is not null and "news"."issues"."decided_by" <> "news"."issues"."created_by")),
	CONSTRAINT "issues_fields_ck" CHECK (case when "news"."issues"."kind" = 'newsletter' then "news"."issues"."month" is not null and "news"."issues"."lead" is not null and "news"."issues"."items" is not null and "news"."issues"."path" is not null and "news"."issues"."period" is null else "news"."issues"."period" is not null and "news"."issues"."month" is null end),
	CONSTRAINT "issues_numbers_ck" CHECK ("news"."issues"."kind" <> 'report' or "news"."issues"."status" <> 'approved' or "news"."issues"."numbers" is not null)
);
--> statement-breakpoint
CREATE TABLE "news"."sends" (
	"issue_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sends_issue_id_user_id_pk" PRIMARY KEY("issue_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "news_wording" smallint;--> statement-breakpoint
ALTER TABLE "news"."sends" ADD CONSTRAINT "sends_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "news"."issues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issues_month_uq" ON "news"."issues" USING btree ("month") WHERE "news"."issues"."status" <> 'withdrawn';--> statement-breakpoint
CREATE UNIQUE INDEX "issues_period_uq" ON "news"."issues" USING btree ("period") WHERE "news"."issues"."status" <> 'withdrawn';--> statement-breakpoint
CREATE INDEX "issues_sending_idx" ON "news"."issues" USING btree ("created_at") WHERE "news"."issues"."status" = 'approved' and "news"."issues"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "sends_user_idx" ON "news"."sends" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sends_sent_idx" ON "news"."sends" USING btree ("sent_at");--> statement-breakpoint
CREATE INDEX "review_decisions_decided_idx" ON "reviews"."review_decisions" USING btree ("decided_at");