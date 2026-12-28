CREATE TABLE "community"."follow_mail" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "community"."follows" (
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"target_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "follows_user_id_kind_target_id_pk" PRIMARY KEY("user_id","kind","target_id"),
	CONSTRAINT "follows_kind_ck" CHECK ("community"."follows"."kind" in ('question','category'))
);
--> statement-breakpoint
CREATE TABLE "community"."poll_votes" (
	"question_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"choice" smallint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "poll_votes_question_id_user_id_pk" PRIMARY KEY("question_id","user_id"),
	CONSTRAINT "poll_votes_choice_ck" CHECK ("community"."poll_votes"."choice" between 0 and 4)
);
--> statement-breakpoint
ALTER TABLE "community"."questions" ALTER COLUMN "listing_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "community"."answers" ADD COLUMN "company" text;--> statement-breakpoint
ALTER TABLE "community"."answers" ADD COLUMN "anonymous" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "community"."answers" ADD COLUMN "products" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "community"."questions" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "community"."questions" ADD COLUMN "need_id" uuid;--> statement-breakpoint
ALTER TABLE "community"."questions" ADD COLUMN "company" text;--> statement-breakpoint
ALTER TABLE "community"."questions" ADD COLUMN "anonymous" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "community"."questions" ADD COLUMN "choices" text[];--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "follow_emails" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX "follows_target_idx" ON "community"."follows" USING btree ("kind","target_id");--> statement-breakpoint
CREATE INDEX "poll_votes_user_idx" ON "community"."poll_votes" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "questions_category_idx" ON "community"."questions" USING btree ("category_id","created_at");--> statement-breakpoint
CREATE INDEX "questions_live_idx" ON "community"."questions" USING btree ("created_at") WHERE "community"."questions"."status" = 'live';--> statement-breakpoint
ALTER TABLE "community"."answers" ADD CONSTRAINT "answers_anonymous_ck" CHECK (not ("community"."answers"."anonymous" and ("community"."answers"."vendor_id" is not null or "community"."answers"."company" is not null)));--> statement-breakpoint
ALTER TABLE "community"."answers" ADD CONSTRAINT "answers_products_ck" CHECK (cardinality("community"."answers"."products") <= 3);--> statement-breakpoint
ALTER TABLE "community"."questions" ADD CONSTRAINT "questions_about_ck" CHECK (("community"."questions"."listing_id" is null) <> ("community"."questions"."category_id" is null) and ("community"."questions"."need_id" is null or "community"."questions"."category_id" is not null));--> statement-breakpoint
ALTER TABLE "community"."questions" ADD CONSTRAINT "questions_choices_ck" CHECK ("community"."questions"."choices" is null or ("community"."questions"."category_id" is not null and cardinality("community"."questions"."choices") between 2 and 5));--> statement-breakpoint
ALTER TABLE "community"."questions" ADD CONSTRAINT "questions_anonymous_ck" CHECK (not ("community"."questions"."anonymous" and "community"."questions"."company" is not null));