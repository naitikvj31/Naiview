CREATE TABLE "community"."follow_mail" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "community"."follows" (
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"target_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "follows_user_id_kind_target_id_pk" PRIMARY KEY("user_id","kind","target_id"),
	CONSTRAINT "follows_kind_ck" CHECK ("community"."follows"."kind" in ('question','category'))
);
--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "follow_emails" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX "follows_target_idx" ON "community"."follows" USING btree ("kind","target_id");