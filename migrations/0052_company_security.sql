CREATE TABLE "vendors"."vendor_domains" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid NOT NULL,
	"domain" text NOT NULL,
	"record" text NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"added_by" uuid NOT NULL,
	"added_at" timestamp with time zone NOT NULL,
	"checked_at" timestamp with time zone,
	"proved_at" timestamp with time zone,
	"missing_since" timestamp with time zone,
	CONSTRAINT "vendor_domains_domain_unique" UNIQUE("domain"),
	CONSTRAINT "vendor_domains_state_ck" CHECK ("vendors"."vendor_domains"."state" in ('waiting','proved','not_found'))
);
--> statement-breakpoint
CREATE TABLE "vendors"."vendor_security" (
	"vendor_id" uuid PRIMARY KEY NOT NULL,
	"everyone_step" boolean DEFAULT false NOT NULL,
	"stay_days" smallint,
	"idle_minutes" smallint,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "vendor_security_days_ck" CHECK ("vendors"."vendor_security"."stay_days" is null or "vendors"."vendor_security"."stay_days" between 1 and 30),
	CONSTRAINT "vendor_security_idle_ck" CHECK ("vendors"."vendor_security"."idle_minutes" is null or "vendors"."vendor_security"."idle_minutes" between 15 and 240)
);
--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "session_days" smallint;--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "idle_minutes" smallint;--> statement-breakpoint
ALTER TABLE "vendors"."vendor_members" ADD COLUMN "step_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vendors"."vendor_domains" ADD CONSTRAINT "vendor_domains_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "vendors"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors"."vendor_security" ADD CONSTRAINT "vendor_security_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "vendors"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendor_domains_vendor_idx" ON "vendors"."vendor_domains" USING btree ("vendor_id");