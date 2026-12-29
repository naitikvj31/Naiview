CREATE SCHEMA "api";
--> statement-breakpoint
CREATE TABLE "api"."keys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid NOT NULL,
	"name" text NOT NULL,
	"scopes" text[] NOT NULL,
	"key_hash" text NOT NULL,
	"prev_key_hash" text,
	"prev_until" timestamp with time zone,
	"last4" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"replaced_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	CONSTRAINT "keys_key_hash_unique" UNIQUE("key_hash"),
	CONSTRAINT "keys_prev_key_hash_unique" UNIQUE("prev_key_hash"),
	CONSTRAINT "api_keys_scopes_ck" CHECK (cardinality("api"."keys"."scopes") > 0 and "api"."keys"."scopes" <@ array['listings:read','reviews:read','leads:read','invites:write','conversions:write']::text[]),
	CONSTRAINT "api_keys_prev_ck" CHECK (("api"."keys"."prev_key_hash" is null) = ("api"."keys"."prev_until" is null))
);
--> statement-breakpoint
CREATE TABLE "api"."requests" (
	"key_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"id" uuid NOT NULL,
	"body_hash" text NOT NULL,
	"status" smallint,
	"answer" jsonb,
	"created_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "requests_key_id_request_hash_pk" PRIMARY KEY("key_id","request_hash")
);
--> statement-breakpoint
CREATE TABLE "commerce"."conversions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"click_id" text NOT NULL,
	"listing_id" uuid NOT NULL,
	"event" text NOT NULL,
	"value_cents" integer,
	"occurred_at" timestamp with time zone NOT NULL,
	"reported_at" timestamp with time zone NOT NULL,
	"via" text NOT NULL,
	CONSTRAINT "conversions_event_ck" CHECK ("commerce"."conversions"."event" in ('trial_started','demo_booked','paid')),
	CONSTRAINT "conversions_via_ck" CHECK ("commerce"."conversions"."via" in ('api','csv')),
	CONSTRAINT "conversions_value_ck" CHECK ("commerce"."conversions"."value_cents" is null or "commerce"."conversions"."value_cents" between 0 and 100000000)
);
--> statement-breakpoint
ALTER TABLE "api"."requests" ADD CONSTRAINT "requests_key_id_keys_id_fk" FOREIGN KEY ("key_id") REFERENCES "api"."keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_keys_vendor_idx" ON "api"."keys" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "api_requests_created_idx" ON "api"."requests" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "conversions_once_uq" ON "commerce"."conversions" USING btree ("click_id","event");--> statement-breakpoint
CREATE INDEX "conversions_listing_idx" ON "commerce"."conversions" USING btree ("listing_id","occurred_at");--> statement-breakpoint
CREATE INDEX "conversions_reported_idx" ON "commerce"."conversions" USING btree ("reported_at");