CREATE SCHEMA "shortlists";
--> statement-breakpoint
CREATE TABLE "shortlists"."items" (
	"user_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "items_user_id_listing_id_pk" PRIMARY KEY("user_id","listing_id"),
	CONSTRAINT "shortlist_items_note_ck" CHECK (char_length("shortlists"."items"."note") <= 200)
);
