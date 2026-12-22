ALTER TABLE "identity"."users" ADD COLUMN "lock_reason" text;--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "locked_at" timestamp with time zone;