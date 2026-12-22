CREATE TABLE "trust"."team_networks" (
	"vendor_id" uuid NOT NULL,
	"network_hash" text NOT NULL,
	"last_seen" timestamp with time zone NOT NULL,
	CONSTRAINT "team_networks_vendor_id_network_hash_pk" PRIMARY KEY("vendor_id","network_hash")
);
--> statement-breakpoint
CREATE INDEX "team_networks_network_idx" ON "trust"."team_networks" USING btree ("network_hash");--> statement-breakpoint
CREATE INDEX "reviews_network_idx" ON "reviews"."reviews" USING btree ("ip_prefix_hash","created_at");