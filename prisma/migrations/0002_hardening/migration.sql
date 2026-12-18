-- Rules Prisma's schema language cannot express. Keep this file when regenerating 0001.

-- 1. AuditLog is append-only, even for someone with a SQL console.
--    A maintenance job may opt in per transaction with:
--    SET LOCAL app.audit_maintenance = 'on';
CREATE FUNCTION "reject_audit_mutation"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_setting('app.audit_maintenance', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'AuditLog is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER "AuditLog_append_only"
BEFORE UPDATE OR DELETE ON "AuditLog"
FOR EACH ROW EXECUTE FUNCTION "reject_audit_mutation"();

-- 2. Money and counters are never negative.
ALTER TABLE "StarterRecord" ADD CONSTRAINT "StarterRecord_amountKes_nonnegative" CHECK ("amountKes" IS NULL OR "amountKes" >= 0);
ALTER TABLE "BillingEvent" ADD CONSTRAINT "BillingEvent_amountMinor_nonnegative" CHECK ("amountMinor" >= 0);
ALTER TABLE "OutboxEvent" ADD CONSTRAINT "OutboxEvent_attempts_nonnegative" CHECK ("attempts" >= 0);

-- 3. Supabase publishes the public schema through its Data API. Enabling RLS with no
--    policies denies the anon/authenticated roles everything. The role that owns these
--    tables (the one running migrations, and the app) is not subject to RLS.
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Account" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Verification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Organization" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrganizationMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Invitation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkspaceSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Subscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BillingEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StarterRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ApiKey" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WebhookEndpoint" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OutboxEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "IdempotencyRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
