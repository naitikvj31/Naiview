CREATE TABLE "discovery"."award_holds" (
	"season_id" text NOT NULL,
	"listing_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"by" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "award_holds_season_id_listing_id_pk" PRIMARY KEY("season_id","listing_id")
);
--> statement-breakpoint
CREATE TABLE "discovery"."award_seasons" (
	"id" text PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"lines" jsonb NOT NULL,
	"checked" integer NOT NULL,
	"built_by" uuid NOT NULL,
	"built_at" timestamp with time zone NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	CONSTRAINT "award_seasons_state_ck" CHECK ("discovery"."award_seasons"."state" in ('draft','approved')),
	CONSTRAINT "award_seasons_two_people_ck" CHECK ("discovery"."award_seasons"."approved_by" is null or "discovery"."award_seasons"."approved_by" <> "discovery"."award_seasons"."built_by")
);
--> statement-breakpoint
CREATE TABLE "discovery"."award_wins" (
	"code" text PRIMARY KEY NOT NULL,
	"season_id" text NOT NULL,
	"kind" text NOT NULL,
	"category_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"value" real NOT NULL,
	"count" integer NOT NULL,
	"announce_at" timestamp with time zone NOT NULL,
	"shown_until" timestamp with time zone NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"removed_reason" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "award_wins_uq" ON "discovery"."award_wins" USING btree ("season_id","kind","category_id","listing_id");--> statement-breakpoint
CREATE INDEX "award_wins_season_idx" ON "discovery"."award_wins" USING btree ("season_id","category_id");--> statement-breakpoint
CREATE INDEX "award_wins_listing_idx" ON "discovery"."award_wins" USING btree ("listing_id","removed_at");