CREATE TABLE "shortlists"."suggestion_hides" (
	"user_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "suggestion_hides_user_id_listing_id_pk" PRIMARY KEY("user_id","listing_id")
);
