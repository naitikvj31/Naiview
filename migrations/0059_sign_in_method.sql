CREATE TABLE "identity"."leak_blocks" (
	"month" timestamp with time zone PRIMARY KEY NOT NULL,
	"n" integer NOT NULL,
	CONSTRAINT "leak_blocks_n_ck" CHECK ("identity"."leak_blocks"."n" > 0)
);
--> statement-breakpoint
ALTER TABLE "identity"."pending_sign_ins" ADD COLUMN "sign_in_method" text;--> statement-breakpoint
ALTER TABLE "identity"."sessions" ADD COLUMN "sign_in_method" text;--> statement-breakpoint
CREATE INDEX "sessions_created_idx" ON "identity"."sessions" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "identity"."pending_sign_ins" ADD CONSTRAINT "pending_sign_ins_method_ck" CHECK ("identity"."pending_sign_ins"."sign_in_method" is null or "identity"."pending_sign_ins"."sign_in_method" in ('code','password','passkey'));--> statement-breakpoint
ALTER TABLE "identity"."sessions" ADD CONSTRAINT "sessions_sign_in_method_ck" CHECK ("identity"."sessions"."sign_in_method" is null or "identity"."sessions"."sign_in_method" in ('code','password','passkey'));