-- Failed logins with an unknown username have no matching user, so user_id must be nullable.
-- Safe to run more than once.
ALTER TABLE security.user_login_history ALTER COLUMN user_id DROP NOT NULL;
