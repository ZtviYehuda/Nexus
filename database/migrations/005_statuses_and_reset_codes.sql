-- Run once on an existing database. Safe to run again.

-- ============================================================================
-- Attendance statuses. The codes match FRONT_STATUS_CODES in the workforce routes.
-- ============================================================================
INSERT INTO workforce.schedule_statuses (tenant_id, code, name, category, color, sort_order)
SELECT t.id, s.code, s.name, s.category, s.color, s.sort_order
FROM core.tenants t
CROSS JOIN (VALUES
    ('AVAILABLE',     'משרד',      'PRESENT', '#10B981', 1),
    ('VACATION',      'חופשה',     'ABSENCE', '#F59E0B', 2),
    ('SICK',          'מחלה',      'ABSENCE', '#EF4444', 3),
    ('TRAINING',      'קורס',      'PRESENT', '#8B5CF6', 4),
    ('REINFORCEMENT', 'תגבור',     'PRESENT', '#3B82F6', 5),
    ('UNAVAILABLE',   'חו"ל',      'ABSENCE', '#EC4899', 6),
    ('MISSION',       'יום יחידה', 'PRESENT', '#14B8A6', 7),
    ('OTHER',         'אחר',       'OTHER',   '#64748B', 8)
) AS s(code, name, category, color, sort_order)
ON CONFLICT (tenant_id, code) DO NOTHING;

-- Password reset codes, shared by all server instances. Only a hash of the code is kept.
CREATE TABLE IF NOT EXISTS security.password_reset_codes (
    user_id TEXT PRIMARY KEY,
    state JSONB NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
