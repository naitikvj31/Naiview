ALTER TABLE "privacy"."data_exports" ADD COLUMN "by_link" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "logged_by" uuid;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "arrived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "check_sends" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "check_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "check_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "keep_reviews" boolean;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "outcome" text;--> statement-breakpoint
CREATE UNIQUE INDEX "privacy_asks_emailed_open_uq" ON "privacy"."asks" USING btree ("user_id","kind") WHERE "privacy"."asks"."status" = 'open' and "privacy"."asks"."logged_by" is not null;--> statement-breakpoint
ALTER TABLE "commerce"."blocked_domains" ADD CONSTRAINT "blocked_domains_two_people_ck" CHECK ("commerce"."blocked_domains"."requested_by" is not null and "commerce"."blocked_domains"."approved_by" is not null and "commerce"."blocked_domains"."approved_by" <> "commerce"."blocked_domains"."requested_by");--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD CONSTRAINT "privacy_asks_emailed_ck" CHECK (("privacy"."asks"."kind" in ('emailed_copy','emailed_delete')) = ("privacy"."asks"."logged_by" is not null) and ("privacy"."asks"."logged_by" is null or "privacy"."asks"."arrived_at" is not null));--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD CONSTRAINT "privacy_asks_outcome_ck" CHECK (("privacy"."asks"."outcome" is not null) = ("privacy"."asks"."logged_by" is not null and "privacy"."asks"."status" = 'answered') and ("privacy"."asks"."outcome" is null or "privacy"."asks"."outcome" in ('done','turned_down','not_me','unconfirmed')));--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD CONSTRAINT "privacy_asks_confirmed_ck" CHECK ("privacy"."asks"."outcome" is distinct from 'done' or "privacy"."asks"."confirmed_at" is not null);--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD CONSTRAINT "privacy_asks_two_people_ck" CHECK ("privacy"."asks"."kind" <> 'emailed_delete' or "privacy"."asks"."outcome" is distinct from 'done' or ("privacy"."asks"."answered_by" is not null and "privacy"."asks"."answered_by" <> "privacy"."asks"."logged_by"));