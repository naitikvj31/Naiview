CREATE TABLE "safety"."incident_steps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"incident_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"step" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"staff_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "safety"."security_incidents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "safety"."security_incidents_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"impact" text DEFAULT '' NOT NULL,
	"severity" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"breach" text NOT NULL,
	"noticed_at" timestamp with time zone NOT NULL,
	"breach_at" timestamp with time zone,
	"told" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"lead_id" uuid NOT NULL,
	"comms_id" uuid,
	"scribe_id" uuid,
	"contained_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"review" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "security_incidents_number_unique" UNIQUE("number"),
	CONSTRAINT "security_incidents_severity_ck" CHECK ("safety"."security_incidents"."severity" in ('sev1','sev2','sev3','sev4')),
	CONSTRAINT "security_incidents_state_ck" CHECK ("safety"."security_incidents"."state" in ('open','contained','closed')),
	CONSTRAINT "security_incidents_breach_ck" CHECK ("safety"."security_incidents"."breach" in ('unknown','no','yes'))
);
--> statement-breakpoint
ALTER TABLE "safety"."incident_steps" ADD CONSTRAINT "incident_steps_incident_id_security_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "safety"."security_incidents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "incident_steps_incident_idx" ON "safety"."incident_steps" USING btree ("incident_id","at");--> statement-breakpoint
CREATE INDEX "security_incidents_closed_idx" ON "safety"."security_incidents" USING btree ("closed_at") WHERE "safety"."security_incidents"."state" = 'closed';