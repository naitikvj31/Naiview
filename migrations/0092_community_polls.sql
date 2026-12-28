CREATE TABLE "community"."poll_votes" (
	"question_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"choice" smallint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "poll_votes_question_id_user_id_pk" PRIMARY KEY("question_id","user_id"),
	CONSTRAINT "poll_votes_choice_ck" CHECK ("community"."poll_votes"."choice" between 0 and 4)
);
--> statement-breakpoint
ALTER TABLE "community"."questions" ADD COLUMN "choices" text[];--> statement-breakpoint
CREATE INDEX "poll_votes_user_idx" ON "community"."poll_votes" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "community"."questions" ADD CONSTRAINT "questions_choices_ck" CHECK ("community"."questions"."choices" is null or ("community"."questions"."category_id" is not null and cardinality("community"."questions"."choices") between 2 and 5));