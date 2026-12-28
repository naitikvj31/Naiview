CREATE TABLE "platform"."cron_jobs" (
	"job" text PRIMARY KEY NOT NULL,
	"first_at" timestamp with time zone NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"ms" integer,
	"note" text,
	"ok_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"last_error" text
);
--> statement-breakpoint
CREATE TABLE "platform"."cron_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"job" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ms" integer NOT NULL,
	"ok" boolean NOT NULL,
	"note" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform"."error_hours" (
	"hour" timestamp with time zone NOT NULL,
	"site" text NOT NULL,
	"route" text NOT NULL,
	"count" integer NOT NULL,
	"last_error" text NOT NULL,
	"first_at" timestamp with time zone NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	CONSTRAINT "error_hours_hour_site_route_pk" PRIMARY KEY("hour","site","route")
);
--> statement-breakpoint
CREATE TABLE "platform"."error_refs" (
	"ref" text PRIMARY KEY NOT NULL,
	"site" text NOT NULL,
	"route" text NOT NULL,
	"error" text NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
DROP INDEX "platform"."outbox_unsent_idx";--> statement-breakpoint
ALTER TABLE "platform"."outbox" ADD COLUMN "mail_sent" integer;--> statement-breakpoint
CREATE INDEX "cron_runs_job_idx" ON "platform"."cron_runs" USING btree ("job","started_at");--> statement-breakpoint
CREATE INDEX "error_refs_at_idx" ON "platform"."error_refs" USING btree ("at");--> statement-breakpoint
CREATE INDEX "outbox_live_idx" ON "platform"."outbox" USING btree ("created_at") WHERE "platform"."outbox"."sent_at" is null and "platform"."outbox"."attempts" < 8;--> statement-breakpoint
CREATE INDEX "outbox_dead_idx" ON "platform"."outbox" USING btree ("topic","created_at") WHERE "platform"."outbox"."sent_at" is null and "platform"."outbox"."attempts" >= 8;