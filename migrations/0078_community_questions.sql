CREATE SCHEMA "community";
--> statement-breakpoint
CREATE TABLE "community"."answers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"question_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"author_name" text NOT NULL,
	"vendor_id" uuid,
	"body" text NOT NULL,
	"status" text DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"removed_reason" text,
	"removed_note" text,
	CONSTRAINT "answers_public_id_unique" UNIQUE("public_id"),
	CONSTRAINT "answers_status_ck" CHECK ("community"."answers"."status" in ('live','removed'))
);
--> statement-breakpoint
CREATE TABLE "community"."reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"post_id" uuid NOT NULL,
	"reporter_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	CONSTRAINT "reports_kind_ck" CHECK ("community"."reports"."kind" in ('question','answer')),
	CONSTRAINT "reports_reason_ck" CHECK ("community"."reports"."reason" in ('spam','personal','abuse','off_topic','other')),
	CONSTRAINT "reports_status_ck" CHECK ("community"."reports"."status" in ('open','upheld','dismissed'))
);
--> statement-breakpoint
CREATE TABLE "community"."questions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"listing_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"author_name" text NOT NULL,
	"body" text NOT NULL,
	"details" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'live' NOT NULL,
	"accepted_answer_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"removed_reason" text,
	"removed_note" text,
	CONSTRAINT "questions_public_id_unique" UNIQUE("public_id"),
	CONSTRAINT "questions_status_ck" CHECK ("community"."questions"."status" in ('live','removed'))
);
--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "answer_emails" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "answers_one_each_idx" ON "community"."answers" USING btree ("question_id","author_id");--> statement-breakpoint
CREATE INDEX "answers_author_idx" ON "community"."answers" USING btree ("author_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reports_once_idx" ON "community"."reports" USING btree ("post_id","reporter_id");--> statement-breakpoint
CREATE INDEX "reports_open_idx" ON "community"."reports" USING btree ("created_at") WHERE "community"."reports"."status" = 'open';--> statement-breakpoint
CREATE INDEX "reports_reporter_idx" ON "community"."reports" USING btree ("reporter_id");--> statement-breakpoint
CREATE INDEX "questions_listing_idx" ON "community"."questions" USING btree ("listing_id","created_at");--> statement-breakpoint
CREATE INDEX "questions_author_idx" ON "community"."questions" USING btree ("author_id");