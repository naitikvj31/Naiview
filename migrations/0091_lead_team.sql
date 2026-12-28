CREATE TABLE "commerce"."lead_rule_people" (
	"rule_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"last_turn" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "lead_rule_people_rule_id_user_id_pk" PRIMARY KEY("rule_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "commerce"."lead_rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"size" text,
	"language" text,
	"listing_id" uuid,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "commerce"."leads" ADD COLUMN "assigned_to" uuid;--> statement-breakpoint
ALTER TABLE "commerce"."leads" ADD COLUMN "follow_up_on" date;--> statement-breakpoint
ALTER TABLE "commerce"."leads" ADD COLUMN "note_enc" text;--> statement-breakpoint
ALTER TABLE "commerce"."lead_rule_people" ADD CONSTRAINT "lead_rule_people_rule_id_lead_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "commerce"."lead_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_rule_people_user_idx" ON "commerce"."lead_rule_people" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "lead_rules_vendor_idx" ON "commerce"."lead_rules" USING btree ("vendor_id","position");--> statement-breakpoint
CREATE INDEX "leads_assigned_idx" ON "commerce"."leads" USING btree ("assigned_to") WHERE "commerce"."leads"."assigned_to" is not null;--> statement-breakpoint
ALTER TABLE "commerce"."leads" ADD CONSTRAINT "leads_note_ck" CHECK ("commerce"."leads"."details_enc" is not null or ("commerce"."leads"."note_enc" is null and "commerce"."leads"."follow_up_on" is null));