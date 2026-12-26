CREATE TABLE "reviews"."write_reminders" (
	"user_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"stopped_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	CONSTRAINT "write_reminders_user_id_listing_id_pk" PRIMARY KEY("user_id","listing_id")
);
--> statement-breakpoint
CREATE INDEX "write_reminders_due_idx" ON "reviews"."write_reminders" USING btree ("due_at");