CREATE SCHEMA "automations";
--> statement-breakpoint
CREATE TABLE "automations"."alerts" (
	"vendor_id" uuid PRIMARY KEY NOT NULL,
	"sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automations"."asked" (
	"listing_id" uuid NOT NULL,
	"email_hash" text NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automations"."automations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"name" text NOT NULL,
	"trigger" text NOT NULL,
	"setting" jsonb NOT NULL,
	"checks" jsonb NOT NULL,
	"wait_hours" smallint NOT NULL,
	"actions" jsonb NOT NULL,
	"enabled" boolean NOT NULL,
	"enabled_at" timestamp with time zone,
	"zone" text NOT NULL,
	"next_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "automations_trigger_ck" CHECK ("automations"."automations"."trigger" in ('order','review','waiting','decided','earned','request','weekly')),
	CONSTRAINT "automations_wait_ck" CHECK ("automations"."automations"."wait_hours" between 0 and 720),
	CONSTRAINT "automations_actions_ck" CHECK (jsonb_array_length("automations"."automations"."actions") between 1 and 2),
	CONSTRAINT "automations_invite_ck" CHECK ("automations"."automations"."trigger" = 'order' or not "automations"."automations"."actions" @> '[{"kind":"invite"}]'::jsonb),
	CONSTRAINT "automations_checks_ck" CHECK ("automations"."automations"."trigger" = 'order' or "automations"."automations"."checks" = '{}'::jsonb),
	CONSTRAINT "automations_stars_ck" CHECK ("automations"."automations"."setting" -> 'stars' is null or ("automations"."automations"."trigger" = 'review' and jsonb_array_length("automations"."automations"."actions") = 1 and "automations"."automations"."actions" @> '[{"kind":"email"}]'::jsonb))
);
--> statement-breakpoint
CREATE TABLE "automations"."hooks" (
	"listing_id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid NOT NULL,
	"url_enc" text NOT NULL,
	"host" text NOT NULL,
	"secret_enc" text NOT NULL,
	"prev_secret_enc" text,
	"prev_until" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automations"."order_keys" (
	"listing_id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid NOT NULL,
	"key_hash" text NOT NULL,
	"prev_key_hash" text,
	"prev_until" timestamp with time zone,
	"last4" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "order_keys_key_hash_unique" UNIQUE("key_hash"),
	CONSTRAINT "order_keys_prev_key_hash_unique" UNIQUE("prev_key_hash")
);
--> statement-breakpoint
CREATE TABLE "automations"."orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"ref_hash" text NOT NULL,
	"ref_enc" text NOT NULL,
	"email_hash" text,
	"customer_enc" text,
	"facts" jsonb NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"wiped_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "automations"."runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"automation_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"name" text NOT NULL,
	"run_key" text NOT NULL,
	"spec" jsonb NOT NULL,
	"zone" text NOT NULL,
	"subject" jsonb NOT NULL,
	"order_id" uuid,
	"state" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone NOT NULL,
	"next_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"claimed_until" timestamp with time zone,
	CONSTRAINT "runs_key_uq" UNIQUE("automation_id","run_key"),
	CONSTRAINT "runs_state_ck" CHECK ("automations"."runs"."state" in ('waiting','done','failed','skipped'))
);
--> statement-breakpoint
CREATE TABLE "automations"."steps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"n" smallint NOT NULL,
	"kind" text NOT NULL,
	"state" text NOT NULL,
	"tries" smallint DEFAULT 0 NOT NULL,
	"next_at" timestamp with time zone,
	"note" text,
	"fix" text,
	"code" integer,
	"told" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"done_at" timestamp with time zone,
	CONSTRAINT "steps_run_uq" UNIQUE("run_id","n"),
	CONSTRAINT "steps_state_ck" CHECK ("automations"."steps"."state" in ('waiting','done','failed','skipped')),
	CONSTRAINT "steps_kind_ck" CHECK ("automations"."steps"."kind" in ('email','invite','webhook'))
);
--> statement-breakpoint
ALTER TABLE "automations"."steps" ADD CONSTRAINT "steps_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "automations"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asked_person_idx" ON "automations"."asked" USING btree ("email_hash","listing_id","at");--> statement-breakpoint
CREATE INDEX "asked_at_idx" ON "automations"."asked" USING btree ("at");--> statement-breakpoint
CREATE INDEX "automations_listing_idx" ON "automations"."automations" USING btree ("listing_id","created_at");--> statement-breakpoint
CREATE INDEX "automations_vendor_idx" ON "automations"."automations" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "automations_weekly_idx" ON "automations"."automations" USING btree ("next_at") WHERE "automations"."automations"."enabled" and "automations"."automations"."next_at" is not null;--> statement-breakpoint
CREATE INDEX "hooks_vendor_idx" ON "automations"."hooks" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "order_keys_vendor_idx" ON "automations"."order_keys" USING btree ("vendor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_ref_uq" ON "automations"."orders" USING btree ("listing_id","ref_hash");--> statement-breakpoint
CREATE INDEX "orders_email_idx" ON "automations"."orders" USING btree ("email_hash") WHERE "automations"."orders"."email_hash" is not null;--> statement-breakpoint
CREATE INDEX "orders_received_idx" ON "automations"."orders" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "runs_due_idx" ON "automations"."runs" USING btree ("next_at") WHERE "automations"."runs"."state" = 'waiting';--> statement-breakpoint
CREATE INDEX "runs_listing_idx" ON "automations"."runs" USING btree ("listing_id","created_at");--> statement-breakpoint
CREATE INDEX "runs_vendor_started_idx" ON "automations"."runs" USING btree ("vendor_id","started_at");--> statement-breakpoint
CREATE INDEX "runs_order_idx" ON "automations"."runs" USING btree ("order_id") WHERE "automations"."runs"."order_id" is not null;