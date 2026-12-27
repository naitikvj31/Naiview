CREATE TABLE "privacy"."nominees" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text,
	"email_enc" text,
	"email_hash" text,
	"named_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "privacy"."data_exports" ADD COLUMN "to_user_id" uuid;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "about_user_id" uuid;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "proof_key" text;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "proof_box" text;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "proof_type" text;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "proof_size" integer;--> statement-breakpoint
ALTER TABLE "privacy"."asks" ADD COLUMN "proof_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "nominees_current_uq" ON "privacy"."nominees" USING btree ("user_id") WHERE "privacy"."nominees"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "nominees_email_idx" ON "privacy"."nominees" USING btree ("email_hash") WHERE "privacy"."nominees"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "nominees_user_idx" ON "privacy"."nominees" USING btree ("user_id","named_at");