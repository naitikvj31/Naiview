CREATE TABLE "invites"."pauses" (
	"vendor_id" uuid PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"case_id" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "trust"."ring_cases" DROP CONSTRAINT "ring_cases_act_ck";--> statement-breakpoint
ALTER TABLE "trust"."ring_cases" ADD COLUMN "pause_for" uuid;--> statement-breakpoint
ALTER TABLE "trust"."ring_cases" ADD CONSTRAINT "ring_cases_act_ck" CHECK ("trust"."ring_cases"."lock_accounts" or "trust"."ring_cases"."take_down" or "trust"."ring_cases"."pause_for" is not null);