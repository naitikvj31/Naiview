CREATE TABLE "reviews"."review_appeals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"review_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"body" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"outcome" text,
	CONSTRAINT "review_appeals_public_id_unique" UNIQUE("public_id"),
	CONSTRAINT "review_appeals_review_id_unique" UNIQUE("review_id"),
	CONSTRAINT "review_appeals_outcome_ck" CHECK ("reviews"."review_appeals"."outcome" in ('accepted','upheld'))
);
--> statement-breakpoint
CREATE TABLE "reviews"."review_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"review_id" uuid NOT NULL,
	"appeal_id" uuid,
	"action" text NOT NULL,
	"reason" text,
	"note" text DEFAULT '' NOT NULL,
	"team_note" text DEFAULT '' NOT NULL,
	"proof" text,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"reply_by" timestamp with time zone,
	CONSTRAINT "review_decisions_public_id_unique" UNIQUE("public_id"),
	CONSTRAINT "review_decisions_action_ck" CHECK ("reviews"."review_decisions"."action" in ('publish','fix','reject')),
	CONSTRAINT "review_decisions_proof_ck" CHECK ("reviews"."review_decisions"."proof" in ('invoice','screenshot','no'))
);
--> statement-breakpoint
CREATE TABLE "reviews"."review_proofs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"author_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"review_id" uuid,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"store_key" text NOT NULL,
	"key_box" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "review_proofs_store_key_unique" UNIQUE("store_key"),
	CONSTRAINT "review_proofs_type_ck" CHECK ("reviews"."review_proofs"."content_type" in ('application/pdf','image/png','image/jpeg','image/webp'))
);
--> statement-breakpoint
CREATE TABLE "reviews"."review_queue" (
	"review_id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"senior" boolean DEFAULT false NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"claimed_by" uuid,
	"claimed_until" timestamp with time zone,
	"not_for" uuid,
	"question" text,
	"asked_by" uuid,
	CONSTRAINT "review_queue_kind_ck" CHECK ("reviews"."review_queue"."kind" in ('new','appeal'))
);
--> statement-breakpoint
CREATE INDEX "review_decisions_review_idx" ON "reviews"."review_decisions" USING btree ("review_id","decided_at");--> statement-breakpoint
CREATE INDEX "review_decisions_staff_idx" ON "reviews"."review_decisions" USING btree ("decided_by","decided_at");--> statement-breakpoint
CREATE INDEX "review_decisions_reply_by_idx" ON "reviews"."review_decisions" USING btree ("reply_by") WHERE "reviews"."review_decisions"."reply_by" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "review_proofs_one_draft_uq" ON "reviews"."review_proofs" USING btree ("author_id","listing_id") WHERE "reviews"."review_proofs"."review_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "review_proofs_one_per_review_uq" ON "reviews"."review_proofs" USING btree ("review_id");--> statement-breakpoint
CREATE INDEX "review_proofs_created_idx" ON "reviews"."review_proofs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "review_queue_due_idx" ON "reviews"."review_queue" USING btree ("due_at","review_id");--> statement-breakpoint
-- Reviews already waiting join the queue, with a full day from now.
INSERT INTO "reviews"."review_queue" ("review_id", "kind", "senior", "due_at", "created_at")
SELECT "id", 'new', coalesce("risk_score", 0) > 60, now() + interval '24 hours', "created_at"
FROM "reviews"."reviews" WHERE "status" IN ('submitted', 'screening', 'in_review');
