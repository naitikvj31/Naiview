ALTER TABLE "community"."questions" ALTER COLUMN "listing_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "community"."answers" ADD COLUMN "company" text;--> statement-breakpoint
ALTER TABLE "community"."answers" ADD COLUMN "anonymous" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "community"."answers" ADD COLUMN "products" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "community"."questions" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "community"."questions" ADD COLUMN "need_id" uuid;--> statement-breakpoint
ALTER TABLE "community"."questions" ADD COLUMN "company" text;--> statement-breakpoint
ALTER TABLE "community"."questions" ADD COLUMN "anonymous" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "questions_category_idx" ON "community"."questions" USING btree ("category_id","created_at");--> statement-breakpoint
CREATE INDEX "questions_live_idx" ON "community"."questions" USING btree ("created_at") WHERE "community"."questions"."status" = 'live';--> statement-breakpoint
ALTER TABLE "community"."answers" ADD CONSTRAINT "answers_anonymous_ck" CHECK (not ("community"."answers"."anonymous" and ("community"."answers"."vendor_id" is not null or "community"."answers"."company" is not null)));--> statement-breakpoint
ALTER TABLE "community"."answers" ADD CONSTRAINT "answers_products_ck" CHECK (cardinality("community"."answers"."products") <= 3);--> statement-breakpoint
ALTER TABLE "community"."questions" ADD CONSTRAINT "questions_about_ck" CHECK (("community"."questions"."listing_id" is null) <> ("community"."questions"."category_id" is null) and ("community"."questions"."need_id" is null or "community"."questions"."category_id" is not null));--> statement-breakpoint
ALTER TABLE "community"."questions" ADD CONSTRAINT "questions_anonymous_ck" CHECK (not ("community"."questions"."anonymous" and "community"."questions"."company" is not null));