CREATE TABLE "identity"."account_appeals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"locked_at" timestamp with time zone NOT NULL,
	"locked_by" uuid,
	"lock_reason" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"outcome" text,
	"answer" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	CONSTRAINT "account_appeals_public_id_unique" UNIQUE("public_id"),
	CONSTRAINT "account_appeals_outcome_ck" CHECK ("identity"."account_appeals"."outcome" in ('unlocked','kept'))
);
--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "locked_by" uuid;--> statement-breakpoint
ALTER TABLE "identity"."account_appeals" ADD CONSTRAINT "account_appeals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_appeals_lock_uq" ON "identity"."account_appeals" USING btree ("user_id","locked_at");--> statement-breakpoint
CREATE INDEX "account_appeals_open_idx" ON "identity"."account_appeals" USING btree ("due_at") WHERE "identity"."account_appeals"."outcome" is null;