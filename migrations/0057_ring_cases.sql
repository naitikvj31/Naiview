CREATE TABLE "trust"."ring_cases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"hash" text NOT NULL,
	"lock_accounts" boolean NOT NULL,
	"take_down" boolean NOT NULL,
	"note" text NOT NULL,
	"user_ids" jsonb NOT NULL,
	"review_ids" jsonb NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"asked_by" uuid NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"result" jsonb,
	CONSTRAINT "ring_cases_kind_ck" CHECK ("trust"."ring_cases"."kind" in ('network','device')),
	CONSTRAINT "ring_cases_state_ck" CHECK ("trust"."ring_cases"."state" in ('waiting','approved','sent_back')),
	CONSTRAINT "ring_cases_act_ck" CHECK ("trust"."ring_cases"."lock_accounts" or "trust"."ring_cases"."take_down"),
	CONSTRAINT "ring_cases_decided_ck" CHECK (("trust"."ring_cases"."state" = 'waiting') = ("trust"."ring_cases"."decided_by" is null)),
	CONSTRAINT "ring_cases_two_people_ck" CHECK ("trust"."ring_cases"."state" <> 'approved' or "trust"."ring_cases"."decided_by" <> "trust"."ring_cases"."asked_by")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "ring_cases_one_waiting_uq" ON "trust"."ring_cases" USING btree ("kind","hash") WHERE "trust"."ring_cases"."state" = 'waiting';--> statement-breakpoint
CREATE INDEX "ring_cases_cluster_idx" ON "trust"."ring_cases" USING btree ("kind","hash","asked_at");