CREATE TABLE "identity"."email_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"old_email_enc" text NOT NULL,
	"new_email_hash" text NOT NULL,
	"new_email_enc" text NOT NULL,
	"new_email_domain" text NOT NULL,
	"device" text NOT NULL,
	"country" text,
	"created_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"outcome" text,
	CONSTRAINT "email_changes_outcome_ck" CHECK ("identity"."email_changes"."outcome" in ('changed','cancelled','taken'))
);
--> statement-breakpoint
ALTER TABLE "identity"."confirmations" DROP CONSTRAINT "confirmations_action_ck";--> statement-breakpoint
ALTER TABLE "identity"."sessions" ADD COLUMN "new_device" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "identity"."email_changes" ADD CONSTRAINT "email_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "email_changes_open_uq" ON "identity"."email_changes" USING btree ("user_id") WHERE "identity"."email_changes"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "email_changes_due_idx" ON "identity"."email_changes" USING btree ("due_at") WHERE "identity"."email_changes"."ended_at" is null;--> statement-breakpoint
ALTER TABLE "identity"."confirmations" ADD CONSTRAINT "confirmations_action_ck" CHECK ("identity"."confirmations"."action" in ('data.download','account.delete','password.add','passkey.add','email.change'));