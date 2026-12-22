CREATE SCHEMA "privacy";
--> statement-breakpoint
CREATE TABLE "identity"."confirmations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"action" text NOT NULL,
	"detail" jsonb NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "confirmations_action_ck" CHECK ("identity"."confirmations"."action" in ('data.download','account.delete'))
);
--> statement-breakpoint
CREATE TABLE "privacy"."data_exports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"parts" jsonb NOT NULL,
	"status" text NOT NULL,
	"store_key" text,
	"key_box" text,
	"size" integer,
	"created_at" timestamp with time zone NOT NULL,
	"ready_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	CONSTRAINT "data_exports_status_ck" CHECK ("privacy"."data_exports"."status" in ('preparing','ready','expired'))
);
--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "delete_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "delete_keep_reviews" boolean;--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "delete_reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "identity"."confirmations" ADD CONSTRAINT "confirmations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."confirmations" ADD CONSTRAINT "confirmations_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "identity"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "confirmations_user_idx" ON "identity"."confirmations" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "data_exports_user_idx" ON "privacy"."data_exports" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "data_exports_ready_idx" ON "privacy"."data_exports" USING btree ("expires_at") WHERE "privacy"."data_exports"."status" = 'ready';--> statement-breakpoint
CREATE INDEX "users_delete_at_idx" ON "identity"."users" USING btree ("delete_at") WHERE "identity"."users"."delete_at" is not null;