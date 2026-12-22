CREATE TABLE "catalog"."listing_requests" (
	"listing_id" uuid PRIMARY KEY NOT NULL,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"declined_at" timestamp with time zone,
	"decline_reason" text
);
--> statement-breakpoint
CREATE INDEX "listing_requests_by_idx" ON "catalog"."listing_requests" USING btree ("requested_by");--> statement-breakpoint
CREATE INDEX "listing_requests_created_idx" ON "catalog"."listing_requests" USING btree ("created_at");