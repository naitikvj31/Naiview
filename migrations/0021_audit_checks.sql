CREATE TABLE "platform"."audit_checks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"entries" integer NOT NULL,
	"last_seq" bigint,
	"last_hash" text,
	"broken_seq" bigint,
	"by" uuid,
	"at" timestamp with time zone NOT NULL
);
