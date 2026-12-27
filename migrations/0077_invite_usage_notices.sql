CREATE TABLE "invites"."usage_notices" (
	"vendor_id" uuid NOT NULL,
	"month" text NOT NULL,
	"level" smallint NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "usage_notices_vendor_id_month_level_pk" PRIMARY KEY("vendor_id","month","level"),
	CONSTRAINT "usage_notices_level_ck" CHECK ("invites"."usage_notices"."level" in (80, 100))
);
