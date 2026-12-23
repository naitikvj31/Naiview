CREATE TABLE "support"."files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"case_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"size" integer NOT NULL,
	"store_key" text NOT NULL,
	"key_box" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "files_kind_ck" CHECK ("support"."files"."kind" in ('pdf','png','jpg','txt')),
	CONSTRAINT "files_size_ck" CHECK ("support"."files"."size" between 1 and 10485760)
);
--> statement-breakpoint
ALTER TABLE "support"."files" ADD CONSTRAINT "files_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "support"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "files_case_idx" ON "support"."files" USING btree ("case_id");--> statement-breakpoint
CREATE INDEX "files_created_idx" ON "support"."files" USING btree ("created_at");