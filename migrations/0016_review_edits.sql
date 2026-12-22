CREATE TABLE "reviews"."review_edits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"review_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"status" text NOT NULL,
	"reason" text NOT NULL,
	"rating" smallint NOT NULL,
	"likes_text" text NOT NULL,
	"dislikes_text" text NOT NULL,
	"before" jsonb NOT NULL,
	"risk_score" smallint,
	"reason_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"person_first" text,
	"decided_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "review_edits_status_ck" CHECK ("reviews"."review_edits"."status" in ('checking','in_review','published','rejected','replaced')),
	CONSTRAINT "review_edits_reason_ck" CHECK ("reviews"."review_edits"."reason" in ('mistake','changed','fixed','asked')),
	CONSTRAINT "review_edits_rating_ck" CHECK ("reviews"."review_edits"."rating" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "reviews"."review_queue" DROP CONSTRAINT "review_queue_kind_ck";--> statement-breakpoint
ALTER TABLE "reviews"."reviews" ADD COLUMN "edit_asked_by" text;--> statement-breakpoint
CREATE INDEX "review_edits_review_idx" ON "reviews"."review_edits" USING btree ("review_id","created_at");--> statement-breakpoint
CREATE INDEX "review_edits_author_idx" ON "reviews"."review_edits" USING btree ("author_id");--> statement-breakpoint
ALTER TABLE "reviews"."review_queue" ADD CONSTRAINT "review_queue_kind_ck" CHECK ("reviews"."review_queue"."kind" in ('new','appeal','edit'));