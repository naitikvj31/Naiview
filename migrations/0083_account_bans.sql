CREATE TABLE "identity"."account_bans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"note" text NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"asked_by" uuid NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"appeal_body" text,
	"appealed_at" timestamp with time zone,
	"appeal_due_at" timestamp with time zone,
	"appeal_outcome" text,
	"appeal_answer" text,
	"appeal_decided_by" uuid,
	"appeal_decided_at" timestamp with time zone,
	CONSTRAINT "account_bans_public_id_unique" UNIQUE("public_id"),
	CONSTRAINT "account_bans_reason_ck" CHECK ("identity"."account_bans"."reason" in ('fake','ring','abuse','impersonation','repeated')),
	CONSTRAINT "account_bans_state_ck" CHECK ("identity"."account_bans"."state" in ('waiting','banned','sent_back','lifted')),
	CONSTRAINT "account_bans_decided_ck" CHECK (("identity"."account_bans"."state" = 'waiting') = ("identity"."account_bans"."decided_by" is null)),
	CONSTRAINT "account_bans_two_people_ck" CHECK ("identity"."account_bans"."state" not in ('banned','lifted') or "identity"."account_bans"."decided_by" <> "identity"."account_bans"."asked_by"),
	CONSTRAINT "account_bans_appeal_ck" CHECK ("identity"."account_bans"."appeal_outcome" is null or ("identity"."account_bans"."appeal_outcome" in ('lifted','kept') and "identity"."account_bans"."appeal_decided_by" is not null and "identity"."account_bans"."appeal_decided_by" <> "identity"."account_bans"."asked_by" and "identity"."account_bans"."appeal_decided_by" <> "identity"."account_bans"."decided_by")),
	CONSTRAINT "account_bans_lifted_ck" CHECK ("identity"."account_bans"."state" <> 'lifted' or "identity"."account_bans"."appeal_outcome" = 'lifted')
);
--> statement-breakpoint
ALTER TABLE "identity"."account_bans" ADD CONSTRAINT "account_bans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_bans_one_waiting_uq" ON "identity"."account_bans" USING btree ("user_id") WHERE "identity"."account_bans"."state" = 'waiting';--> statement-breakpoint
CREATE UNIQUE INDEX "account_bans_one_standing_uq" ON "identity"."account_bans" USING btree ("user_id") WHERE "identity"."account_bans"."state" = 'banned';--> statement-breakpoint
CREATE INDEX "account_bans_appeals_idx" ON "identity"."account_bans" USING btree ("appeal_due_at") WHERE "identity"."account_bans"."appealed_at" is not null and "identity"."account_bans"."appeal_outcome" is null;