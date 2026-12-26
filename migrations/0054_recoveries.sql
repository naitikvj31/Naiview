CREATE TABLE "privacy"."recoveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"user_id" uuid NOT NULL,
	"lost" text NOT NULL,
	"state" text NOT NULL,
	"owner" boolean DEFAULT false NOT NULL,
	"choices" jsonb NOT NULL,
	"answer" text NOT NULL,
	"wrong" smallint DEFAULT 0 NOT NULL,
	"token_hash" text NOT NULL,
	"device" text NOT NULL,
	"country" text,
	"case_ref" text,
	"created_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"ended_by" text,
	CONSTRAINT "recoveries_ref_unique" UNIQUE("ref"),
	CONSTRAINT "recoveries_lost_ck" CHECK ("privacy"."recoveries"."lost" in ('second_step','taken')),
	CONSTRAINT "recoveries_state_ck" CHECK ("privacy"."recoveries"."state" in ('asking','person','waiting','stopped','declined','done')),
	CONSTRAINT "recoveries_wrong_ck" CHECK ("privacy"."recoveries"."wrong" between 0 and 2)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "recoveries_open_uq" ON "privacy"."recoveries" USING btree ("user_id") WHERE "privacy"."recoveries"."state" in ('asking','person','waiting');--> statement-breakpoint
CREATE INDEX "recoveries_due_idx" ON "privacy"."recoveries" USING btree ("due_at") WHERE "privacy"."recoveries"."state" = 'waiting';--> statement-breakpoint
CREATE INDEX "recoveries_token_idx" ON "privacy"."recoveries" USING btree ("token_hash");