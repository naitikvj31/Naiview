CREATE TABLE "vendors"."team_invites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"email_hash" text NOT NULL,
	"email_enc" text NOT NULL,
	"first_name_enc" text NOT NULL,
	"role" text NOT NULL,
	"invited_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by" uuid,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "team_invites_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "team_invites_role_ck" CHECK ("vendors"."team_invites"."role" in ('admin','editor','analyst','billing'))
);
--> statement-breakpoint
ALTER TABLE "vendors"."team_invites" ADD CONSTRAINT "team_invites_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "vendors"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "team_invites_open_uq" ON "vendors"."team_invites" USING btree ("vendor_id","email_hash") WHERE "vendors"."team_invites"."used_at" is null and "vendors"."team_invites"."cancelled_at" is null;--> statement-breakpoint
CREATE INDEX "team_invites_vendor_idx" ON "vendors"."team_invites" USING btree ("vendor_id","created_at");