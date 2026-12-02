-- Audit filter by action (admin «Журнал аудита») and the monitoring query for the last ledger reconciliation.
CREATE INDEX "audit_events_action_at_idx" ON "audit_events"("action", "at");
