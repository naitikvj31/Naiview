CREATE TABLE "reviews"."reviewer_badges" (
	"user_id" uuid NOT NULL,
	"badge" text NOT NULL,
	"scope" text DEFAULT '' NOT NULL,
	"level" smallint DEFAULT 1 NOT NULL,
	"earned_at" timestamp with time zone NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "reviewer_badges_user_id_badge_scope_pk" PRIMARY KEY("user_id","badge","scope"),
	CONSTRAINT "reviewer_badges_badge_ck" CHECK ("reviews"."reviewer_badges"."badge" in ('first_review','trusted','category_expert','helpful_voice'))
);
--> statement-breakpoint
CREATE INDEX "reviewer_badges_checked_idx" ON "reviews"."reviewer_badges" USING btree ("checked_at");