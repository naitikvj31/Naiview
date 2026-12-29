CREATE TABLE "vendors"."agencies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"domain" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"removed_by" uuid,
	"remove_reason" text,
	CONSTRAINT "agencies_domain_unique" UNIQUE("domain"),
	CONSTRAINT "agencies_status_ck" CHECK ("vendors"."agencies"."status" in ('active','closed','removed')),
	CONSTRAINT "agencies_removed_ck" CHECK ("vendors"."agencies"."status" <> 'removed' or ("vendors"."agencies"."removed_by" is not null and "vendors"."agencies"."remove_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "vendors"."agency_access" (
	"id" uuid PRIMARY KEY NOT NULL,
	"agency_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"asked" text[] NOT NULL,
	"tasks" text[] DEFAULT '{}' NOT NULL,
	"reason" text NOT NULL,
	"asked_by" uuid NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"answer_by" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"started_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"ended_how" text,
	CONSTRAINT "agency_access_status_ck" CHECK ("vendors"."agency_access"."status" in ('waiting','active','declined','expired','withdrawn','ended')),
	CONSTRAINT "agency_access_asked_ck" CHECK (cardinality("vendors"."agency_access"."asked") > 0 and "vendors"."agency_access"."asked" <@ array['invites','replies','widgets','reports']),
	CONSTRAINT "agency_access_tasks_ck" CHECK ("vendors"."agency_access"."tasks" <@ array['invites','replies','widgets','reports']),
	CONSTRAINT "agency_access_active_ck" CHECK ("vendors"."agency_access"."status" <> 'active' or (cardinality("vendors"."agency_access"."tasks") > 0 and "vendors"."agency_access"."decided_by" is not null and "vendors"."agency_access"."started_at" is not null and "vendors"."agency_access"."ends_at" is not null)),
	CONSTRAINT "agency_access_reason_ck" CHECK (char_length("vendors"."agency_access"."reason") between 20 and 300)
);
--> statement-breakpoint
CREATE TABLE "vendors"."agency_members" (
	"agency_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"left_at" timestamp with time zone,
	CONSTRAINT "agency_members_agency_id_user_id_pk" PRIMARY KEY("agency_id","user_id"),
	CONSTRAINT "agency_members_role_ck" CHECK ("vendors"."agency_members"."role" in ('owner','member')),
	CONSTRAINT "agency_members_status_ck" CHECK ("vendors"."agency_members"."status" in ('active','requested','removed'))
);
--> statement-breakpoint
ALTER TABLE "vendors"."agency_access" ADD CONSTRAINT "agency_access_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "vendors"."agencies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors"."agency_access" ADD CONSTRAINT "agency_access_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "vendors"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors"."agency_members" ADD CONSTRAINT "agency_members_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "vendors"."agencies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agency_access_open_uq" ON "vendors"."agency_access" USING btree ("agency_id","vendor_id") WHERE "vendors"."agency_access"."status" in ('waiting','active');--> statement-breakpoint
CREATE INDEX "agency_access_vendor_idx" ON "vendors"."agency_access" USING btree ("vendor_id","status");--> statement-breakpoint
CREATE INDEX "agency_access_agency_idx" ON "vendors"."agency_access" USING btree ("agency_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "agency_members_one_uq" ON "vendors"."agency_members" USING btree ("user_id") WHERE "vendors"."agency_members"."status" in ('active','requested');--> statement-breakpoint
CREATE INDEX "audit_log_agency_idx" ON "platform"."audit_log" USING btree (("detail"->>'agencyAccess'),"seq") WHERE ("platform"."audit_log"."detail"->>'agencyAccess') is not null;