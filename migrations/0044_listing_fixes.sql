CREATE TABLE "catalog"."listing_fixes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"listing_id" uuid NOT NULL,
	"user_id" uuid,
	"field" text NOT NULL,
	"shown" text,
	"suggested" text NOT NULL,
	"source_url" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"answered_by" uuid,
	"answered_at" timestamp with time zone,
	"answer" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"note" text,
	"note_shown" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "listing_fixes_ref_unique" UNIQUE("ref"),
	CONSTRAINT "listing_fixes_field_ck" CHECK ("catalog"."listing_fixes"."field" in ('price','features','company','other')),
	CONSTRAINT "listing_fixes_status_ck" CHECK ("catalog"."listing_fixes"."status" in ('open','fixed','kept','right','changed'))
);
--> statement-breakpoint
CREATE INDEX "listing_fixes_listing_idx" ON "catalog"."listing_fixes" USING btree ("listing_id","status");--> statement-breakpoint
CREATE INDEX "listing_fixes_due_idx" ON "catalog"."listing_fixes" USING btree ("due_at") WHERE "catalog"."listing_fixes"."status" in ('open','kept');--> statement-breakpoint
CREATE INDEX "listing_fixes_user_idx" ON "catalog"."listing_fixes" USING btree ("user_id");