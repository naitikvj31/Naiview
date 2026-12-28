CREATE TABLE "discovery"."redirects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"from_path" text NOT NULL,
	"to_path" text NOT NULL,
	"added_by" uuid NOT NULL,
	"added_at" timestamp with time zone NOT NULL,
	CONSTRAINT "redirects_from_path_unique" UNIQUE("from_path"),
	CONSTRAINT "redirects_from_ck" CHECK (left("discovery"."redirects"."from_path", 1) = '/' and left("discovery"."redirects"."from_path", 2) <> '//' and "discovery"."redirects"."from_path" <> '/'),
	CONSTRAINT "redirects_to_ck" CHECK (left("discovery"."redirects"."to_path", 1) = '/' and left("discovery"."redirects"."to_path", 2) <> '//')
);
--> statement-breakpoint
CREATE INDEX "redirects_to_idx" ON "discovery"."redirects" USING btree ("to_path");