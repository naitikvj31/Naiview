-- Codes last 10 minutes and pauses 15, so clearing them only means asking for a new code.
DELETE FROM "identity"."login_codes";--> statement-breakpoint
DELETE FROM "identity"."login_pauses";--> statement-breakpoint
ALTER TABLE "identity"."login_pauses" DROP CONSTRAINT "login_pauses_pkey";--> statement-breakpoint
ALTER TABLE "identity"."login_pauses" ADD COLUMN "network_hash" text NOT NULL;--> statement-breakpoint
ALTER TABLE "identity"."login_pauses" ADD CONSTRAINT "login_pauses_email_hash_network_hash_pk" PRIMARY KEY("email_hash","network_hash");--> statement-breakpoint
ALTER TABLE "identity"."login_codes" ADD COLUMN "network_hash" text NOT NULL;--> statement-breakpoint
ALTER TABLE "identity"."login_codes" DROP COLUMN "ip_hash";
