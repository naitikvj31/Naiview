CREATE SCHEMA "help";
--> statement-breakpoint
CREATE TABLE "help"."feedback" (
	"id" uuid PRIMARY KEY NOT NULL,
	"article" text NOT NULL,
	"helpful" boolean NOT NULL,
	"reason" text,
	"comment" text,
	"read" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "help_feedback_reason_ck" CHECK ("help"."feedback"."reason" is null or "help"."feedback"."reason" in ('unclear','unsolved','outdated','other'))
);
--> statement-breakpoint
CREATE INDEX "help_feedback_article_idx" ON "help"."feedback" USING btree ("article","created_at");--> statement-breakpoint
CREATE INDEX "help_feedback_unread_idx" ON "help"."feedback" USING btree ("created_at") WHERE not "help"."feedback"."helpful" and not "help"."feedback"."read";