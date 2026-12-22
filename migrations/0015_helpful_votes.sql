CREATE TABLE "reviews"."helpful_votes" (
	"review_id" uuid NOT NULL,
	"voter_id" uuid NOT NULL,
	"helpful" boolean NOT NULL,
	"counted" boolean NOT NULL,
	"network_hash" text,
	"device_hash" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "helpful_votes_review_id_voter_id_pk" PRIMARY KEY("review_id","voter_id")
);
--> statement-breakpoint
ALTER TABLE "reviews"."reviews" ADD COLUMN "not_helpful_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "helpful_votes_voter_idx" ON "reviews"."helpful_votes" USING btree ("voter_id");--> statement-breakpoint
CREATE INDEX "helpful_votes_aging_idx" ON "reviews"."helpful_votes" USING btree ("updated_at") WHERE "reviews"."helpful_votes"."network_hash" is not null or "reviews"."helpful_votes"."device_hash" is not null;