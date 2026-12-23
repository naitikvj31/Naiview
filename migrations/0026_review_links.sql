CREATE TABLE "invites"."share_link_days" (
	"link_id" uuid NOT NULL,
	"day" text NOT NULL,
	"opens" integer DEFAULT 0 NOT NULL,
	"started" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "share_link_days_link_id_day_pk" PRIMARY KEY("link_id","day")
);
--> statement-breakpoint
CREATE TABLE "invites"."share_link_reviews" (
	"review_id" uuid PRIMARY KEY NOT NULL,
	"link_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invites"."share_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"code" text NOT NULL,
	"status" text DEFAULT 'live' NOT NULL,
	"paused_by" text,
	"paused_at" timestamp with time zone,
	"max_reviews" integer,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"burst_at" timestamp with time zone,
	"burst_opens" integer,
	"checked_at" timestamp with time zone,
	"checked_by" uuid,
	CONSTRAINT "share_links_code_unique" UNIQUE("code"),
	CONSTRAINT "share_links_kind_ck" CHECK ("invites"."share_links"."kind" in ('open','qr','event','rep')),
	CONSTRAINT "share_links_status_ck" CHECK ("invites"."share_links"."status" in ('live','paused','ended')),
	CONSTRAINT "share_links_paused_by_ck" CHECK ("invites"."share_links"."paused_by" is null or "invites"."share_links"."paused_by" in ('burst','business')),
	CONSTRAINT "share_links_max_ck" CHECK ("invites"."share_links"."max_reviews" is null or "invites"."share_links"."max_reviews" between 1 and 10000)
);
--> statement-breakpoint
CREATE INDEX "share_link_reviews_link_idx" ON "invites"."share_link_reviews" USING btree ("link_id","at");--> statement-breakpoint
CREATE INDEX "share_links_listing_idx" ON "invites"."share_links" USING btree ("listing_id","created_at");--> statement-breakpoint
CREATE INDEX "share_links_open_idx" ON "invites"."share_links" USING btree ("expires_at") WHERE "invites"."share_links"."status" <> 'ended';--> statement-breakpoint
CREATE INDEX "share_links_burst_idx" ON "invites"."share_links" USING btree ("burst_at") WHERE "invites"."share_links"."burst_at" is not null;