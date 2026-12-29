CREATE SCHEMA "sales";
--> statement-breakpoint
CREATE TABLE "sales"."contacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"lead_id" uuid NOT NULL,
	"name_enc" text NOT NULL,
	"job_enc" text,
	"email_enc" text,
	"email_hash" text,
	"phone_enc" text,
	"phone_hash" text,
	"source" text NOT NULL,
	"reason" text NOT NULL,
	"email_consent" text,
	"phone_consent" text,
	"consent_at" timestamp with time zone,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sales_contacts_address_ck" CHECK ("sales"."contacts"."email_hash" is not null or "sales"."contacts"."phone_hash" is not null),
	CONSTRAINT "sales_contacts_pairs_ck" CHECK (("sales"."contacts"."email_enc" is null) = ("sales"."contacts"."email_hash" is null) and ("sales"."contacts"."phone_enc" is null) = ("sales"."contacts"."phone_hash" is null)),
	CONSTRAINT "sales_contacts_consent_ck" CHECK (("sales"."contacts"."email_consent" is null or "sales"."contacts"."email_hash" is not null) and ("sales"."contacts"."phone_consent" is null or "sales"."contacts"."phone_hash" is not null) and ("sales"."contacts"."consent_at" is not null) = ("sales"."contacts"."email_consent" is not null or "sales"."contacts"."phone_consent" is not null))
);
--> statement-breakpoint
CREATE TABLE "sales"."do_not_contact" (
	"hash" text PRIMARY KEY NOT NULL,
	"added_by" uuid,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales"."leads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"company" text NOT NULL,
	"domain" text NOT NULL,
	"stage" text NOT NULL,
	"lost_reason" text,
	"owner_id" uuid NOT NULL,
	"value_cents" integer NOT NULL,
	"next" text,
	"next_on" date,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_activity_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "leads_ref_unique" UNIQUE("ref"),
	CONSTRAINT "sales_leads_stage_ck" CHECK ("sales"."leads"."stage" in ('new','contacted','demo_booked','proposal_sent','won','lost')),
	CONSTRAINT "sales_leads_lost_ck" CHECK (("sales"."leads"."stage" = 'lost') = ("sales"."leads"."lost_reason" is not null)),
	CONSTRAINT "sales_leads_closed_ck" CHECK (("sales"."leads"."stage" in ('won','lost')) = ("sales"."leads"."closed_at" is not null)),
	CONSTRAINT "sales_leads_value_ck" CHECK ("sales"."leads"."value_cents" >= 0),
	CONSTRAINT "sales_leads_next_ck" CHECK (("sales"."leads"."next" is null) = ("sales"."leads"."next_on" is null))
);
--> statement-breakpoint
CREATE TABLE "sales"."notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"lead_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body_enc" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales"."proposals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"lead_id" uuid NOT NULL,
	"contact_id" uuid,
	"plan" text NOT NULL,
	"cycle" text NOT NULL,
	"products" smallint NOT NULL,
	"discount" smallint NOT NULL,
	"list_cents" integer NOT NULL,
	"price_cents" integer NOT NULL,
	"status" text NOT NULL,
	"asked_by" uuid NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"manager_by" uuid,
	"admin_by" uuid,
	"refused_by" uuid,
	"sent_by" uuid,
	"sent_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"decline_reason" text,
	CONSTRAINT "proposals_ref_unique" UNIQUE("ref"),
	CONSTRAINT "sales_proposals_status_ck" CHECK ("sales"."proposals"."status" in ('waiting','ready','sent','accepted','declined','refused','withdrawn','expired')),
	CONSTRAINT "sales_proposals_offer_ck" CHECK ("sales"."proposals"."cycle" in ('monthly','yearly') and "sales"."proposals"."products" > 0 and "sales"."proposals"."price_cents" between 0 and "sales"."proposals"."list_cents"),
	CONSTRAINT "sales_proposals_discount_ck" CHECK ("sales"."proposals"."discount" between 0 and 30),
	CONSTRAINT "sales_proposals_people_ck" CHECK (("sales"."proposals"."manager_by" is null or "sales"."proposals"."manager_by" <> "sales"."proposals"."asked_by") and ("sales"."proposals"."admin_by" is null or "sales"."proposals"."admin_by" <> "sales"."proposals"."asked_by") and ("sales"."proposals"."admin_by" is null or "sales"."proposals"."manager_by" is null or "sales"."proposals"."admin_by" <> "sales"."proposals"."manager_by")),
	CONSTRAINT "sales_proposals_approved_ck" CHECK (("sales"."proposals"."status" not in ('ready','sent','accepted','declined','expired') and "sales"."proposals"."sent_at" is null) or (("sales"."proposals"."discount" <= 10 or "sales"."proposals"."manager_by" is not null) and ("sales"."proposals"."discount" <= 20 or "sales"."proposals"."admin_by" is not null))),
	CONSTRAINT "sales_proposals_sent_ck" CHECK (("sales"."proposals"."sent_at" is null) = ("sales"."proposals"."expires_at" is null) and ("sales"."proposals"."status" not in ('sent','accepted','declined','expired') or "sales"."proposals"."sent_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "sales"."targets" (
	"month" text PRIMARY KEY NOT NULL,
	"cents" integer NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales"."contacts" ADD CONSTRAINT "contacts_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "sales"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."notes" ADD CONSTRAINT "notes_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "sales"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."proposals" ADD CONSTRAINT "proposals_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "sales"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."proposals" ADD CONSTRAINT "proposals_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "sales"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_contacts_lead_email_uq" ON "sales"."contacts" USING btree ("lead_id","email_hash");--> statement-breakpoint
CREATE INDEX "sales_contacts_email_idx" ON "sales"."contacts" USING btree ("email_hash");--> statement-breakpoint
CREATE INDEX "sales_contacts_phone_idx" ON "sales"."contacts" USING btree ("phone_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_leads_open_domain_uq" ON "sales"."leads" USING btree ("domain") WHERE "sales"."leads"."stage" not in ('won','lost');--> statement-breakpoint
CREATE INDEX "sales_leads_activity_idx" ON "sales"."leads" USING btree ("last_activity_at");--> statement-breakpoint
CREATE INDEX "sales_leads_closed_idx" ON "sales"."leads" USING btree ("closed_at");--> statement-breakpoint
CREATE INDEX "sales_notes_lead_idx" ON "sales"."notes" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE INDEX "sales_notes_created_idx" ON "sales"."notes" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_proposals_open_uq" ON "sales"."proposals" USING btree ("lead_id") WHERE "sales"."proposals"."status" in ('waiting','ready','sent');--> statement-breakpoint
CREATE INDEX "sales_proposals_lead_idx" ON "sales"."proposals" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "sales_proposals_contact_idx" ON "sales"."proposals" USING btree ("contact_id");--> statement-breakpoint
ALTER TABLE "staff"."access_reviews" ADD CONSTRAINT "staff_access_reviews_sales_apart_ck" CHECK (not ((roles @> '["sales"]' or roles @> '["sales_manager"]') and (roles @> '["moderator"]' or roles @> '["senior_moderator"]' or roles @> '["trust_lead"]' or roles @> '["support"]')));--> statement-breakpoint
ALTER TABLE "staff"."members" ADD CONSTRAINT "staff_members_sales_apart_ck" CHECK (not ((roles @> '["sales"]' or roles @> '["sales_manager"]') and (roles @> '["moderator"]' or roles @> '["senior_moderator"]' or roles @> '["trust_lead"]' or roles @> '["support"]')));