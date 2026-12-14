-- Actions such as IMPERSONATED_PASSWORD_RESET are longer than 20 characters and were silently not logged.
-- Safe to run more than once. Applies to every partition of the table.
ALTER TABLE audit.audit_logs ALTER COLUMN action TYPE VARCHAR(100);
