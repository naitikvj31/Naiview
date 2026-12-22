CREATE TABLE "reviews"."request_pauses" (
	"listing_id" uuid PRIMARY KEY NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reviews"."review_decisions" DROP CONSTRAINT "review_decisions_action_ck";--> statement-breakpoint
ALTER TABLE "reviews"."review_decisions" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reviews"."review_reports" ADD COLUMN "respond_by" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reviews"."review_reports" ADD COLUMN "answer" text;--> statement-breakpoint
ALTER TABLE "reviews"."review_reports" ADD COLUMN "answered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reviews"."review_reports" ADD COLUMN "note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews"."reviews" ADD COLUMN "public_note" text;--> statement-breakpoint
CREATE INDEX "reviews_removed_idx" ON "reviews"."reviews" USING btree ("listing_id","updated_at") WHERE "reviews"."reviews"."status" = 'removed';--> statement-breakpoint
ALTER TABLE "reviews"."review_decisions" ADD CONSTRAINT "review_decisions_action_ck" CHECK ("reviews"."review_decisions"."action" in ('publish','fix','reject','remove'));