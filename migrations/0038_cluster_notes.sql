CREATE TABLE "trust"."cluster_notes" (
	"kind" text NOT NULL,
	"hash" text NOT NULL,
	"reason" text NOT NULL,
	"note" text NOT NULL,
	"staff_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "cluster_notes_kind_hash_pk" PRIMARY KEY("kind","hash"),
	CONSTRAINT "cluster_notes_kind_ck" CHECK ("trust"."cluster_notes"."kind" in ('network','device')),
	CONSTRAINT "cluster_notes_reason_ck" CHECK ("trust"."cluster_notes"."reason" in ('office','college','mobile','household','other'))
);
