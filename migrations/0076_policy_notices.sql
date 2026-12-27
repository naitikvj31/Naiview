CREATE SCHEMA "notices";
--> statement-breakpoint
CREATE TABLE "notices"."announcements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"kind" text NOT NULL,
	"changes" jsonb NOT NULL,
	"company" text,
	"purpose" text,
	"data" text,
	"region" text,
	"effective_on" date NOT NULL,
	"status" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"sent_through" uuid,
	"sent" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "announcements_ref_unique" UNIQUE("ref"),
	CONSTRAINT "announcements_kind_ck" CHECK ("notices"."announcements"."kind" in ('terms','privacy','subprocessor')),
	CONSTRAINT "announcements_status_ck" CHECK ("notices"."announcements"."status" in ('waiting','approved','withdrawn')),
	CONSTRAINT "announcements_two_people_ck" CHECK ("notices"."announcements"."status" <> 'approved' or ("notices"."announcements"."decided_by" is not null and "notices"."announcements"."decided_by" <> "notices"."announcements"."created_by"))
);
--> statement-breakpoint
CREATE TABLE "notices"."followers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email_hash" text NOT NULL,
	"email_enc" text NOT NULL,
	"token_hash" text,
	"created_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "followers_email_hash_unique" UNIQUE("email_hash"),
	CONSTRAINT "followers_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE INDEX "announcements_sending_idx" ON "notices"."announcements" USING btree ("created_at") WHERE "notices"."announcements"."status" = 'approved' and "notices"."announcements"."sent_at" is null;--> statement-breakpoint
CREATE INDEX "followers_pending_idx" ON "notices"."followers" USING btree ("created_at") WHERE "notices"."followers"."confirmed_at" is null;