CREATE SCHEMA "support";
--> statement-breakpoint
CREATE TABLE "support"."cases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"user_id" uuid NOT NULL,
	"vendor_id" uuid,
	"business" text,
	"product" text,
	"topic" text NOT NULL,
	"subject" text NOT NULL,
	"urgent" text,
	"status" text DEFAULT 'open' NOT NULL,
	"status_at" timestamp with time zone NOT NULL,
	"team" text,
	"agent_id" uuid,
	"due_at" timestamp with time zone,
	"first_reply_at" timestamp with time zone,
	"manager_at" timestamp with time zone,
	"manager_why" text,
	"zone" text NOT NULL,
	"rating" smallint,
	"rating_text" text,
	"rated_at" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	"asked_rating_at" timestamp with time zone,
	"warned_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cases_ref_unique" UNIQUE("ref"),
	CONSTRAINT "cases_status_ck" CHECK ("support"."cases"."status" in ('open','waiting','solved','closed')),
	CONSTRAINT "cases_topic_ck" CHECK ("support"."cases"."topic" in ('widgets','reviews','removal','account','broken','my_review','scam')),
	CONSTRAINT "cases_urgent_ck" CHECK ("support"."cases"."urgent" is null or "support"."cases"."urgent" in ('takeover','down','widget')),
	CONSTRAINT "cases_team_ck" CHECK ("support"."cases"."team" is null or "support"."cases"."team" in ('security','billing','trust','engineering','legal')),
	CONSTRAINT "cases_rating_ck" CHECK ("support"."cases"."rating" is null or "support"."cases"."rating" between 1 and 5),
	CONSTRAINT "cases_due_ck" CHECK (("support"."cases"."status" = 'open') = ("support"."cases"."due_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "support"."messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"case_id" uuid NOT NULL,
	"author" text NOT NULL,
	"staff_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "messages_author_ck" CHECK ("support"."messages"."author" in ('requester','staff','note'))
);
--> statement-breakpoint
ALTER TABLE "support"."messages" ADD CONSTRAINT "messages_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "support"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cases_user_idx" ON "support"."cases" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "cases_status_idx" ON "support"."cases" USING btree ("status","status_at");--> statement-breakpoint
CREATE INDEX "cases_open_idx" ON "support"."cases" USING btree ("due_at") WHERE "support"."cases"."status" = 'open';--> statement-breakpoint
CREATE INDEX "messages_case_idx" ON "support"."messages" USING btree ("case_id","created_at");