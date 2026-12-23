CREATE TABLE "safety"."legal_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "safety"."legal_requests_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"sender" text NOT NULL,
	"about" text NOT NULL,
	"ask" text NOT NULL,
	"review_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"decision" text,
	"number_checked" boolean DEFAULT false NOT NULL,
	"tell" boolean DEFAULT true NOT NULL,
	"gag" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"approved_by" uuid,
	"answered_at" timestamp with time zone,
	"removed" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "legal_requests_number_unique" UNIQUE("number"),
	CONSTRAINT "legal_requests_kind_ck" CHECK ("safety"."legal_requests"."kind" in ('court','gov','police','privacy','intimate','business')),
	CONSTRAINT "legal_requests_status_ck" CHECK ("safety"."legal_requests"."status" in ('open','waiting','answered')),
	CONSTRAINT "legal_requests_decision_ck" CHECK ("safety"."legal_requests"."decision" in ('remove','hide_in','keep','more','share')),
	CONSTRAINT "legal_requests_second_ck" CHECK ("safety"."legal_requests"."approved_by" is null or "safety"."legal_requests"."approved_by" <> "safety"."legal_requests"."decided_by")
);
--> statement-breakpoint
CREATE INDEX "legal_requests_open_idx" ON "safety"."legal_requests" USING btree ("due_at") WHERE "safety"."legal_requests"."status" <> 'answered';--> statement-breakpoint
CREATE INDEX "legal_requests_received_idx" ON "safety"."legal_requests" USING btree ("received_at");