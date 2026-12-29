CREATE TABLE "commerce"."demo_hosts" (
	"vendor_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"link_enc" text,
	"demos_a_day" integer NOT NULL,
	"requests_a_day" integer,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "demo_hosts_vendor_id_user_id_pk" PRIMARY KEY("vendor_id","user_id"),
	CONSTRAINT "demo_hosts_caps_ck" CHECK ("commerce"."demo_hosts"."demos_a_day" between 0 and 20 and ("commerce"."demo_hosts"."requests_a_day" is null or "commerce"."demo_hosts"."requests_a_day" between 1 and 100))
);
--> statement-breakpoint
CREATE TABLE "commerce"."demo_hours" (
	"listing_id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid NOT NULL,
	"zone" text NOT NULL,
	"week" jsonb NOT NULL,
	"minutes" integer NOT NULL,
	"notice_hours" integer NOT NULL,
	"days_off" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "demo_hours_minutes_ck" CHECK ("commerce"."demo_hours"."minutes" in (15,30,45,60))
);
--> statement-breakpoint
CREATE TABLE "commerce"."demo_slots" (
	"host_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"demo_id" uuid NOT NULL,
	CONSTRAINT "demo_slots_host_id_at_pk" PRIMARY KEY("host_id","at"),
	CONSTRAINT "demo_slots_quarter_ck" CHECK (extract(epoch from "commerce"."demo_slots"."at")::bigint % 900 = 0)
);
--> statement-breakpoint
CREATE TABLE "commerce"."demos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"lead_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"buyer_id" uuid,
	"host_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'booked' NOT NULL,
	"cancelled_by" text,
	"version" integer DEFAULT 0 NOT NULL,
	"day_reminded_at" timestamp with time zone,
	"hour_reminded_at" timestamp with time zone,
	"asked_at" timestamp with time zone,
	"outcome" text,
	"outcome_by" uuid,
	"outcome_at" timestamp with time zone,
	"buyer_says" text,
	"buyer_said_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "demos_public_id_unique" UNIQUE("public_id"),
	CONSTRAINT "demos_lead_id_unique" UNIQUE("lead_id"),
	CONSTRAINT "demos_status_ck" CHECK ("commerce"."demos"."status" in ('booked','cancelled') and ("commerce"."demos"."status" = 'cancelled') = ("commerce"."demos"."cancelled_by" is not null)),
	CONSTRAINT "demos_cancelled_by_ck" CHECK ("commerce"."demos"."cancelled_by" in ('buyer','business')),
	CONSTRAINT "demos_outcome_ck" CHECK ("commerce"."demos"."outcome" in ('held','no_show','moved','cancelled')),
	CONSTRAINT "demos_buyer_says_ck" CHECK ("commerce"."demos"."buyer_says" in ('yes','no')),
	CONSTRAINT "demos_time_ck" CHECK ("commerce"."demos"."ends_at" > "commerce"."demos"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "commerce"."interest_choices" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"share" boolean NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce"."interest_visits" (
	"user_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"day" date NOT NULL,
	"domain" text NOT NULL,
	CONSTRAINT "interest_visits_user_id_listing_id_kind_day_pk" PRIMARY KEY("user_id","listing_id","kind","day"),
	CONSTRAINT "interest_visits_kind_ck" CHECK ("commerce"."interest_visits"."kind" in ('page','pricing','compare','alternatives','shortlist'))
);
--> statement-breakpoint
CREATE TABLE "commerce"."lead_hours" (
	"vendor_id" uuid PRIMARY KEY NOT NULL,
	"zone" text NOT NULL,
	"week" jsonb NOT NULL,
	"pass_on" boolean NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "commerce"."leads" ADD COLUMN "pass_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commerce"."leads" ADD COLUMN "pass_rule" uuid;--> statement-breakpoint
ALTER TABLE "commerce"."leads" ADD COLUMN "passed_by" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce"."demo_slots" ADD CONSTRAINT "demo_slots_demo_id_demos_id_fk" FOREIGN KEY ("demo_id") REFERENCES "commerce"."demos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce"."demos" ADD CONSTRAINT "demos_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "commerce"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "demo_hosts_user_idx" ON "commerce"."demo_hosts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "demo_slots_demo_idx" ON "commerce"."demo_slots" USING btree ("demo_id");--> statement-breakpoint
CREATE INDEX "demo_slots_at_idx" ON "commerce"."demo_slots" USING btree ("at");--> statement-breakpoint
CREATE INDEX "demos_host_time_idx" ON "commerce"."demos" USING btree ("host_id","starts_at");--> statement-breakpoint
CREATE INDEX "demos_buyer_idx" ON "commerce"."demos" USING btree ("buyer_id");--> statement-breakpoint
CREATE INDEX "demos_booked_idx" ON "commerce"."demos" USING btree ("starts_at") WHERE "commerce"."demos"."status" = 'booked';--> statement-breakpoint
CREATE INDEX "interest_visits_listing_idx" ON "commerce"."interest_visits" USING btree ("listing_id","day");--> statement-breakpoint
CREATE INDEX "interest_visits_day_idx" ON "commerce"."interest_visits" USING btree ("day");--> statement-breakpoint
CREATE INDEX "leads_pass_idx" ON "commerce"."leads" USING btree ("pass_at") WHERE "commerce"."leads"."pass_at" is not null;