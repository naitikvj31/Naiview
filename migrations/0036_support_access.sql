CREATE TABLE "support"."access" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid NOT NULL,
	"case_ref" text NOT NULL,
	"area" text NOT NULL,
	"status" text NOT NULL,
	"asked_by" uuid,
	"asked_at" timestamp with time zone,
	"granted_by" uuid,
	"started_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"ended_how" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "access_area_ck" CHECK ("support"."access"."area" in ('widgets','dashboard')),
	CONSTRAINT "access_status_ck" CHECK ("support"."access"."status" in ('asked','active','ended')),
	CONSTRAINT "access_active_ck" CHECK ("support"."access"."status" = 'asked' or ("support"."access"."started_at" is not null and "support"."access"."ends_at" is not null and "support"."access"."granted_by" is not null))
);
--> statement-breakpoint
CREATE TABLE "support"."access_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"access_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"page" text NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "support"."access_log" ADD CONSTRAINT "access_log_access_id_access_id_fk" FOREIGN KEY ("access_id") REFERENCES "support"."access"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "access_vendor_idx" ON "support"."access" USING btree ("vendor_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "access_one_active_idx" ON "support"."access" USING btree ("vendor_id") WHERE "support"."access"."status" = 'active';--> statement-breakpoint
CREATE INDEX "access_log_access_idx" ON "support"."access_log" USING btree ("access_id","at");