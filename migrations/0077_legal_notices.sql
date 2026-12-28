CREATE TABLE "safety"."copyright_notices" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"review_id" text NOT NULL,
	"part" text NOT NULL,
	"claimant" text NOT NULL,
	"claimant_email_enc" text,
	"words" text NOT NULL,
	"original_enc" text,
	"removed_at" timestamp with time zone,
	"counter" text DEFAULT '' NOT NULL,
	"counter_at" timestamp with time zone,
	"reply_by" timestamp with time zone,
	"court" text DEFAULT '' NOT NULL,
	"court_by" uuid,
	"court_at" timestamp with time zone,
	"restored_by" uuid,
	"restored_at" timestamp with time zone,
	"restored" boolean DEFAULT false NOT NULL,
	CONSTRAINT "copyright_notices_part_ck" CHECK ("safety"."copyright_notices"."part" in ('title','likes','dislikes','problem'))
);
--> statement-breakpoint
CREATE TABLE "safety"."legal_answers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"request_id" uuid NOT NULL,
	"review_id" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"body" text,
	"answered_at" timestamp with time zone,
	"file_key" text,
	"file_box" text,
	"file_type" text,
	"file_size" integer,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "legal_answers_type_ck" CHECK ("safety"."legal_answers"."file_type" in ('application/pdf','image/png','image/jpeg'))
);
--> statement-breakpoint
ALTER TABLE "safety"."legal_requests" DROP CONSTRAINT "legal_requests_kind_ck";--> statement-breakpoint
DROP INDEX "safety"."legal_requests_open_idx";--> statement-breakpoint
ALTER TABLE "safety"."legal_requests" ADD COLUMN "claim" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "safety"."legal_requests" ADD COLUMN "claim_asked_by" uuid;--> statement-breakpoint
ALTER TABLE "safety"."legal_requests" ADD COLUMN "claim_asked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "safety"."legal_requests" ADD COLUMN "ended_at" timestamp with time zone;--> statement-breakpoint
-- Requests answered before this column existed ended with their answer.
UPDATE "safety"."legal_requests" SET "ended_at" = "answered_at" WHERE "status" = 'answered';--> statement-breakpoint
ALTER TABLE "safety"."copyright_notices" ADD CONSTRAINT "copyright_notices_request_id_legal_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "safety"."legal_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety"."legal_answers" ADD CONSTRAINT "legal_answers_request_id_legal_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "safety"."legal_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "copyright_notices_review_idx" ON "safety"."copyright_notices" USING btree ("review_id");--> statement-breakpoint
CREATE UNIQUE INDEX "legal_answers_one_uq" ON "safety"."legal_answers" USING btree ("request_id","review_id");--> statement-breakpoint
CREATE INDEX "legal_answers_review_idx" ON "safety"."legal_answers" USING btree ("review_id","created_at");--> statement-breakpoint
CREATE INDEX "legal_requests_active_idx" ON "safety"."legal_requests" USING btree ("due_at") WHERE "safety"."legal_requests"."ended_at" is null;--> statement-breakpoint
ALTER TABLE "safety"."legal_requests" ADD CONSTRAINT "legal_requests_kind_ck" CHECK ("safety"."legal_requests"."kind" in ('court','gov','police','privacy','intimate','business','copyright'));