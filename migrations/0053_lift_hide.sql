ALTER TABLE "safety"."legal_requests" ADD COLUMN "lift_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "safety"."legal_requests" ADD COLUMN "lift_asked_by" uuid;--> statement-breakpoint
ALTER TABLE "safety"."legal_requests" ADD COLUMN "lift_asked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "safety"."legal_requests" ADD COLUMN "lifted_by" uuid;--> statement-breakpoint
ALTER TABLE "safety"."legal_requests" ADD COLUMN "lifted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "safety"."legal_requests" ADD COLUMN "lifted" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "safety"."legal_requests" ADD CONSTRAINT "legal_requests_lift_ck" CHECK ("safety"."legal_requests"."lifted_by" is null or "safety"."legal_requests"."lifted_by" <> "safety"."legal_requests"."lift_asked_by");