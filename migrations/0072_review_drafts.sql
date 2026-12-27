CREATE TABLE "reviews"."drafts" (
	"author_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"form" jsonb NOT NULL,
	"seconds" integer DEFAULT 0 NOT NULL,
	"invite" uuid,
	"saved_at" timestamp with time zone NOT NULL,
	"reminded_at" timestamp with time zone,
	CONSTRAINT "drafts_author_id_listing_id_pk" PRIMARY KEY("author_id","listing_id")
);
--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "draft_emails" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX "review_drafts_due_idx" ON "reviews"."drafts" USING btree ("saved_at") WHERE "reviews"."drafts"."reminded_at" is null;