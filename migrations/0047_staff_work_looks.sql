CREATE TABLE "staff"."work_looks" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"seen_seq" bigint NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	"prev_seq" bigint,
	"prev_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "staff"."work_looks" ADD CONSTRAINT "work_looks_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "staff"."members"("id") ON DELETE cascade ON UPDATE no action;