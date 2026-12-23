CREATE TABLE "staff"."access_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"member_id" uuid NOT NULL,
	"quarter" text NOT NULL,
	"roles" jsonb NOT NULL,
	"reviewed_by" uuid NOT NULL,
	"reviewed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "staff"."access_reviews" ADD CONSTRAINT "access_reviews_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "staff"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "staff_access_reviews_member_quarter_uq" ON "staff"."access_reviews" USING btree ("member_id","quarter");