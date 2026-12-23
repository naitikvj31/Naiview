CREATE SCHEMA "status";
--> statement-breakpoint
CREATE TABLE "status"."incident_updates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"incident_id" uuid NOT NULL,
	"state" text NOT NULL,
	"body" text NOT NULL,
	"staff_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "status"."incidents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"impact" text,
	"parts" jsonb NOT NULL,
	"state" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"review" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "incidents_kind_ck" CHECK ("status"."incidents"."kind" in ('incident','maintenance')),
	CONSTRAINT "incidents_impact_ck" CHECK (("status"."incidents"."kind" = 'incident' and "status"."incidents"."impact" in ('slow','partial','down')) or ("status"."incidents"."kind" = 'maintenance' and "status"."incidents"."impact" is null)),
	CONSTRAINT "incidents_state_ck" CHECK (("status"."incidents"."kind" = 'incident' and "status"."incidents"."state" in ('investigating','identified','monitoring','resolved')) or ("status"."incidents"."kind" = 'maintenance' and "status"."incidents"."state" is null))
);
--> statement-breakpoint
ALTER TABLE "status"."incident_updates" ADD CONSTRAINT "incident_updates_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "status"."incidents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "incident_updates_incident_idx" ON "status"."incident_updates" USING btree ("incident_id","at");--> statement-breakpoint
CREATE INDEX "incidents_starts_idx" ON "status"."incidents" USING btree ("starts_at");