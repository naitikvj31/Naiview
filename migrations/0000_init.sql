CREATE SCHEMA "platform";
--> statement-breakpoint
CREATE SCHEMA "catalog";
--> statement-breakpoint
CREATE SCHEMA "commerce";
--> statement-breakpoint
CREATE SCHEMA "discovery";
--> statement-breakpoint
CREATE SCHEMA "identity";
--> statement-breakpoint
CREATE SCHEMA "reviews";
--> statement-breakpoint
CREATE SCHEMA "trust";
--> statement-breakpoint
CREATE SCHEMA "vendors";
--> statement-breakpoint
CREATE TABLE "platform"."audit_log" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "platform"."audit_log_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"id" uuid NOT NULL,
	"actor_id" uuid,
	"actor_kind" text NOT NULL,
	"action" text NOT NULL,
	"target" text NOT NULL,
	"detail" jsonb NOT NULL,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "audit_log_id_unique" UNIQUE("id")
);
--> statement-breakpoint
CREATE TABLE "platform"."outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"topic" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"claimed_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "platform"."rate_limits" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rate_limits_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
CREATE TABLE "catalog"."categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"parent_id" uuid,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"list_name" text NOT NULL,
	"name_hi" text,
	"description" text DEFAULT '' NOT NULL,
	"icon" text DEFAULT 'box' NOT NULL,
	"sort" smallint DEFAULT 100 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "catalog"."listings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid,
	"type" text DEFAULT 'software' NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"tagline" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"company_name" text NOT NULL,
	"website_domain" text NOT NULL,
	"primary_category_id" uuid NOT NULL,
	"state" text DEFAULT 'unclaimed' NOT NULL,
	"merged_into" uuid,
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"pricing" jsonb,
	"logo_color" text DEFAULT 'indigo' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listings_slug_unique" UNIQUE("slug"),
	CONSTRAINT "listings_state_ck" CHECK ("catalog"."listings"."state" in ('draft','unclaimed','claimed','suspended','discontinued','merged')),
	CONSTRAINT "listings_type_ck" CHECK ("catalog"."listings"."type" in ('software','ai_tool','developer_tool','service','d2c','local')),
	CONSTRAINT "listings_slug_ck" CHECK ("catalog"."listings"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE TABLE "catalog"."slug_history" (
	"old_slug" text PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce"."blocked_domains" (
	"domain" text PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"requested_by" uuid,
	"approved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce"."clicks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"click_id" text,
	"link_id" text NOT NULL,
	"listing_id" uuid NOT NULL,
	"from_page" text NOT NULL,
	"counted" boolean NOT NULL,
	"not_counted_reason" text,
	"tracked" boolean NOT NULL,
	"device_class" text NOT NULL,
	"country" text,
	"visitor_hash" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "clicks_click_id_unique" UNIQUE("click_id")
);
--> statement-breakpoint
CREATE TABLE "commerce"."outbound_links" (
	"id" text PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"country" text DEFAULT 'ALL' NOT NULL,
	"url" text NOT NULL,
	"campaign" text,
	"sponsored" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbound_links_status_ck" CHECK ("commerce"."outbound_links"."status" in ('active','paused','stopped')),
	CONSTRAINT "outbound_links_purpose_ck" CHECK ("commerce"."outbound_links"."purpose" in ('visit_website','pricing','free_trial','book_demo','contact_sales'))
);
--> statement-breakpoint
CREATE TABLE "discovery"."listing_stats" (
	"listing_id" uuid PRIMARY KEY NOT NULL,
	"review_count" integer DEFAULT 0 NOT NULL,
	"rating_sum" integer DEFAULT 0 NOT NULL,
	"adjusted" numeric(5, 3) DEFAULT 0 NOT NULL,
	"weighted_sum" numeric(12, 3) DEFAULT 0 NOT NULL,
	"weight_total" numeric(12, 3) DEFAULT 0 NOT NULL,
	"star_counts" jsonb DEFAULT '[0,0,0,0,0]'::jsonb NOT NULL,
	"parts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"promoters" integer DEFAULT 0 NOT NULL,
	"sources" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"verified_count" integer DEFAULT 0 NOT NULL,
	"last_review_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity"."login_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"challenge_hash" text NOT NULL,
	"email_hash" text NOT NULL,
	"email_enc" text NOT NULL,
	"email_masked" text NOT NULL,
	"code_hash" text NOT NULL,
	"audience" text NOT NULL,
	"next_path" text,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"ip_hash" text,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "login_codes_challenge_hash_unique" UNIQUE("challenge_hash"),
	CONSTRAINT "login_codes_audience_ck" CHECK ("identity"."login_codes"."audience" in ('member','business'))
);
--> statement-breakpoint
CREATE TABLE "identity"."login_pauses" (
	"email_hash" text PRIMARY KEY NOT NULL,
	"until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity"."sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"ip_prefix_hash" text,
	"user_agent" text,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "identity"."users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email_hash" text NOT NULL,
	"email_enc" text NOT NULL,
	"email_domain" text NOT NULL,
	"display_name" text,
	"display_style" text DEFAULT 'first_initial' NOT NULL,
	"company_name" text,
	"company_website" text,
	"state" text DEFAULT 'pending_details' NOT NULL,
	"kind" text DEFAULT 'member' NOT NULL,
	"verification_level" smallint DEFAULT 0 NOT NULL,
	"locale" text DEFAULT 'en-IN' NOT NULL,
	"newsletter" boolean DEFAULT false NOT NULL,
	"terms_accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_hash_unique" UNIQUE("email_hash"),
	CONSTRAINT "users_state_ck" CHECK ("identity"."users"."state" in ('pending_details','active','suspended','banned')),
	CONSTRAINT "users_kind_ck" CHECK ("identity"."users"."kind" in ('member','staff')),
	CONSTRAINT "users_display_style_ck" CHECK ("identity"."users"."display_style" in ('full','first_initial','initials')),
	CONSTRAINT "users_level_ck" CHECK ("identity"."users"."verification_level" between 0 and 3)
);
--> statement-breakpoint
CREATE TABLE "reviews"."review_status_history" (
	"id" uuid PRIMARY KEY NOT NULL,
	"review_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"actor_id" uuid,
	"actor_kind" text NOT NULL,
	"reason_code" text,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reviews"."reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"listing_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"status" text NOT NULL,
	"source" text DEFAULT 'organic' NOT NULL,
	"rating" smallint NOT NULL,
	"parts" jsonb NOT NULL,
	"recommend_score" smallint NOT NULL,
	"title" text NOT NULL,
	"likes_text" text NOT NULL,
	"dislikes_text" text NOT NULL,
	"problem_text" text NOT NULL,
	"language" text DEFAULT 'en-IN' NOT NULL,
	"relationship" text NOT NULL,
	"usage_duration" text NOT NULL,
	"usage_frequency" text NOT NULL,
	"reviewer_role" text NOT NULL,
	"company_size_band" text,
	"industry" text,
	"outside_reward" text DEFAULT 'no' NOT NULL,
	"verification_level" smallint DEFAULT 0 NOT NULL,
	"proof_method" text,
	"display_name" text NOT NULL,
	"trust_weight" numeric(3, 2) DEFAULT 1 NOT NULL,
	"risk_score" smallint,
	"reason_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"form_seconds" integer,
	"ip_prefix_hash" text,
	"device_hash" text,
	"helpful_count" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"edited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_public_id_unique" UNIQUE("public_id"),
	CONSTRAINT "reviews_status_ck" CHECK ("reviews"."reviews"."status" in ('draft','submitted','screening','needs_info','in_review','published','rejected','flagged','removed','withdrawn')),
	CONSTRAINT "reviews_source_ck" CHECK ("reviews"."reviews"."source" in ('organic','invited','incentivized')),
	CONSTRAINT "reviews_rating_ck" CHECK ("reviews"."reviews"."rating" between 1 and 5),
	CONSTRAINT "reviews_recommend_ck" CHECK ("reviews"."reviews"."recommend_score" between 0 and 10),
	CONSTRAINT "reviews_level_ck" CHECK ("reviews"."reviews"."verification_level" between 0 and 3)
);
--> statement-breakpoint
CREATE TABLE "trust"."blocklist" (
	"value_hash" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "trust"."device_links" (
	"device_hash" text NOT NULL,
	"user_id" uuid NOT NULL,
	"first_seen" timestamp with time zone NOT NULL,
	"last_seen" timestamp with time zone NOT NULL,
	CONSTRAINT "device_links_device_hash_user_id_pk" PRIMARY KEY("device_hash","user_id")
);
--> statement-breakpoint
CREATE TABLE "trust"."risk_scores" (
	"id" uuid PRIMARY KEY NOT NULL,
	"review_id" uuid NOT NULL,
	"score" smallint NOT NULL,
	"model_version" text NOT NULL,
	"reason_codes" jsonb NOT NULL,
	"decision" text NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendors"."vendor_members" (
	"vendor_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_members_vendor_id_user_id_pk" PRIMARY KEY("vendor_id","user_id"),
	CONSTRAINT "vendor_members_role_ck" CHECK ("vendors"."vendor_members"."role" in ('owner','admin','editor','analyst','billing')),
	CONSTRAINT "vendor_members_status_ck" CHECK ("vendors"."vendor_members"."status" in ('active','requested','removed'))
);
--> statement-breakpoint
CREATE TABLE "vendors"."vendors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"domain" text NOT NULL,
	"country" text DEFAULT 'IN' NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendors_domain_unique" UNIQUE("domain")
);
--> statement-breakpoint
ALTER TABLE "identity"."sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors"."vendor_members" ADD CONSTRAINT "vendor_members_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "vendors"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outbox_unsent_idx" ON "platform"."outbox" USING btree ("created_at") WHERE "platform"."outbox"."sent_at" is null;--> statement-breakpoint
CREATE INDEX "listings_category_idx" ON "catalog"."listings" USING btree ("primary_category_id");--> statement-breakpoint
CREATE INDEX "listings_vendor_idx" ON "catalog"."listings" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "clicks_link_time_idx" ON "commerce"."clicks" USING btree ("link_id","created_at");--> statement-breakpoint
CREATE INDEX "clicks_listing_time_idx" ON "commerce"."clicks" USING btree ("listing_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "outbound_links_one_per_purpose_uq" ON "commerce"."outbound_links" USING btree ("listing_id","purpose","country") WHERE "commerce"."outbound_links"."status" <> 'stopped';--> statement-breakpoint
CREATE INDEX "login_codes_email_idx" ON "identity"."login_codes" USING btree ("email_hash","created_at");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "identity"."sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "review_status_history_review_idx" ON "reviews"."review_status_history" USING btree ("review_id","at");--> statement-breakpoint
CREATE INDEX "reviews_listing_published_idx" ON "reviews"."reviews" USING btree ("listing_id","published_at") WHERE "reviews"."reviews"."status" in ('published','flagged');--> statement-breakpoint
CREATE INDEX "reviews_author_idx" ON "reviews"."reviews" USING btree ("author_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_one_per_author_uq" ON "reviews"."reviews" USING btree ("listing_id","author_id") WHERE "reviews"."reviews"."status" <> 'withdrawn';--> statement-breakpoint
CREATE INDEX "device_links_user_idx" ON "trust"."device_links" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "risk_scores_review_idx" ON "trust"."risk_scores" USING btree ("review_id");