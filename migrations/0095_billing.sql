CREATE SCHEMA "billing";
--> statement-breakpoint
CREATE TABLE "billing"."billing_details" (
	"vendor_id" uuid PRIMARY KEY NOT NULL,
	"legal_name" text NOT NULL,
	"address" text NOT NULL,
	"country" text NOT NULL,
	"state" text,
	"gstin" text,
	"email_enc" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing"."change_reasons" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid NOT NULL,
	"from_plan" text NOT NULL,
	"to_plan" text NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing"."counters" (
	"series" text PRIMARY KEY NOT NULL,
	"last" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing"."inr_rates" (
	"day" text PRIMARY KEY NOT NULL,
	"rate_e4" integer NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone NOT NULL,
	CONSTRAINT "inr_rates_range_ck" CHECK ("billing"."inr_rates"."rate_e4" between 100000 and 9999999)
);
--> statement-breakpoint
CREATE TABLE "billing"."invoices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"series" text NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"vendor_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"against_id" uuid,
	"refund_id" uuid,
	"doc" jsonb NOT NULL,
	"net_cents" integer NOT NULL,
	"cgst_cents" integer NOT NULL,
	"sgst_cents" integer NOT NULL,
	"igst_cents" integer NOT NULL,
	"total_cents" integer NOT NULL,
	"rate_e4" integer,
	"rate_day" text,
	"total_paise" integer,
	"issued_at" timestamp with time zone NOT NULL,
	CONSTRAINT "invoices_number_unique" UNIQUE("number"),
	CONSTRAINT "invoices_kind_ck" CHECK ("billing"."invoices"."kind" in ('invoice','credit_note') and ("billing"."invoices"."kind" = 'credit_note') = ("billing"."invoices"."against_id" is not null) and ("billing"."invoices"."refund_id" is null or "billing"."invoices"."kind" = 'credit_note')),
	CONSTRAINT "invoices_sum_ck" CHECK ("billing"."invoices"."total_cents" > 0 and "billing"."invoices"."total_cents" = "billing"."invoices"."net_cents" + "billing"."invoices"."cgst_cents" + "billing"."invoices"."sgst_cents" + "billing"."invoices"."igst_cents" and "billing"."invoices"."cgst_cents" = "billing"."invoices"."sgst_cents")
);
--> statement-breakpoint
CREATE TABLE "billing"."ledger" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"vendor_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payment_id" uuid NOT NULL,
	"refund_id" uuid,
	"net_cents" integer NOT NULL,
	"tax_cents" integer NOT NULL,
	"total_cents" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "ledger_sum_ck" CHECK ("billing"."ledger"."total_cents" = "billing"."ledger"."net_cents" + "billing"."ledger"."tax_cents"),
	CONSTRAINT "ledger_kind_ck" CHECK (("billing"."ledger"."kind" = 'payment' and "billing"."ledger"."total_cents" > 0 and "billing"."ledger"."refund_id" is null) or ("billing"."ledger"."kind" = 'refund' and "billing"."ledger"."total_cents" < 0 and "billing"."ledger"."refund_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "billing"."payment_events" (
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"result" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "payment_events_provider_event_id_pk" PRIMARY KEY("provider","event_id")
);
--> statement-breakpoint
CREATE TABLE "billing"."payments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"plan" text NOT NULL,
	"interval" text NOT NULL,
	"from_plan" text,
	"covers_from" timestamp with time zone,
	"covers_to" timestamp with time zone,
	"days_left" integer,
	"net_cents" integer NOT NULL,
	"cgst_cents" integer NOT NULL,
	"sgst_cents" integer NOT NULL,
	"igst_cents" integer NOT NULL,
	"total_cents" integer NOT NULL,
	"refunded_cents" integer DEFAULT 0 NOT NULL,
	"buyer" jsonb NOT NULL,
	"provider" text NOT NULL,
	"provider_ref" text,
	"checkout_url" text,
	"method_label" text,
	"fail_reason" text,
	"extra" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "payments_kind_ck" CHECK ("billing"."payments"."kind" in ('first','renewal','upgrade','method') and ("billing"."payments"."kind" <> 'method' or "billing"."payments"."total_cents" = 0)),
	CONSTRAINT "payments_status_ck" CHECK ("billing"."payments"."status" in ('open','pending','paid','failed','expired') and ("billing"."payments"."status" <> 'paid' or ("billing"."payments"."settled_at" is not null and "billing"."payments"."provider_ref" is not null))),
	CONSTRAINT "payments_sum_ck" CHECK ("billing"."payments"."total_cents" = "billing"."payments"."net_cents" + "billing"."payments"."cgst_cents" + "billing"."payments"."sgst_cents" + "billing"."payments"."igst_cents" and least("billing"."payments"."net_cents", "billing"."payments"."cgst_cents", "billing"."payments"."igst_cents") >= 0 and "billing"."payments"."cgst_cents" = "billing"."payments"."sgst_cents" and ("billing"."payments"."cgst_cents" = 0 or "billing"."payments"."igst_cents" = 0)),
	CONSTRAINT "payments_refunded_ck" CHECK ("billing"."payments"."refunded_cents" between 0 and "billing"."payments"."total_cents")
);
--> statement-breakpoint
CREATE TABLE "billing"."refunds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"vendor_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	"before_cents" integer DEFAULT 0 NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"asked_by" uuid,
	"status" text NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"second_by" uuid,
	"second_at" timestamp with time zone,
	"answer" text,
	"attempt" integer DEFAULT 1 NOT NULL,
	"failed_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"provider_ref" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "refunds_ref_unique" UNIQUE("ref"),
	CONSTRAINT "refunds_status_ck" CHECK ("billing"."refunds"."status" in ('asked','waiting','sent','paid','declined') and "billing"."refunds"."reason" in ('twice','after_cancel','other')),
	CONSTRAINT "refunds_amount_ck" CHECK ("billing"."refunds"."amount_cents" > 0 and "billing"."refunds"."before_cents" >= 0),
	CONSTRAINT "refunds_decided_ck" CHECK ("billing"."refunds"."status" = 'asked' or ("billing"."refunds"."decided_by" is not null and "billing"."refunds"."decided_at" is not null)),
	CONSTRAINT "refunds_two_people_ck" CHECK ("billing"."refunds"."status" not in ('sent','paid') or "billing"."refunds"."amount_cents" + "billing"."refunds"."before_cents" <= 50000 or ("billing"."refunds"."decided_by" is not null and "billing"."refunds"."second_by" is not null and "billing"."refunds"."second_by" <> "billing"."refunds"."decided_by"))
);
--> statement-breakpoint
CREATE TABLE "billing"."subscriptions" (
	"vendor_id" uuid PRIMARY KEY NOT NULL,
	"plan" text DEFAULT 'free' NOT NULL,
	"status" text DEFAULT 'free' NOT NULL,
	"interval" text,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone,
	"anchor_day" integer,
	"next_plan" text,
	"next_interval" text,
	"failed_at" timestamp with time zone,
	"grace_ends_at" timestamp with time zone,
	"next_try_at" timestamp with time zone,
	"tries" integer DEFAULT 0 NOT NULL,
	"method_token" text,
	"method_label" text,
	"method_expires" text,
	"method_at" timestamp with time zone,
	"renewal_told" timestamp with time zone,
	"renewal_told_at" timestamp with time zone,
	"yearly_told" timestamp with time zone,
	"expiry_told" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "subscriptions_plan_ck" CHECK ("billing"."subscriptions"."plan" in ('free','starter','growth','scale')),
	CONSTRAINT "subscriptions_interval_ck" CHECK ("billing"."subscriptions"."interval" in ('month','year') and "billing"."subscriptions"."next_interval" in ('month','year')),
	CONSTRAINT "subscriptions_next_ck" CHECK ("billing"."subscriptions"."next_plan" in ('free','starter','growth','scale') and ("billing"."subscriptions"."next_interval" is null) = ("billing"."subscriptions"."next_plan" is null or "billing"."subscriptions"."next_plan" = 'free')),
	CONSTRAINT "subscriptions_status_ck" CHECK (case "billing"."subscriptions"."status"
        when 'free' then "billing"."subscriptions"."plan" = 'free' and "billing"."subscriptions"."interval" is null and "billing"."subscriptions"."period_end" is null and "billing"."subscriptions"."next_plan" is null and "billing"."subscriptions"."method_token" is null and "billing"."subscriptions"."grace_ends_at" is null
        when 'active' then "billing"."subscriptions"."plan" <> 'free' and "billing"."subscriptions"."interval" is not null and "billing"."subscriptions"."period_start" is not null and "billing"."subscriptions"."period_end" is not null and "billing"."subscriptions"."period_start" < "billing"."subscriptions"."period_end" and "billing"."subscriptions"."anchor_day" is not null and "billing"."subscriptions"."anchor_day" between 1 and 31 and "billing"."subscriptions"."grace_ends_at" is null
        when 'past_due' then "billing"."subscriptions"."plan" <> 'free' and "billing"."subscriptions"."interval" is not null and "billing"."subscriptions"."period_end" is not null and "billing"."subscriptions"."failed_at" is not null and "billing"."subscriptions"."grace_ends_at" is not null and "billing"."subscriptions"."failed_at" < "billing"."subscriptions"."grace_ends_at" and "billing"."subscriptions"."next_plan" is null
        else false end)
);
--> statement-breakpoint
CREATE INDEX "change_reasons_at_idx" ON "billing"."change_reasons" USING btree ("at");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_seq_uq" ON "billing"."invoices" USING btree ("series","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_refund_uq" ON "billing"."invoices" USING btree ("refund_id");--> statement-breakpoint
CREATE INDEX "invoices_vendor_idx" ON "billing"."invoices" USING btree ("vendor_id","issued_at");--> statement-breakpoint
CREATE INDEX "invoices_payment_idx" ON "billing"."invoices" USING btree ("payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_payment_uq" ON "billing"."ledger" USING btree ("payment_id") WHERE "billing"."ledger"."kind" = 'payment';--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_refund_uq" ON "billing"."ledger" USING btree ("refund_id");--> statement-breakpoint
CREATE INDEX "payment_events_at_idx" ON "billing"."payment_events" USING btree ("at");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_pending_uq" ON "billing"."payments" USING btree ("vendor_id") WHERE "billing"."payments"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "payments_period_uq" ON "billing"."payments" USING btree ("vendor_id","covers_from") WHERE "billing"."payments"."kind" = 'renewal' and "billing"."payments"."status" = 'paid' and not "billing"."payments"."extra";--> statement-breakpoint
CREATE INDEX "payments_vendor_idx" ON "billing"."payments" USING btree ("vendor_id","created_at");--> statement-breakpoint
CREATE INDEX "payments_waiting_idx" ON "billing"."payments" USING btree ("created_at") WHERE "billing"."payments"."status" in ('open','pending');--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_open_uq" ON "billing"."refunds" USING btree ("payment_id") WHERE "billing"."refunds"."status" in ('asked','waiting','sent');--> statement-breakpoint
CREATE INDEX "refunds_vendor_idx" ON "billing"."refunds" USING btree ("vendor_id","created_at");--> statement-breakpoint
CREATE INDEX "subscriptions_due_idx" ON "billing"."subscriptions" USING btree ("period_end") WHERE "billing"."subscriptions"."status" <> 'free';--> statement-breakpoint
-- Tax invoices, credit notes and the ledger only grow: the app's own database user can't change one, even through a bug,
-- and can delete one only 8 years after it was issued, when tax law lets it go.
CREATE FUNCTION "billing"."only_grows"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND (to_jsonb(OLD) ->> TG_ARGV[0])::timestamptz < now() - interval '8 years' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Invoices and the ledger can''t be changed or deleted' USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "invoices_only_grow" BEFORE UPDATE OR DELETE ON "billing"."invoices" FOR EACH ROW EXECUTE FUNCTION "billing"."only_grows"('issued_at');
--> statement-breakpoint
CREATE TRIGGER "invoices_no_truncate" BEFORE TRUNCATE ON "billing"."invoices" FOR EACH STATEMENT EXECUTE FUNCTION "billing"."only_grows"();
--> statement-breakpoint
CREATE TRIGGER "ledger_only_grows" BEFORE UPDATE OR DELETE ON "billing"."ledger" FOR EACH ROW EXECUTE FUNCTION "billing"."only_grows"('at');
--> statement-breakpoint
CREATE TRIGGER "ledger_no_truncate" BEFORE TRUNCATE ON "billing"."ledger" FOR EACH STATEMENT EXECUTE FUNCTION "billing"."only_grows"();
