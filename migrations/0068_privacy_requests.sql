CREATE TABLE "privacy"."asks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"answer" text,
	"answered_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"answered_at" timestamp with time zone,
	CONSTRAINT "privacy_asks_status_ck" CHECK ("privacy"."asks"."status" in ('open','answered'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "privacy_asks_ref_uq" ON "privacy"."asks" USING btree ("ref");--> statement-breakpoint
CREATE INDEX "privacy_asks_user_idx" ON "privacy"."asks" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "privacy_asks_open_idx" ON "privacy"."asks" USING btree ("due_at") WHERE "privacy"."asks"."status" = 'open';