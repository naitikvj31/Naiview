-- The audit log only grows: the app's own database user can't change or remove an entry, even by mistake or through
-- a bug. Someone who owns the tables could still turn this off, and the hash chain would show what they did.
CREATE FUNCTION "platform"."audit_log_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The audit log can''t be changed or deleted' USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "audit_log_append_only" BEFORE UPDATE OR DELETE ON "platform"."audit_log" FOR EACH ROW EXECUTE FUNCTION "platform"."audit_log_append_only"();
--> statement-breakpoint
CREATE TRIGGER "audit_log_no_truncate" BEFORE TRUNCATE ON "platform"."audit_log" FOR EACH STATEMENT EXECUTE FUNCTION "platform"."audit_log_append_only"();
