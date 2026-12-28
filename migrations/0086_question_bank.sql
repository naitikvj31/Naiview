CREATE TABLE "reviews"."form_questions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"family" uuid NOT NULL,
	"version" smallint NOT NULL,
	"category_id" uuid,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"state" text NOT NULL,
	"sort" smallint NOT NULL,
	"change_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "form_questions_kind_ck" CHECK ("reviews"."form_questions"."kind" in ('stars','thumbs')),
	CONSTRAINT "form_questions_state_ck" CHECK ("reviews"."form_questions"."state" in ('live','off','replaced')),
	CONSTRAINT "form_questions_text_ck" CHECK (char_length("reviews"."form_questions"."text") between 3 and 40)
);
--> statement-breakpoint
CREATE TABLE "reviews"."question_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"what" text NOT NULL,
	"question_id" uuid,
	"category_id" uuid,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"place" smallint,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"asked_by" uuid NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	CONSTRAINT "question_changes_ref_unique" UNIQUE("ref"),
	CONSTRAINT "question_changes_what_ck" CHECK ("reviews"."question_changes"."what" in ('add','change','on','off') and ("reviews"."question_changes"."what" = 'add') = ("reviews"."question_changes"."question_id" is null)),
	CONSTRAINT "question_changes_kind_ck" CHECK ("reviews"."question_changes"."kind" in ('stars','thumbs')),
	CONSTRAINT "question_changes_text_ck" CHECK (char_length("reviews"."question_changes"."text") between 3 and 40),
	CONSTRAINT "question_changes_status_ck" CHECK ("reviews"."question_changes"."status" in ('waiting','approved','closed')),
	CONSTRAINT "question_changes_two_people_ck" CHECK ("reviews"."question_changes"."status" <> 'approved' or ("reviews"."question_changes"."decided_by" is not null and "reviews"."question_changes"."decided_by" <> "reviews"."question_changes"."asked_by"))
);
--> statement-breakpoint
ALTER TABLE "reviews"."reviews" ADD COLUMN "extra_answers" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews"."form_questions" ADD CONSTRAINT "form_questions_change_id_question_changes_id_fk" FOREIGN KEY ("change_id") REFERENCES "reviews"."question_changes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "form_questions_one_current_uq" ON "reviews"."form_questions" USING btree ("family") WHERE "reviews"."form_questions"."state" <> 'replaced';--> statement-breakpoint
CREATE UNIQUE INDEX "question_changes_one_waiting_uq" ON "reviews"."question_changes" USING btree ("question_id") WHERE "reviews"."question_changes"."status" = 'waiting';--> statement-breakpoint
CREATE INDEX "reviews_extra_idx" ON "reviews"."reviews" USING btree ("id") WHERE "reviews"."reviews"."extra_answers" <> '[]'::jsonb;