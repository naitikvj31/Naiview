CREATE TABLE "discovery"."map_questions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "discovery"."map_questions_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 101 CACHE 1),
	"category_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"body" text NOT NULL,
	"email_enc" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"outcome" text,
	"done_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"done_at" timestamp with time zone,
	CONSTRAINT "map_questions_number_unique" UNIQUE("number"),
	CONSTRAINT "map_questions_status_ck" CHECK ("discovery"."map_questions"."status" in ('open','done')),
	CONSTRAINT "map_questions_outcome_ck" CHECK ("discovery"."map_questions"."outcome" is null or "discovery"."map_questions"."outcome" in ('fixed','no_change'))
);
--> statement-breakpoint
CREATE TABLE "discovery"."trust_maps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"category_id" uuid NOT NULL,
	"period" text NOT NULL,
	"built_at" timestamp with time zone NOT NULL,
	"views" jsonb NOT NULL,
	"changes" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "map_questions_open_idx" ON "discovery"."map_questions" USING btree ("created_at") WHERE "discovery"."map_questions"."status" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "trust_maps_period_uq" ON "discovery"."trust_maps" USING btree ("category_id","period");