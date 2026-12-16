-- Commanders ask to delete an employee; the support team approves or rejects.
-- Safe to run more than once.

-- A commander's request to delete an employee. The employee is deleted only when the support team approves.
CREATE TABLE IF NOT EXISTS support.employee_deletion_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    employee_id UUID NOT NULL REFERENCES workforce.employees(id) ON DELETE CASCADE,
    requested_by TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    decided_by TEXT,
    decision_note TEXT,
    decided_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- At most one open request per employee
CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_deletion_pending
    ON support.employee_deletion_requests (employee_id) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_employee_deletion_status
    ON support.employee_deletion_requests (status, created_at DESC);
