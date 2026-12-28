CREATE TABLE "reviews"."copyright_parts" (
	"review_id" uuid NOT NULL,
	"part" text NOT NULL,
	"author_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"down_at" timestamp with time zone NOT NULL,
	CONSTRAINT "copyright_parts_review_id_part_pk" PRIMARY KEY("review_id","part"),
	CONSTRAINT "copyright_parts_part_ck" CHECK ("reviews"."copyright_parts"."part" in ('title','likes','dislikes','problem'))
);
--> statement-breakpoint
ALTER TABLE "safety"."copyright_notices" ADD COLUMN "held" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "copyright_parts_author_idx" ON "reviews"."copyright_parts" USING btree ("author_id","listing_id");--> statement-breakpoint
-- Parts already down when this table arrived.
INSERT INTO "reviews"."copyright_parts" ("review_id", "part", "author_id", "listing_id", "down_at")
SELECT r."id", p."part", r."author_id", r."listing_id", r."updated_at"
FROM "reviews"."reviews" r
CROSS JOIN LATERAL (VALUES ('title', r."title"), ('likes', r."likes_text"), ('dislikes', r."dislikes_text"), ('problem', r."problem_text")) AS p("part", "words")
WHERE p."words" = 'Removed after a copyright notice.';
