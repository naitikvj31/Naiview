CREATE TABLE "invites"."messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"sign_off" text NOT NULL,
	"remind_days" smallint,
	CONSTRAINT "invite_messages_remind_ck" CHECK ("invites"."messages"."remind_days" is null or "invites"."messages"."remind_days" between 1 and 28)
);
--> statement-breakpoint
ALTER TABLE "invites"."review_links" ADD COLUMN "message_id" uuid;--> statement-breakpoint
ALTER TABLE "invites"."review_links" ADD COLUMN "remind_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "invite_messages_listing_idx" ON "invites"."messages" USING btree ("listing_id","created_at");--> statement-breakpoint
UPDATE "invites"."review_links" SET "remind_at" = "created_at" + interval '4 days' WHERE "status" = 'open' AND NOT "test" AND "reminded_at" IS NULL;
