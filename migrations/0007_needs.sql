CREATE TABLE "catalog"."needs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"category_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"phrase" text NOT NULL,
	"sort" smallint DEFAULT 100 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "needs_slug_ck" CHECK ("catalog"."needs"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "needs_name_ck" CHECK (char_length("catalog"."needs"."name") between 3 and 32)
);
--> statement-breakpoint
ALTER TABLE "catalog"."listings" ADD COLUMN "promises" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery"."listing_stats" ADD COLUMN "needs" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews"."reviews" ADD COLUMN "need_answers" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "needs_category_slug_ux" ON "catalog"."needs" USING btree ("category_id","slug");--> statement-breakpoint
ALTER TABLE "catalog"."listings" ADD CONSTRAINT "listings_promises_ck" CHECK (cardinality("catalog"."listings"."promises") <= 3);