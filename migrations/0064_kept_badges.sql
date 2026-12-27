CREATE SCHEMA "promises";
--> statement-breakpoint
CREATE TABLE "promises"."kept_badges" (
	"listing_id" uuid NOT NULL,
	"need_id" uuid NOT NULL,
	"told_at" timestamp with time zone NOT NULL,
	CONSTRAINT "kept_badges_listing_id_need_id_pk" PRIMARY KEY("listing_id","need_id")
);
