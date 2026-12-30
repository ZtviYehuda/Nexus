-- GENERATED FILE. Do not edit: change database/schema/*.sql and run
-- python database/build_init.py

-- >>> 01_init.sql
-- ============================================================================
-- Nexus Database Initialization - Schemas & Extensions
-- ============================================================================

-- 1. Create Required Extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "ltree";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- 2. Create Logical Schema Namespaces
CREATE SCHEMA IF NOT EXISTS core;
CREATE SCHEMA IF NOT EXISTS security;
CREATE SCHEMA IF NOT EXISTS workforce;
CREATE SCHEMA IF NOT EXISTS shifts;
CREATE SCHEMA IF NOT EXISTS comms;
CREATE SCHEMA IF NOT EXISTS ai;
CREATE SCHEMA IF NOT EXISTS audit;
CREATE SCHEMA IF NOT EXISTS support;
CREATE SCHEMA IF NOT EXISTS workforce_planning;

-- >>> 02_tables.sql
-- ============================================================================
-- Nexus Database Schema - Table Definitions
-- ============================================================================

-- ============================================================================
-- SCHEMA: core
-- ============================================================================

CREATE TABLE core.tenants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(150) NOT NULL UNIQUE,
    code VARCHAR(50) NOT NULL UNIQUE,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL
);

CREATE TABLE core.organization_unit_types (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL UNIQUE,
    rank INTEGER NOT NULL UNIQUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE core.organization_units (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    parent_id UUID REFERENCES core.organization_units(id) ON DELETE RESTRICT,
    type_id UUID NOT NULL REFERENCES core.organization_unit_types(id) ON DELETE RESTRICT,
    name VARCHAR(150) NOT NULL,
    code VARCHAR(50) NOT NULL UNIQUE,
    description TEXT,
    sort_order INTEGER DEFAULT 0,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_by UUID, -- References security.users(id) - added post-creation FK
    updated_by UUID  -- References security.users(id)
);

CREATE TABLE core.organization_unit_closure (
    ancestor_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE CASCADE,
    descendant_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE CASCADE,
    depth INTEGER NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (ancestor_id, descendant_id)
);

CREATE TABLE core.system_settings (
    key VARCHAR(100) PRIMARY KEY,
    value TEXT NOT NULL,
    description TEXT,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE core.organization_settings (
    org_unit_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE CASCADE,
    key VARCHAR(100) NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (org_unit_id, key)
);

CREATE TABLE core.alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    organization_unit_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE CASCADE,
    alert_type VARCHAR(100) NOT NULL,
    severity VARCHAR(50) NOT NULL,
    message TEXT NOT NULL,
    status VARCHAR(50) DEFAULT 'ACTIVE',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    resolved_at TIMESTAMP WITH TIME ZONE DEFAULT NULL
);


-- ============================================================================
-- SCHEMA: security
-- ============================================================================

CREATE TABLE security.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    username VARCHAR(100) NOT NULL UNIQUE,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NULL, -- Nullable for WebAuthn authentication profiles
    is_active BOOLEAN DEFAULT TRUE,
    failed_login_attempts INTEGER DEFAULT 0,
    locked_until TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES security.users(id) ON DELETE SET NULL
);

-- Backlink organization_units references to security.users
ALTER TABLE core.organization_units ADD CONSTRAINT fk_org_units_created_by FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;
ALTER TABLE core.organization_units ADD CONSTRAINT fk_org_units_updated_by FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;

CREATE TABLE security.user_security_credentials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES security.users(id) ON DELETE CASCADE,
    credential_id TEXT NOT NULL UNIQUE,
    public_key TEXT NOT NULL,
    credential_type VARCHAR(50) NOT NULL, -- YUBIKEY, BIOMETRIC, PASSKEY, etc.
    counter BIGINT DEFAULT 0,
    device_name VARCHAR(150) NOT NULL,
    backup_state BOOLEAN DEFAULT FALSE,
    transports JSONB, -- list of supported channels: ['usb', 'nfc', 'ble', 'internal']
    is_active BOOLEAN DEFAULT TRUE,
    last_verified_at TIMESTAMP WITH TIME ZONE,
    revoked_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE security.user_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES security.users(id) ON DELETE CASCADE,
    refresh_token_hash VARCHAR(255) NOT NULL UNIQUE,
    device_name VARCHAR(150),
    ip_address VARCHAR(50),
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    revoked_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE security.service_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    api_key_hash VARCHAR(255) NOT NULL UNIQUE,
    permissions JSONB, -- Fine-grained API scoping
    last_used_at TIMESTAMP WITH TIME ZONE,
    expires_at TIMESTAMP WITH TIME ZONE,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL
);

CREATE TABLE security.permission_groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(150) NOT NULL UNIQUE,
    description TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE security.permissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES security.permission_groups(id) ON DELETE CASCADE,
    code VARCHAR(100) NOT NULL UNIQUE, -- E.g. view_employees
    description TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE security.roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID REFERENCES core.tenants(id) ON DELETE CASCADE, -- NULL = System-wide Role
    name VARCHAR(100) NOT NULL,
    description TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    CONSTRAINT uq_role_tenant_name UNIQUE (tenant_id, name)
);

CREATE TABLE security.role_permissions (
    role_id UUID NOT NULL REFERENCES security.roles(id) ON DELETE CASCADE,
    permission_id UUID NOT NULL REFERENCES security.permissions(id) ON DELETE CASCADE,
    permission_scope_type VARCHAR(50) NOT NULL DEFAULT 'ORGANIZATION_UNIT', -- GLOBAL, ORGANIZATION_UNIT, SELF
    PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE security.user_roles (
    user_id UUID NOT NULL REFERENCES security.users(id) ON DELETE CASCADE,
    role_id UUID NOT NULL REFERENCES security.roles(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, role_id)
);

CREATE TABLE security.user_organization_access (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES security.users(id) ON DELETE CASCADE,
    organization_unit_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE CASCADE,
    access_type VARCHAR(50) DEFAULT 'READ', -- READ, WRITE, ADMIN
    is_inheritable BOOLEAN DEFAULT TRUE, -- Rename from include_children
    is_temporary BOOLEAN DEFAULT FALSE,
    valid_until TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL
);

CREATE TABLE security.user_login_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- NULL when the login was attempted with an unknown username
    user_id UUID REFERENCES security.users(id) ON DELETE CASCADE,
    tenant_id UUID REFERENCES core.tenants(id) ON DELETE CASCADE,
    session_id UUID, -- Links to security.user_sessions(id) if successful
    login_method VARCHAR(50) DEFAULT 'PASSWORD', -- PASSWORD, WEBAUTHN
    login_time TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    ip_address VARCHAR(50) NOT NULL,
    device_information TEXT,
    user_agent TEXT NOT NULL,
    is_successful BOOLEAN NOT NULL,
    failure_reason TEXT DEFAULT NULL
);

CREATE TABLE security.user_settings (
    user_id UUID NOT NULL REFERENCES security.users(id) ON DELETE CASCADE,
    key VARCHAR(100) NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
);


-- ============================================================================
-- SCHEMA: workforce
-- ============================================================================

CREATE TABLE workforce.employees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID UNIQUE REFERENCES security.users(id) ON DELETE SET NULL,
    commander_id UUID REFERENCES workforce.employees(id) ON DELETE SET NULL,
    org_unit_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE RESTRICT,
    employee_number VARCHAR(50) NOT NULL UNIQUE,
    first_name VARCHAR(100) NOT NULL,
    last_name VARCHAR(100) NOT NULL,
    
    -- Encrypted PII Fields (BYTEA binary storage)
    phone_ciphertext BYTEA,
    phone_nonce BYTEA,
    phone_tag BYTEA,
    phone_blind_index VARCHAR(64),
    
    email_ciphertext BYTEA,
    email_nonce BYTEA,
    email_tag BYTEA,
    email_blind_index VARCHAR(64),
    
    birthdate_ciphertext BYTEA NOT NULL,
    birthdate_nonce BYTEA NOT NULL,
    birthdate_tag BYTEA NOT NULL,
    
    rank VARCHAR(100) NOT NULL,
    position VARCHAR(150) NOT NULL,
    service_type VARCHAR(100) NOT NULL,
    status VARCHAR(50) DEFAULT 'ACTIVE', -- ACTIVE, INACTIVE, LEAVE
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES security.users(id) ON DELETE SET NULL
);

CREATE TABLE core.organization_unit_commanders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_unit_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE CASCADE,
    commander_id UUID NOT NULL REFERENCES workforce.employees(id) ON DELETE CASCADE,
    assigned_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    is_active BOOLEAN DEFAULT TRUE,
    CONSTRAINT uq_org_unit_active_commander UNIQUE (org_unit_id, is_active)
);


CREATE TABLE workforce.employee_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES workforce.employees(id) ON DELETE CASCADE,
    change_type VARCHAR(100) NOT NULL, -- TRANSFER, PROMOTION, COMMANDER_CHANGE, etc.
    org_unit_id UUID REFERENCES core.organization_units(id) ON DELETE SET NULL,
    commander_id UUID REFERENCES workforce.employees(id) ON DELETE SET NULL,
    rank VARCHAR(100),
    position VARCHAR(150),
    service_type VARCHAR(100),
    status VARCHAR(50),
    snapshot_json JSONB NOT NULL, -- JSON state before change
    effective_from TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    effective_to TIMESTAMP WITH TIME ZONE,
    change_reason TEXT,
    recorded_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE workforce.employee_command_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES workforce.employees(id) ON DELETE CASCADE,
    commander_id UUID REFERENCES workforce.employees(id) ON DELETE SET NULL,
    effective_from TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    effective_to TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE workforce.employee_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES workforce.employees(id) ON DELETE CASCADE,
    org_unit_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE RESTRICT,
    position VARCHAR(150) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE,
    assignment_type VARCHAR(50) DEFAULT 'PERMANENT', -- PERMANENT, TEMPORARY, DEPLOYMENT
    assignment_reason TEXT NOT NULL,
    approved_by UUID NOT NULL REFERENCES security.users(id) ON DELETE RESTRICT,
    end_reason TEXT DEFAULT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES security.users(id) ON DELETE SET NULL
);

CREATE TABLE workforce.main_statuses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL UNIQUE, -- Office, Sick, Vacation, Course
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE workforce.office_sub_statuses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    main_status_id UUID NOT NULL REFERENCES workforce.main_statuses(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, main_status_id)
);

CREATE TABLE workforce.schedule_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    organization_unit_id UUID NOT NULL UNIQUE REFERENCES core.organization_units(id) ON DELETE CASCADE,
    scheduling_mode VARCHAR(50) DEFAULT 'DIRECT_STATUS',
    unassigned_threshold NUMERIC DEFAULT 10.0,
    sick_threshold NUMERIC DEFAULT 5.0,
    shortage_threshold NUMERIC DEFAULT 70.0,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE workforce.shift_types (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    organization_unit_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    active BOOLEAN DEFAULT TRUE,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE workforce.schedule_statuses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    code VARCHAR(50) NOT NULL,
    name VARCHAR(100) NOT NULL,
    category VARCHAR(50) NOT NULL,
    color VARCHAR(20),
    is_active BOOLEAN DEFAULT TRUE,
    sort_order INTEGER DEFAULT 0,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_tenant_status_code UNIQUE (tenant_id, code)
);

CREATE TABLE workforce.employee_daily_schedule (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES workforce.employees(id) ON DELETE CASCADE,
    organization_unit_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE CASCADE,
    schedule_date DATE NOT NULL,
    status_id UUID NOT NULL REFERENCES workforce.schedule_statuses(id) ON DELETE RESTRICT,
    shift_type_id UUID REFERENCES workforce.shift_types(id) ON DELETE SET NULL,
    start_time TIME DEFAULT NULL,
    end_time TIME DEFAULT NULL,
    notes TEXT,
    created_by_commander_id UUID REFERENCES security.users(id) ON DELETE SET NULL,
    updated_by_commander_id UUID REFERENCES security.users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_employee_schedule_date UNIQUE (employee_id, schedule_date)
);




-- ============================================================================
-- SCHEMA: shifts
-- ============================================================================

CREATE TABLE shifts.shift_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_unit_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    required_staff_count INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES security.users(id) ON DELETE SET NULL
);

CREATE TABLE shifts.shift_recurrence_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shift_template_id UUID NOT NULL REFERENCES shifts.shift_templates(id) ON DELETE CASCADE,
    frequency VARCHAR(50) NOT NULL, -- DAILY, WEEKLY, MONTHLY
    days_of_week INTEGER[], -- Days array [1,2,3,4,5] (1=Monday)
    start_date DATE NOT NULL,
    end_date DATE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL
);

CREATE TABLE shifts.shift_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shift_template_id UUID NOT NULL REFERENCES shifts.shift_templates(id) ON DELETE RESTRICT,
    schedule_date DATE NOT NULL,
    start_time_override TIME,
    end_time_override TIME,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    UNIQUE (shift_template_id, schedule_date)
);

CREATE TABLE shifts.shift_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shift_schedule_id UUID NOT NULL REFERENCES shifts.shift_schedules(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES workforce.employees(id) ON DELETE CASCADE,
    status VARCHAR(50) DEFAULT 'SCHEDULED', -- SCHEDULED, PRESENT, ABSENT
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (shift_schedule_id, employee_id)
);

CREATE TABLE shifts.employee_shift_attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shift_assignment_id UUID REFERENCES shifts.shift_assignments(id) ON DELETE SET NULL,
    employee_id UUID NOT NULL REFERENCES workforce.employees(id) ON DELETE CASCADE,
    check_in_time TIMESTAMP WITH TIME ZONE,
    check_out_time TIMESTAMP WITH TIME ZONE,
    attendance_status VARCHAR(50) NOT NULL, -- PRESENT, LATE, ABSENT, PARTIAL
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE shifts.shift_swaps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    requesting_employee_id UUID NOT NULL REFERENCES workforce.employees(id) ON DELETE CASCADE,
    target_employee_id UUID NOT NULL REFERENCES workforce.employees(id) ON DELETE CASCADE,
    source_schedule_id UUID NOT NULL REFERENCES shifts.shift_schedules(id) ON DELETE CASCADE,
    target_schedule_id UUID NOT NULL REFERENCES shifts.shift_schedules(id) ON DELETE CASCADE,
    status VARCHAR(50) DEFAULT 'PENDING', -- PENDING, APPROVED, REJECTED
    notes TEXT,
    reviewed_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);


-- ============================================================================
-- SCHEMA: comms
-- ============================================================================

CREATE TABLE comms.birthday_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(150) NOT NULL,
    message_body TEXT NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE comms.birthday_delivery_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES workforce.employees(id) ON DELETE CASCADE,
    celebration_year INTEGER NOT NULL,
    channel VARCHAR(50) NOT NULL, -- WHATSAPP, EMAIL, SYSTEM
    sent_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    delivery_status VARCHAR(50) NOT NULL, -- SENT, FAILED
    delivered_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    error_message TEXT,
    CONSTRAINT uq_employee_birthday_year_channel UNIQUE(employee_id, celebration_year, channel)
);

CREATE TABLE comms.whatsapp_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL UNIQUE,
    content TEXT NOT NULL,
    language_code VARCHAR(10) DEFAULT 'en',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE comms.whatsapp_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    template_id UUID REFERENCES comms.whatsapp_templates(id) ON DELETE SET NULL,
    recipient_phone VARCHAR(50) NOT NULL,
    message_body TEXT NOT NULL,
    priority INTEGER DEFAULT 1,
    retry_count INTEGER DEFAULT 0,
    status VARCHAR(50) DEFAULT 'PENDING', -- PENDING, PROCESSING, SENT, FAILED
    provider_message_id VARCHAR(255),
    scheduled_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE comms.whatsapp_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    queue_id UUID,
    recipient_phone VARCHAR(50) NOT NULL,
    message_body TEXT NOT NULL,
    status VARCHAR(50) NOT NULL, -- DELIVERED, FAILED
    sent_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    error_message TEXT
);

CREATE TABLE comms.notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id UUID REFERENCES security.users(id) ON DELETE SET NULL,
    priority VARCHAR(50) DEFAULT 'NORMAL',
    category VARCHAR(100) NOT NULL,
    title VARCHAR(255) NOT NULL,
    body TEXT NOT NULL,
    action_url VARCHAR(255),
    expiration_date TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES security.users(id) ON DELETE SET NULL
);

CREATE TABLE comms.notification_targets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    notification_id UUID NOT NULL REFERENCES comms.notifications(id) ON DELETE CASCADE,
    target_type VARCHAR(50) NOT NULL, -- USER, ORGANIZATION_UNIT, ROLE
    target_id UUID NOT NULL, -- Matches target type id
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE comms.notification_read_receipts (
    notification_id UUID NOT NULL REFERENCES comms.notifications(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES security.users(id) ON DELETE CASCADE,
    read_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (notification_id, user_id)
);

CREATE TABLE comms.notification_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    notification_id UUID NOT NULL REFERENCES comms.notifications(id) ON DELETE CASCADE,
    channel VARCHAR(50) NOT NULL, -- PUSH, EMAIL, WHATSAPP, IN_APP
    status VARCHAR(50) DEFAULT 'PENDING',
    provider_message_id VARCHAR(255),
    sent_at TIMESTAMP WITH TIME ZONE,
    failed_reason TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);


-- ============================================================================
-- SCHEMA: ai
-- ============================================================================

CREATE TABLE ai.ai_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES security.users(id) ON DELETE CASCADE,
    title VARCHAR(255) DEFAULT 'Chat session',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE ai.ai_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES ai.ai_sessions(id) ON DELETE CASCADE,
    sender VARCHAR(50) NOT NULL, -- USER, ASSISTANT
    content TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE ai.ai_prompts_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    user_id UUID REFERENCES security.users(id) ON DELETE SET NULL,
    prompt_text TEXT NOT NULL,
    response_text TEXT NOT NULL,
    tokens_used INTEGER,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE ai.ai_knowledge_base (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    content TEXT NOT NULL,
    source_url VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE ai.ai_knowledge_tags (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL UNIQUE
);

CREATE TABLE ai.ai_knowledge_tag_mappings (
    article_id UUID NOT NULL REFERENCES ai.ai_knowledge_base(id) ON DELETE CASCADE,
    tag_id UUID NOT NULL REFERENCES ai.ai_knowledge_tags(id) ON DELETE CASCADE,
    PRIMARY KEY (article_id, tag_id)
);


-- ============================================================================
-- SCHEMA: support
-- ============================================================================

CREATE TABLE support.feedback_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES security.users(id) ON DELETE CASCADE,
    assigned_to UUID REFERENCES security.users(id) ON DELETE SET NULL,
    category VARCHAR(100) NOT NULL, -- BUG_REPORT, FEATURE_REQUEST, etc.
    title VARCHAR(250) NOT NULL,
    description TEXT NOT NULL,
    priority VARCHAR(50) DEFAULT 'NORMAL',
    status VARCHAR(50) DEFAULT 'PENDING',
    resolution_comment TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES security.users(id) ON DELETE SET NULL
);

CREATE TABLE support.attachments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_type VARCHAR(100) NOT NULL, -- E.g. transfer_requests
    entity_id UUID NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    storage_path VARCHAR(500) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    file_size BIGINT NOT NULL,
    checksum_sha256 VARCHAR(64) NOT NULL,
    virus_scan_status VARCHAR(50) DEFAULT 'PENDING',
    is_quarantined BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL
);


-- ============================================================================
-- SCHEMA: audit
-- ============================================================================

-- Outbox Events
CREATE TABLE audit.system_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID REFERENCES core.tenants(id) ON DELETE CASCADE,
    event_type VARCHAR(100) NOT NULL,
    aggregate_type VARCHAR(100) NOT NULL,
    aggregate_id UUID NOT NULL,
    payload JSONB NOT NULL,
    is_processed BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE audit.attachment_access_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    attachment_id UUID NOT NULL REFERENCES support.attachments(id) ON DELETE CASCADE,
    user_id UUID REFERENCES security.users(id) ON DELETE SET NULL,
    action VARCHAR(50) NOT NULL, -- VIEW, DOWNLOAD
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- audit.dashboard_snapshots was removed and migrated to workforce.dashboard_snapshots in Phase 7.1


-- PARTITIONED Audit Logs table (Partitioned by Range of created_at)
CREATE TABLE audit.audit_logs (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    user_id UUID REFERENCES security.users(id) ON DELETE SET NULL,
    session_id VARCHAR(100),
    request_id UUID NOT NULL,
    event_type VARCHAR(100) NOT NULL, -- Security event categorization
    action VARCHAR(100) NOT NULL, -- INSERT, UPDATE, DELETE
    table_name VARCHAR(100) NOT NULL,
    record_id UUID NOT NULL,
    old_values JSONB DEFAULT NULL,
    new_values JSONB DEFAULT NULL,
    ip_address VARCHAR(50) NOT NULL,
    user_agent TEXT NOT NULL,
    severity VARCHAR(50) DEFAULT 'INFO',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id, created_at) -- Partition key must be part of primary key in PG
) PARTITION BY RANGE (created_at);


-- ============================================================================
-- Phase 6 Tables
-- ============================================================================

CREATE TABLE workforce.employee_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES workforce.employees(id) ON DELETE CASCADE,
    from_unit_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE RESTRICT,
    to_unit_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE RESTRICT,
    requested_by UUID NOT NULL REFERENCES security.users(id) ON DELETE RESTRICT,
    approved_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    reason TEXT,
    status VARCHAR(50) NOT NULL,
    requested_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    approved_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    completed_at TIMESTAMP WITH TIME ZONE DEFAULT NULL
);

CREATE TABLE core.notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    organization_unit_id UUID REFERENCES core.organization_units(id) ON DELETE CASCADE,
    user_id UUID REFERENCES security.users(id) ON DELETE CASCADE,
    notification_type VARCHAR(100) NOT NULL,
    severity VARCHAR(50) NOT NULL,
    message TEXT NOT NULL,
    status VARCHAR(50) DEFAULT 'UNREAD',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    read_at TIMESTAMP WITH TIME ZONE DEFAULT NULL
);


-- ============================================================================
-- Phase 7 Tables: Administration, Business Rules, Automation, Templates
-- ============================================================================

CREATE TABLE core.business_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    organization_unit_id UUID REFERENCES core.organization_units(id) ON DELETE CASCADE,
    rule_type VARCHAR(100) NOT NULL,         -- SICK_THRESHOLD, MANPOWER_MIN, TRANSFER_APPROVAL, etc.
    name VARCHAR(150) NOT NULL,
    description TEXT,
    condition_json JSONB NOT NULL DEFAULT '{}',  -- Rule condition parameters
    action_json JSONB NOT NULL DEFAULT '{}',     -- Action parameters when triggered
    is_active BOOLEAN DEFAULT TRUE,
    priority INTEGER DEFAULT 100,               -- Lower = evaluated first
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE core.automation_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    trigger_event VARCHAR(100) NOT NULL,          -- SICK_EXCEEDED, MANPOWER_SHORTAGE, PENDING_TRANSFER, etc.
    condition_json JSONB NOT NULL DEFAULT '{}',   -- Evaluation conditions
    action_type VARCHAR(100) NOT NULL,            -- NOTIFY_COMMANDER, CREATE_ALERT, ESCALATE, etc.
    action_config JSONB NOT NULL DEFAULT '{}',    -- Action parameters (recipient, message template, etc.)
    schedule_cron VARCHAR(100),                   -- Cron expression for scheduled triggers (optional)
    is_active BOOLEAN DEFAULT TRUE,
    last_triggered_at TIMESTAMP WITH TIME ZONE,
    trigger_count INTEGER DEFAULT 0,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE core.notification_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    notification_type VARCHAR(100) NOT NULL,    -- TRANSFER_APPROVED, MANPOWER_SHORTAGE, etc.
    channel VARCHAR(50) NOT NULL DEFAULT 'IN_APP',  -- IN_APP, EMAIL, SMS, WEBHOOK
    subject VARCHAR(255),                       -- Email subject (null for in-app)
    body_template TEXT NOT NULL,                -- Mustache/Jinja2-style template text
    variables_json JSONB NOT NULL DEFAULT '[]', -- Available variable names for preview
    is_active BOOLEAN DEFAULT TRUE,
    is_default BOOLEAN DEFAULT FALSE,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_template_type_channel UNIQUE (tenant_id, notification_type, channel)
);


-- ============================================================================
-- Phase 7.1 Tables: Analytics Database Foundation
-- ============================================================================

CREATE TABLE workforce.dashboard_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    org_unit_id UUID NOT NULL REFERENCES core.organization_units(id) ON DELETE CASCADE,
    snapshot_date DATE NOT NULL,
    snapshot_hour INTEGER NOT NULL,
    total_employees INTEGER DEFAULT 0,
    assigned_employees INTEGER DEFAULT 0,
    unassigned_employees INTEGER DEFAULT 0,
    available_count INTEGER DEFAULT 0,
    sick_count INTEGER DEFAULT 0,
    vacation_count INTEGER DEFAULT 0,
    training_count INTEGER DEFAULT 0,
    mission_count INTEGER DEFAULT 0,
    reinforcement_count INTEGER DEFAULT 0,
    other_count INTEGER DEFAULT 0,
    readiness_percentage NUMERIC(5,2) DEFAULT 100.00,
    status_distribution JSONB DEFAULT '{}',
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_workforce_snapshot_unit_date_hour UNIQUE (tenant_id, org_unit_id, snapshot_date, snapshot_hour)
);

CREATE TABLE workforce.alert_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    org_unit_id UUID REFERENCES core.organization_units(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    metric_name VARCHAR(100) NOT NULL,
    operator VARCHAR(10) NOT NULL CHECK (operator IN ('>', '>=', '<', '<=', '=', '!=')),
    threshold_value NUMERIC(10,2) NOT NULL,
    evaluation_period VARCHAR(50) NOT NULL CHECK (evaluation_period IN ('TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS')),
    severity VARCHAR(50) NOT NULL DEFAULT 'WARNING',
    is_active BOOLEAN DEFAULT TRUE,
    created_by UUID REFERENCES security.users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE workforce.generated_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
    org_unit_id UUID REFERENCES core.organization_units(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    report_type VARCHAR(100) NOT NULL,
    parameters_json JSONB DEFAULT '{}',
    format VARCHAR(20) NOT NULL,
    file_path VARCHAR(512),
    file_size INTEGER,
    download_count INTEGER DEFAULT 0,
    status VARCHAR(50) DEFAULT 'PENDING',
    error_message TEXT,
    generated_by UUID NOT NULL REFERENCES security.users(id) ON DELETE CASCADE,
    started_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    
    -- Extended results fields
    file_name VARCHAR(255),
    generated_at TIMESTAMP WITH TIME ZONE,
    duration_ms INTEGER,
    mime_type VARCHAR(100),
    checksum VARCHAR(64)
);


CREATE TABLE audit.job_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID REFERENCES core.tenants(id) ON DELETE CASCADE,
    job_name VARCHAR(100) NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMP WITH TIME ZONE,
    duration_ms INTEGER,
    success BOOLEAN NOT NULL,
    error_message TEXT,
    records_processed INTEGER DEFAULT 0
);


CREATE TABLE workforce.report_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(100) NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    supported_formats VARCHAR(100) NOT NULL,
    enabled BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);


-- ============================================================================
-- Internal chat, push subscriptions, conversations and support tables
-- (same definitions as database/migrations/003_chat_and_missing_tables.sql)
-- ============================================================================

-- One row per recipient. Ids are text because system notices are sent by "admin".
CREATE TABLE IF NOT EXISTS core.chat_messages (
    id SERIAL PRIMARY KEY,
    tenant_id TEXT,
    sender_id TEXT NOT NULL,
    sender_first TEXT,
    sender_last TEXT,
    recipient_id TEXT NOT NULL,
    title TEXT,
    description TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    read_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_sender ON core.chat_messages (LOWER(sender_id), created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_recipient ON core.chat_messages (LOWER(recipient_id), created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_unread ON core.chat_messages (LOWER(recipient_id)) WHERE read_at IS NULL;

-- Kept in the database because the API runs as several processes / instances.
CREATE TABLE IF NOT EXISTS core.chat_presence (
    user_id TEXT PRIMARY KEY,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    chat_status TEXT NOT NULL DEFAULT 'online',
    chat_status_custom TEXT,
    typing_to TEXT,
    typing_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS core.push_subscriptions (
    id SERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    endpoint TEXT UNIQUE NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON core.push_subscriptions (LOWER(user_id));

CREATE TABLE IF NOT EXISTS core.announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    priority VARCHAR(50) DEFAULT 'normal',
    status VARCHAR(50) DEFAULT 'active',
    target_audience VARCHAR(100) DEFAULT 'all',
    created_by TEXT,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS core.conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id VARCHAR(64) DEFAULT 'default-tenant',
    type VARCHAR(32) NOT NULL DEFAULT 'DIRECT',
    title VARCHAR(255),
    description TEXT,
    avatar_url TEXT,
    created_by UUID,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    is_archived BOOLEAN DEFAULT FALSE,
    settings JSONB DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS core.conversation_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES core.conversations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    role VARCHAR(32) DEFAULT 'MEMBER',
    joined_at TIMESTAMPTZ DEFAULT NOW(),
    left_at TIMESTAMPTZ,
    permissions JSONB DEFAULT '{}'::jsonb,
    UNIQUE (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_conv_members_conv ON core.conversation_members (conversation_id);
CREATE INDEX IF NOT EXISTS idx_conv_members_user ON core.conversation_members (user_id);

CREATE TABLE IF NOT EXISTS core.conversation_user_states (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES core.conversations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    last_read_message_id UUID,
    unread_count INTEGER DEFAULT 0,
    is_muted BOOLEAN DEFAULT FALSE,
    is_archived BOOLEAN DEFAULT FALSE,
    is_pinned BOOLEAN DEFAULT FALSE,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_conv_user_states ON core.conversation_user_states (user_id, conversation_id);

CREATE TABLE IF NOT EXISTS core.messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES core.conversations(id) ON DELETE CASCADE,
    sender_id UUID NOT NULL,
    content TEXT NOT NULL,
    message_type VARCHAR(32) DEFAULT 'TEXT',
    status VARCHAR(32) DEFAULT 'SENT',
    reply_to_message_id UUID REFERENCES core.messages(id) ON DELETE SET NULL,
    forwarded_from_message_id UUID REFERENCES core.messages(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    edited_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    deleted_by UUID
);
CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON core.messages (conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS core.message_reads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID NOT NULL REFERENCES core.messages(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    read_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (message_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_message_reads_msg ON core.message_reads (message_id);
CREATE INDEX IF NOT EXISTS idx_message_reads_user ON core.message_reads (user_id);

CREATE TABLE IF NOT EXISTS core.message_attachments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID NOT NULL REFERENCES core.messages(id) ON DELETE CASCADE,
    filename VARCHAR(255) NOT NULL,
    mime_type VARCHAR(128) NOT NULL,
    file_size INTEGER NOT NULL,
    storage_path TEXT NOT NULL,
    thumbnail_path TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_attachments_msg ON core.message_attachments (message_id);

CREATE TABLE IF NOT EXISTS security.user_preferences (
    user_id VARCHAR(255) PRIMARY KEY,
    theme VARCHAR(50) DEFAULT 'dark',
    language VARCHAR(10) DEFAULT 'he',
    notification_preferences JSONB DEFAULT '{}'::jsonb,
    dashboard_layout JSONB DEFAULT '{}'::jsonb,
    default_page VARCHAR(100) DEFAULT '/dashboard',
    table_density VARCHAR(50) DEFAULT 'comfortable',
    accessibility_preferences JSONB DEFAULT '{}'::jsonb,
    display_preferences JSONB DEFAULT '{}'::jsonb,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS support.alert_reads (
    user_id TEXT NOT NULL,
    alert_id TEXT NOT NULL,
    read_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (user_id, alert_id)
);

CREATE TABLE IF NOT EXISTS support.archive_access_grants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id VARCHAR(100) NOT NULL,
    ticket_id UUID,
    start_date DATE,
    end_date DATE,
    duration VARCHAR(20) NOT NULL,
    expires_at TIMESTAMPTZ,
    granted_by VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_archive_grants_user ON support.archive_access_grants (user_id, expires_at);

CREATE TABLE IF NOT EXISTS support.incidents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    severity VARCHAR(50) DEFAULT 'medium',
    status VARCHAR(50) DEFAULT 'OPEN',
    affected_system VARCHAR(100) DEFAULT 'כללי',
    affected_users TEXT DEFAULT '',
    description TEXT DEFAULT '',
    resolution TEXT DEFAULT '',
    timeline JSONB DEFAULT '[]'::jsonb,
    started_at TIMESTAMPTZ DEFAULT NOW(),
    resolved_at TIMESTAMPTZ,
    created_by TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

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

-- Rows outside the prepared monthly partitions; without it auditing stops when they run out
CREATE TABLE IF NOT EXISTS audit.audit_logs_default PARTITION OF audit.audit_logs DEFAULT;

-- Columns the application uses that older installations may not have
ALTER TABLE security.users
    ADD COLUMN IF NOT EXISTS terms_accepted BOOLEAN DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
ALTER TABLE workforce.employees
    ADD COLUMN IF NOT EXISTS city VARCHAR(100),
    ADD COLUMN IF NOT EXISTS emergency_contact VARCHAR(255);
ALTER TABLE support.feedback_reports
    ADD COLUMN IF NOT EXISTS screenshot_url TEXT,
    ADD COLUMN IF NOT EXISTS context_page VARCHAR(255),
    ADD COLUMN IF NOT EXISTS start_date DATE,
    ADD COLUMN IF NOT EXISTS end_date DATE,
    ADD COLUMN IF NOT EXISTS access_duration VARCHAR(20),
    ADD COLUMN IF NOT EXISTS access_expires_at TIMESTAMPTZ;


-- Password reset codes, shared by all server instances. Only a hash of the code is kept.
CREATE TABLE IF NOT EXISTS security.password_reset_codes (
    user_id TEXT PRIMARY KEY,
    state JSONB NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- >>> 03_indexes.sql
-- ============================================================================
-- Nexus Database Schema - Indexing Strategy
-- ============================================================================

-- 1. Foreign Key Indexes (Optimize joins and cascade checks)
CREATE INDEX idx_users_tenant ON security.users(tenant_id);
CREATE INDEX idx_roles_tenant ON security.roles(tenant_id);
CREATE INDEX idx_service_accounts_tenant ON security.service_accounts(tenant_id);
CREATE INDEX idx_org_units_tenant ON core.organization_units(tenant_id);
CREATE INDEX idx_employees_user ON workforce.employees(user_id);
CREATE INDEX idx_employees_org ON workforce.employees(org_unit_id);
CREATE INDEX idx_employees_commander ON workforce.employees(commander_id);

-- 2. Organization Unit Tree Closure Index
CREATE INDEX idx_org_unit_closure_search 
    ON core.organization_unit_closure(ancestor_id, descendant_id, depth);

-- 3. Trigram Fuzzy Search Indexes (Requires pg_trgm extension)
CREATE INDEX idx_employees_name_trgm 
    ON workforce.employees USING gin ((first_name || ' ' || last_name) gin_trgm_ops);
    
-- 4. PII Blind Index Lookups (Exact matching indexes)
CREATE INDEX idx_employees_email_blind ON workforce.employees(email_blind_index) WHERE email_blind_index IS NOT NULL;
CREATE INDEX idx_employees_phone_blind ON workforce.employees(phone_blind_index) WHERE phone_blind_index IS NOT NULL;

-- 5. Active Assignment Filter Index (Guarantees only one active assignment per employee)
CREATE UNIQUE INDEX idx_active_employee_assignment 
    ON workforce.employee_assignments(employee_id) 
    WHERE is_active = TRUE AND deleted_at IS NULL;

-- 6. Daily Status Log Lookups
CREATE INDEX idx_daily_status_composite 
    ON workforce.employee_daily_schedule(schedule_date, status_id);

-- 7. Shift Roster Lookups
CREATE INDEX idx_shift_schedules_date ON shifts.shift_schedules(schedule_date);
CREATE INDEX idx_shift_assignments_composite ON shifts.shift_assignments(shift_schedule_id, employee_id);

-- 8. Notifications Recipient Index
CREATE INDEX idx_notifications_recipient_unread 
    ON comms.notifications(created_by) WHERE deleted_at IS NULL;

CREATE INDEX idx_notif_receipts_user ON comms.notification_read_receipts(user_id);

-- 9. High-Performance Dashboard Snapshot Index
CREATE INDEX idx_snapshots_composite 
    ON workforce.dashboard_snapshots(tenant_id, org_unit_id, snapshot_date);


-- 10. Audit Log Performance
CREATE INDEX idx_audit_logs_lookup ON audit.audit_logs(table_name, record_id);
CREATE INDEX idx_audit_logs_request ON audit.audit_logs(request_id);
CREATE INDEX idx_audit_logs_tenant_timestamp ON audit.audit_logs(tenant_id, created_at);


-- Phase 6 Indexes
CREATE INDEX idx_transfers_tenant ON workforce.employee_transfers(tenant_id);
CREATE INDEX idx_transfers_employee ON workforce.employee_transfers(employee_id);
CREATE INDEX idx_transfers_status ON workforce.employee_transfers(status);
CREATE INDEX idx_transfers_from_unit ON workforce.employee_transfers(from_unit_id);
CREATE INDEX idx_transfers_to_unit ON workforce.employee_transfers(to_unit_id);

CREATE INDEX idx_notifications_tenant ON core.notifications(tenant_id);
CREATE INDEX idx_notifications_user ON core.notifications(user_id);
CREATE INDEX idx_notifications_unit ON core.notifications(organization_unit_id);
CREATE INDEX idx_notifications_status ON core.notifications(status);


-- Phase 7.1 Indexes: Analytics Database Foundation
CREATE INDEX idx_workforce_alert_rules_tenant_metric ON workforce.alert_rules(tenant_id, metric_name, is_active);
CREATE INDEX idx_workforce_generated_reports_tenant_user ON workforce.generated_reports(tenant_id, generated_by, created_at DESC);

-- >>> 04_triggers.sql
-- ============================================================================
-- Nexus Database Schema - Stored Procedures & Triggers
-- ============================================================================

-- ============================================================================
-- 1. Auto-update Timestamp Trigger Function
-- ============================================================================

CREATE OR REPLACE FUNCTION core.fn_update_timestamp()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Attach update timestamp triggers
CREATE TRIGGER tr_tenants_timestamp BEFORE UPDATE ON core.tenants
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_org_unit_types_timestamp BEFORE UPDATE ON core.organization_unit_types
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_org_units_timestamp BEFORE UPDATE ON core.organization_units
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_users_timestamp BEFORE UPDATE ON security.users
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_roles_timestamp BEFORE UPDATE ON security.roles
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_employees_timestamp BEFORE UPDATE ON workforce.employees
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_employee_daily_status_timestamp BEFORE UPDATE ON workforce.employee_daily_schedule
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_shift_templates_timestamp BEFORE UPDATE ON shifts.shift_templates
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_shift_schedules_timestamp BEFORE UPDATE ON shifts.shift_schedules
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_feedback_reports_timestamp BEFORE UPDATE ON support.feedback_reports
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


-- ============================================================================
-- 2. Organization Unit Hierarchy Closure Triggers
-- ============================================================================

-- Loop Cycle Prevention check on Insert / Update
CREATE OR REPLACE FUNCTION core.fn_check_circular_hierarchy()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.parent_id IS NOT NULL THEN
        -- If parent is self, fail immediately
        IF NEW.id = NEW.parent_id THEN
            RAISE EXCEPTION 'Circular hierarchy detected: parent_id cannot be self (% = %)', NEW.id, NEW.parent_id;
        END IF;

        -- If new parent is currently a descendant of self, circular loop exists
        IF EXISTS (
            SELECT 1 FROM core.organization_unit_closure
            WHERE ancestor_id = NEW.id AND descendant_id = NEW.parent_id
        ) THEN
            RAISE EXCEPTION 'Circular hierarchy detected: parent unit % is a descendant of unit %', NEW.parent_id, NEW.id;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER tr_org_units_cycle_check
    BEFORE INSERT OR UPDATE ON core.organization_units
    FOR EACH ROW EXECUTE FUNCTION core.fn_check_circular_hierarchy();


-- Maintain closure tree tables automatically
CREATE OR REPLACE FUNCTION core.fn_maintain_hierarchy_closure()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        -- 1. Insert self-mapping entry (depth 0)
        INSERT INTO core.organization_unit_closure (ancestor_id, descendant_id, depth)
        VALUES (NEW.id, NEW.id, 0);

        -- 2. Pull mappings of parent ancestors
        IF NEW.parent_id IS NOT NULL THEN
            INSERT INTO core.organization_unit_closure (ancestor_id, descendant_id, depth)
            SELECT ancestor_id, NEW.id, depth + 1
            FROM core.organization_unit_closure
            WHERE descendant_id = NEW.parent_id;
        END IF;

    ELSIF TG_OP = 'UPDATE' THEN
        -- If parent has changed, rebuild closure branches
        IF COALESCE(NEW.parent_id, '00000000-0000-0000-0000-000000000000'::UUID) != 
           COALESCE(OLD.parent_id, '00000000-0000-0000-0000-000000000000'::UUID) THEN
            
            -- Delete old mappings representing ancestors of OLD parent
            DELETE FROM core.organization_unit_closure
            WHERE descendant_id IN (
                SELECT descendant_id 
                FROM core.organization_unit_closure 
                WHERE ancestor_id = OLD.id
            )
            AND ancestor_id IN (
                SELECT ancestor_id 
                FROM core.organization_unit_closure 
                WHERE descendant_id = OLD.id AND ancestor_id != OLD.id
            );

            -- Insert new ancestor mappings for NEW parent
            IF NEW.parent_id IS NOT NULL THEN
                INSERT INTO core.organization_unit_closure (ancestor_id, descendant_id, depth)
                SELECT tbl_ancestor.ancestor_id, tbl_descendant.descendant_id, tbl_ancestor.depth + tbl_descendant.depth + 1
                FROM core.organization_unit_closure tbl_ancestor
                CROSS JOIN core.organization_unit_closure tbl_descendant
                WHERE tbl_ancestor.descendant_id = NEW.parent_id
                AND tbl_descendant.ancestor_id = NEW.id;
            END IF;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER tr_org_units_closure_maintain
    AFTER INSERT OR UPDATE ON core.organization_units
    FOR EACH ROW EXECUTE FUNCTION core.fn_maintain_hierarchy_closure();


-- Phase 7 & 7.1 updated_at Triggers
CREATE TRIGGER tr_business_rules_timestamp BEFORE UPDATE ON core.business_rules
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_automation_rules_timestamp BEFORE UPDATE ON core.automation_rules
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_notification_templates_timestamp BEFORE UPDATE ON core.notification_templates
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_dashboard_snapshots_timestamp BEFORE UPDATE ON workforce.dashboard_snapshots
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

CREATE TRIGGER tr_alert_rules_timestamp BEFORE UPDATE ON workforce.alert_rules
    FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();

-- >>> 05_rls_policies.sql
-- ============================================================================
-- Nexus Database Schema - Row-Level Security (RLS) Policies
-- ============================================================================

-- Enable RLS on core tenant-direct tables
ALTER TABLE core.organization_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.organization_unit_commanders ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.service_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.roles ENABLE ROW LEVEL SECURITY;

-- Enable RLS on workforce tables
ALTER TABLE workforce.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE workforce.employee_assignments ENABLE ROW LEVEL SECURITY;

-- Enable RLS on shifts schedules
ALTER TABLE shifts.shift_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE shifts.shift_schedules ENABLE ROW LEVEL SECURITY;

-- Enable RLS on supporting logs and systems
ALTER TABLE audit.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit.system_events ENABLE ROW LEVEL SECURITY;


-- ============================================================================
-- 1. Direct Tenant Isolation Policies
-- ============================================================================

CREATE POLICY tenant_isolation_org_units ON core.organization_units
    FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);

CREATE POLICY tenant_isolation_users ON security.users
    FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);

CREATE POLICY tenant_isolation_service_accounts ON security.service_accounts
    FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);

CREATE POLICY tenant_isolation_roles ON security.roles
    FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);

CREATE POLICY tenant_isolation_system_events ON audit.system_events
    FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);

CREATE POLICY tenant_isolation_audit_logs ON audit.audit_logs
    FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);


-- ============================================================================
-- 2. Explicit Child Tenant Resolution Policies (Mapped via organization units)
-- ============================================================================

CREATE POLICY employee_tenant_policy ON workforce.employees
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM core.organization_units ou
            WHERE ou.id = employees.org_unit_id
            AND ou.tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
        )
    );

CREATE POLICY employee_assignments_tenant_policy ON workforce.employee_assignments
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM core.organization_units ou
            WHERE ou.id = employee_assignments.org_unit_id
            AND ou.tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
        )
    );

CREATE POLICY shift_templates_tenant_policy ON shifts.shift_templates
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM core.organization_units ou
            WHERE ou.id = shift_templates.org_unit_id
            AND ou.tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
        )
    );

CREATE POLICY shift_schedules_tenant_policy ON shifts.shift_schedules
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM shifts.shift_templates st
            JOIN core.organization_units ou ON ou.id = st.org_unit_id
            WHERE st.id = shift_schedules.shift_template_id
            AND ou.tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
        )
    );

CREATE POLICY unit_commanders_tenant_policy ON core.organization_unit_commanders
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM core.organization_units ou
            WHERE ou.id = organization_unit_commanders.org_unit_id
            AND ou.tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
        )
    );

ALTER TABLE workforce.schedule_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE workforce.shift_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE workforce.employee_daily_schedule ENABLE ROW LEVEL SECURITY;

CREATE POLICY settings_tenant_policy ON workforce.schedule_settings
    FOR ALL USING (
        tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
    );

CREATE POLICY shift_types_tenant_policy ON workforce.shift_types
    FOR ALL USING (
        tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
    );

CREATE POLICY schedule_tenant_policy ON workforce.employee_daily_schedule
    FOR ALL USING (
        tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
    );

ALTER TABLE workforce.schedule_statuses ENABLE ROW LEVEL SECURITY;

CREATE POLICY statuses_tenant_policy ON workforce.schedule_statuses
    FOR ALL USING (
        tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
    );


ALTER TABLE core.alerts ENABLE ROW LEVEL SECURITY;

CREATE POLICY alerts_tenant_policy ON core.alerts
    FOR ALL USING (
        tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
    );


ALTER TABLE workforce.employee_transfers ENABLE ROW LEVEL SECURITY;

CREATE POLICY transfers_tenant_policy ON workforce.employee_transfers
    FOR ALL USING (
        tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
    );


ALTER TABLE core.notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY notifications_tenant_policy ON core.notifications
    FOR ALL USING (
        tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID
    );


-- Phase 7 & 7.1 RLS Policies
ALTER TABLE core.business_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.automation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.notification_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE workforce.dashboard_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE workforce.alert_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE workforce.generated_reports ENABLE ROW LEVEL SECURITY;

CREATE POLICY business_rules_tenant_policy ON core.business_rules
    FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);

CREATE POLICY automation_rules_tenant_policy ON core.automation_rules
    FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);

CREATE POLICY notification_templates_tenant_policy ON core.notification_templates
    FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);

CREATE POLICY snapshots_tenant_policy ON workforce.dashboard_snapshots
    FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);

CREATE POLICY alert_rules_tenant_policy ON workforce.alert_rules
    FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);

CREATE POLICY generated_reports_tenant_policy ON workforce.generated_reports
    FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);

ALTER TABLE audit.job_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY job_history_tenant_policy ON audit.job_history
    FOR ALL USING (tenant_id IS NULL OR tenant_id = NULLIF(current_setting('app.current_tenant_id', TRUE), '')::UUID);

ALTER TABLE workforce.report_templates ENABLE ROW LEVEL SECURITY;

CREATE POLICY templates_global_policy ON workforce.report_templates
    FOR SELECT USING (TRUE);

-- >>> 06_seed.sql
-- ============================================================================
-- Nexus Database Schema - Default Seed Metadata
-- ============================================================================

-- 1. Seed Organization Unit Tiers
INSERT INTO core.organization_unit_types (name, rank) VALUES
    ('Branch', 1),
    ('Department', 2),
    ('Section', 3),
    ('Team', 4)
ON CONFLICT (name) DO NOTHING;

-- 2. Seed Main Daily Statuses
INSERT INTO workforce.main_statuses (name) VALUES
    ('Office'),
    ('Sick'),
    ('Reinforcement'),
    ('Course'),
    ('Vacation'),
    ('Vacation Abroad')
ON CONFLICT (name) DO NOTHING;

-- 3. Seed Office Sub Statuses (Must map to parent main_status 'Office')
-- Note: Requires resolving the main_status_id for 'Office'
DO $$
DECLARE
    office_id UUID;
    emp_group_id UUID;
    shift_group_id UUID;
    transfer_group_id UUID;
    report_group_id UUID;
    org_group_id UUID;
BEGIN
    SELECT id INTO office_id FROM workforce.main_statuses WHERE name = 'Office';
    
    IF office_id IS NOT NULL THEN
        INSERT INTO workforce.office_sub_statuses (main_status_id, name) VALUES
            (office_id, 'Office'),
            (office_id, 'Field'),
            (office_id, 'Work From Home')
        ON CONFLICT DO NOTHING;
    END IF;

    -- Seed Permission Groups
    INSERT INTO security.permission_groups (id, name, description) VALUES
        ('11111111-1111-1111-1111-111111111111', 'Employee Management', 'Operations managing employees and postings'),
        ('22222222-2222-2222-2222-222222222222', 'Shift Management', 'Roster scheduling templates and assignments'),
        ('33333333-3333-3333-3333-333333333333', 'Transfer Management', 'Employee transfer request routing workflows'),
        ('44444444-4444-4444-4444-444444444444', 'Reports Management', 'Audits and WFM CSV reports export'),
        ('55555555-5555-5555-5555-555555555555', 'Organization Management', 'Operations managing units and hierarchies')
    ON CONFLICT (name) DO NOTHING;

    SELECT id INTO emp_group_id FROM security.permission_groups WHERE name = 'Employee Management';
    SELECT id INTO shift_group_id FROM security.permission_groups WHERE name = 'Shift Management';
    SELECT id INTO transfer_group_id FROM security.permission_groups WHERE name = 'Transfer Management';
    SELECT id INTO report_group_id FROM security.permission_groups WHERE name = 'Reports Management';
    SELECT id INTO org_group_id FROM security.permission_groups WHERE name = 'Organization Management';

    -- Seed Permissions
    IF emp_group_id IS NOT NULL THEN
        INSERT INTO security.permissions (group_id, code, description) VALUES
            (emp_group_id, 'employees.view', 'Allows viewing employee profile details'),
            (emp_group_id, 'employees.create', 'Allows onboarding new employees'),
            (emp_group_id, 'employees.update', 'Allows updating employee records'),
            (emp_group_id, 'employees.delete', 'Allows soft-deleting employees'),
            (emp_group_id, 'employees.history.view', 'Allows viewing employee chronological timeline'),
            (emp_group_id, 'notifications.view', 'Allows viewing received notifications'),
            (emp_group_id, 'notifications.manage', 'Allows managing and marking notifications as read')
        ON CONFLICT (code) DO NOTHING;
    END IF;

    IF shift_group_id IS NOT NULL THEN
        INSERT INTO security.permissions (group_id, code, description) VALUES
            (shift_group_id, 'shifts.view', 'Allows viewing schedules and shift rosters'),
            (shift_group_id, 'shifts.manage', 'Allows modifying shift templates and schedules'),
            (shift_group_id, 'schedule.view', 'Allows viewing daily schedules'),
            (shift_group_id, 'schedule.create', 'Allows creating schedule entries'),
            (shift_group_id, 'schedule.update', 'Allows updating schedule entries'),
            (shift_group_id, 'schedule.delete', 'Allows deleting schedule entries'),
            (shift_group_id, 'schedule.manage_settings', 'Allows managing unit scheduling settings'),
            (shift_group_id, 'schedule.statuses.view', 'Allows viewing scheduling statuses'),
            (shift_group_id, 'schedule.statuses.manage', 'Allows managing custom scheduling statuses'),
            (shift_group_id, 'schedule.bulk_update', 'Allows bulk status assignments'),
            (shift_group_id, 'schedule.dashboard.view', 'Allows viewing scheduling dashboard summary'),
            (shift_group_id, 'dashboard.view', 'Allows viewing daily operational intelligence dashboard'),
            (shift_group_id, 'dashboard.export', 'Allows exporting dashboard manpower planning summaries'),
            (shift_group_id, 'dashboard.manage_alerts', 'Allows managing persistent operational alerts')
        ON CONFLICT (code) DO NOTHING;
    END IF;


    IF transfer_group_id IS NOT NULL THEN
        INSERT INTO security.permissions (group_id, code, description) VALUES
            (transfer_group_id, 'transfers.view', 'Allows viewing employee unit transfers requests'),
            (transfer_group_id, 'transfers.request', 'Allows requesting employee transfers'),
            (transfer_group_id, 'transfers.approve', 'Allows signing off and approving transfers')
        ON CONFLICT (code) DO NOTHING;
    END IF;

    IF report_group_id IS NOT NULL THEN
        INSERT INTO security.permissions (group_id, code, description) VALUES
            (report_group_id, 'reports.export', 'Allows exporting dashboard analytics reports')
        ON CONFLICT (code) DO NOTHING;
    END IF;

    IF org_group_id IS NOT NULL THEN
        INSERT INTO security.permissions (group_id, code, description) VALUES
            (org_group_id, 'organization.view', 'Allows viewing organization structure and units'),
            (org_group_id, 'organization.create', 'Allows creating new organization units'),
            (org_group_id, 'organization.update', 'Allows updating organization units'),
            (org_group_id, 'organization.delete', 'Allows soft-deleting organization units'),
            (org_group_id, 'organization.manage_hierarchy', 'Allows structural changes and movements of units')
        ON CONFLICT (code) DO NOTHING;
    END IF;

END $$;


-- ============================================================================
-- 9. Default tenant, roles and organization units
--
-- The ids match the ones the application derives from its unit numbers
-- (team 1001 -> 00000000-0000-0000-0000-000000001001), so employees can be added
-- to any unit on a new database.
--
-- No user is created here. The backend creates the first 'admin' account from
-- INITIAL_ADMIN_PASSWORD on the first login attempt, and forces a password change.
-- ============================================================================
DO $$
DECLARE
    tenant_uuid UUID := '00000000-0000-0000-0000-000000000001';
    role_uuid UUID := '00000000-0000-0000-0000-0000000000a1';
BEGIN
    INSERT INTO core.tenants (id, name, code, is_active)
    VALUES (tenant_uuid, 'Default Tenant', 'DEFAULT', true)
    ON CONFLICT DO NOTHING;

    INSERT INTO security.roles (id, tenant_id, name, description) VALUES
        (role_uuid, tenant_uuid, 'ADMIN', 'System Administrator'),
        (gen_random_uuid(), tenant_uuid, 'COMMANDER', 'Unit commander'),
        (gen_random_uuid(), tenant_uuid, 'OFFICER', 'Officer')
    ON CONFLICT (tenant_id, name) DO NOTHING;

    INSERT INTO security.role_permissions (role_id, permission_id, permission_scope_type)
    SELECT role_uuid, id, 'GLOBAL'
    FROM security.permissions
    ON CONFLICT DO NOTHING;

    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, code, name, description)
    SELECT u.id, tenant_uuid, u.parent_id, t.id, u.code, u.name, u.name
    FROM (VALUES
        ('00000000-0000-0000-0000-000000000001'::uuid, NULL, 'Department', 'ROOT', 'מטה הפיקוד'),
        ('00000000-0000-0000-0000-000000000002'::uuid, '00000000-0000-0000-0000-000000000001'::uuid, 'Department', 'EMPOWERMENT_DEPT', 'מחלקת התעצמות'),
        ('00000000-0000-0000-0000-000000000003'::uuid, '00000000-0000-0000-0000-000000000001'::uuid, 'Department', 'OPERATIONAL_RESPONSE_DEPT', 'מחלקת מענה מבצעי'),
        ('00000000-0000-0000-0000-000000000101'::uuid, '00000000-0000-0000-0000-000000000001'::uuid, 'Section', 'TECH_OPS_CYBER_SECT', 'מדור הסייבר המבצעי'),
        ('00000000-0000-0000-0000-000000000102'::uuid, '00000000-0000-0000-0000-000000000001'::uuid, 'Section', 'TECH_CYBER_SYS_SECT', 'מדור מערכות הסייבר'),
        ('00000000-0000-0000-0000-000000000103'::uuid, '00000000-0000-0000-0000-000000000001'::uuid, 'Section', 'TECH_SIGMA_SECT', 'מדור סיגמ"ה'),
        ('00000000-0000-0000-0000-000000000201'::uuid, '00000000-0000-0000-0000-000000000002'::uuid, 'Section', 'EMP_STRAT_PLAN_SECT', 'מדור תכנון ייעודי ואסטרטגיה'),
        ('00000000-0000-0000-0000-000000000202'::uuid, '00000000-0000-0000-0000-000000000002'::uuid, 'Section', 'EMP_OPS_DIR_SECT', 'מדור הכוונה מבצעית'),
        ('00000000-0000-0000-0000-000000000301'::uuid, '00000000-0000-0000-0000-000000000003'::uuid, 'Section', 'OPS_FIELD_SECT', 'מדור שטח'),
        ('00000000-0000-0000-0000-000000000302'::uuid, '00000000-0000-0000-0000-000000000003'::uuid, 'Section', 'OPS_NAT_UNITS_SECT', 'מדור יחידות ארציות'),
        ('00000000-0000-0000-0000-000000000303'::uuid, '00000000-0000-0000-0000-000000000003'::uuid, 'Section', 'OPS_CONTROL_SECT', 'מדור שליטה מבצעית'),
        ('00000000-0000-0000-0000-000000000304'::uuid, '00000000-0000-0000-0000-000000000003'::uuid, 'Section', 'OPS_NAT_CYBER_SECT', 'מדור סייבר ארצי'),
        ('00000000-0000-0000-0000-000000001001'::uuid, '00000000-0000-0000-0000-000000000101'::uuid, 'Team', 'TEAM_1001', 'חוליית מו"פ'),
        ('00000000-0000-0000-0000-000000001002'::uuid, '00000000-0000-0000-0000-000000000101'::uuid, 'Team', 'TEAM_1002', 'חוליית סייבר מבצעי'),
        ('00000000-0000-0000-0000-000000001003'::uuid, '00000000-0000-0000-0000-000000000101'::uuid, 'Team', 'TEAM_1003', 'חוליית נגישות בסייבר'),
        ('00000000-0000-0000-0000-000000001004'::uuid, '00000000-0000-0000-0000-000000000102'::uuid, 'Team', 'TEAM_1004', 'חוליית חברות תקשורת'),
        ('00000000-0000-0000-0000-000000001005'::uuid, '00000000-0000-0000-0000-000000000102'::uuid, 'Team', 'TEAM_1005', 'חולייה פרויקטים ואמצעים'),
        ('00000000-0000-0000-0000-000000001006'::uuid, '00000000-0000-0000-0000-000000000103'::uuid, 'Team', 'TEAM_1006', 'חוליית אמצעי קצה'),
        ('00000000-0000-0000-0000-000000001007'::uuid, '00000000-0000-0000-0000-000000000103'::uuid, 'Team', 'TEAM_1007', 'חוליית סיוע מבצעי'),
        ('00000000-0000-0000-0000-000000001008'::uuid, '00000000-0000-0000-0000-000000000103'::uuid, 'Team', 'TEAM_1008', 'חוליית מענים מהירים'),
        ('00000000-0000-0000-0000-000000002001'::uuid, '00000000-0000-0000-0000-000000000201'::uuid, 'Team', 'TEAM_2001', 'חוליית תקציב'),
        ('00000000-0000-0000-0000-000000002002'::uuid, '00000000-0000-0000-0000-000000000201'::uuid, 'Team', 'TEAM_2002', 'חוליית מערכה (אורית)'),
        ('00000000-0000-0000-0000-000000002003'::uuid, '00000000-0000-0000-0000-000000000201'::uuid, 'Team', 'TEAM_2003', 'חוליית מערכה (רפאל)'),
        ('00000000-0000-0000-0000-000000002004'::uuid, '00000000-0000-0000-0000-000000000201'::uuid, 'Team', 'TEAM_2004', 'חוליית נ"מ'),
        ('00000000-0000-0000-0000-000000002005'::uuid, '00000000-0000-0000-0000-000000000201'::uuid, 'Team', 'TEAM_2005', 'חוליית קש"ח ושותפויות'),
        ('00000000-0000-0000-0000-000000002006'::uuid, '00000000-0000-0000-0000-000000000202'::uuid, 'Team', 'TEAM_2006', 'חוליית הפקה ארצית'),
        ('00000000-0000-0000-0000-000000002007'::uuid, '00000000-0000-0000-0000-000000000202'::uuid, 'Team', 'TEAM_2007', 'חוליית ב"ר'),
        ('00000000-0000-0000-0000-000000002008'::uuid, '00000000-0000-0000-0000-000000000202'::uuid, 'Team', 'TEAM_2008', 'חוליית סייבר'),
        ('00000000-0000-0000-0000-000000002009'::uuid, '00000000-0000-0000-0000-000000000202'::uuid, 'Team', 'TEAM_2009', 'חוליית מחת"ק'),
        ('00000000-0000-0000-0000-000000002010'::uuid, '00000000-0000-0000-0000-000000000202'::uuid, 'Team', 'TEAM_2010', 'חוליית בקרות'),
        ('00000000-0000-0000-0000-000000003001'::uuid, '00000000-0000-0000-0000-000000000301'::uuid, 'Team', 'TEAM_3001', 'חוליית מ"מ'),
        ('00000000-0000-0000-0000-000000003002'::uuid, '00000000-0000-0000-0000-000000000301'::uuid, 'Team', 'TEAM_3002', 'חוליית ביטחון מידע וחסיונות'),
        ('00000000-0000-0000-0000-000000003003'::uuid, '00000000-0000-0000-0000-000000000301'::uuid, 'Team', 'TEAM_3003', 'חוליית חות"ם'),
        ('00000000-0000-0000-0000-000000003004'::uuid, '00000000-0000-0000-0000-000000000301'::uuid, 'Team', 'TEAM_3004', 'חוליית חוס"ם'),
        ('00000000-0000-0000-0000-000000003005'::uuid, '00000000-0000-0000-0000-000000000302'::uuid, 'Team', 'TEAM_3005', 'חוליית סלע'),
        ('00000000-0000-0000-0000-000000003006'::uuid, '00000000-0000-0000-0000-000000000302'::uuid, 'Team', 'TEAM_3006', 'חוליית שהם'),
        ('00000000-0000-0000-0000-000000003007'::uuid, '00000000-0000-0000-0000-000000000302'::uuid, 'Team', 'TEAM_3007', 'חוליית רשויות'),
        ('00000000-0000-0000-0000-000000003008'::uuid, '00000000-0000-0000-0000-000000000302'::uuid, 'Team', 'TEAM_3008', 'חוליית קיסר'),
        ('00000000-0000-0000-0000-000000003009'::uuid, '00000000-0000-0000-0000-000000000303'::uuid, 'Team', 'TEAM_3009', 'חוליית 7100'),
        ('00000000-0000-0000-0000-000000003010'::uuid, '00000000-0000-0000-0000-000000000303'::uuid, 'Team', 'TEAM_3010', 'חוליית 7103'),
        ('00000000-0000-0000-0000-000000003011'::uuid, '00000000-0000-0000-0000-000000000303'::uuid, 'Team', 'TEAM_3011', 'חוליית משל"ט טכנו סיגינטי'),
        ('00000000-0000-0000-0000-000000003012'::uuid, '00000000-0000-0000-0000-000000000304'::uuid, 'Team', 'TEAM_3012', 'חוליית מס"א'),
        ('00000000-0000-0000-0000-000000003013'::uuid, '00000000-0000-0000-0000-000000000304'::uuid, 'Team', 'TEAM_3013', 'חוליית קריפטו')
    ) AS u(id, parent_id, type_name, code, name)
    JOIN core.organization_unit_types t ON t.name = u.type_name
    ORDER BY u.id
    ON CONFLICT DO NOTHING;

    INSERT INTO workforce.schedule_settings (id, tenant_id, organization_unit_id, scheduling_mode)
    SELECT gen_random_uuid(), tenant_id, id, 'DIRECT_STATUS'
    FROM core.organization_units
    ON CONFLICT (organization_unit_id) DO NOTHING;
END $$;


-- ============================================================================
-- Phase 7 Seed: System Administration Permissions & Default Settings
-- ============================================================================
DO $$
DECLARE
    admin_group_id UUID;
    role_uuid UUID := '00000000-0000-0000-0000-0000000000a1';
BEGIN
    -- Create System Administration permission group
    INSERT INTO security.permission_groups (name, description) VALUES
        ('System Administration', 'Platform-wide configuration, audit, and automation management')
    ON CONFLICT (name) DO NOTHING;

    SELECT id INTO admin_group_id FROM security.permission_groups WHERE name = 'System Administration';

    IF admin_group_id IS NOT NULL THEN
        INSERT INTO security.permissions (group_id, code, description) VALUES
            (admin_group_id, 'system.settings.view',              'Allows viewing global system settings'),
            (admin_group_id, 'system.settings.manage',            'Allows modifying global system settings'),
            (admin_group_id, 'audit.view',                        'Allows viewing platform audit log events'),
            (admin_group_id, 'audit.export',                      'Allows exporting audit log as CSV'),
            (admin_group_id, 'automation.view',                   'Allows viewing automation rule definitions'),
            (admin_group_id, 'automation.manage',                  'Allows creating and managing automation rules'),
            (admin_group_id, 'business_rules.view',               'Allows viewing configured business rules'),
            (admin_group_id, 'business_rules.manage',             'Allows creating and managing business rules'),
            (admin_group_id, 'notification_templates.view',       'Allows viewing notification message templates'),
            (admin_group_id, 'notification_templates.manage',     'Allows editing notification message templates'),
            (admin_group_id, 'system_health.view',                'Allows viewing system health and status dashboard')
        ON CONFLICT (code) DO NOTHING;
    END IF;

    -- Grant all new permissions to admin role with GLOBAL scope
    INSERT INTO security.role_permissions (role_id, permission_id, permission_scope_type)
    SELECT role_uuid, id, 'GLOBAL'
    FROM security.permissions
    WHERE code IN (
        'system.settings.view', 'system.settings.manage',
        'audit.view', 'audit.export',
        'automation.view', 'automation.manage',
        'business_rules.view', 'business_rules.manage',
        'notification_templates.view', 'notification_templates.manage',
        'system_health.view'
    )
    ON CONFLICT DO NOTHING;

END $$;


-- ============================================================================
-- Phase 7 Seed: Default System Settings
-- ============================================================================
INSERT INTO core.system_settings (key, value, description) VALUES
    ('scheduling_mode_default',     'DIRECT_STATUS',  'Default scheduling mode for new organization units'),
    ('session_timeout_minutes',     '480',             'Idle session timeout in minutes'),
    ('dashboard_refresh_seconds',   '60',              'Commander dashboard auto-refresh interval in seconds'),
    ('default_timezone',            'Asia/Jerusalem',  'Platform default timezone for date/time display'),
    ('default_language',            'he',              'Platform default language code (he/en)'),
    ('date_format',                 'DD/MM/YYYY',      'Display date format used across the platform'),
    ('working_days',                '0,1,2,3,4',       'Comma-separated day indices (0=Sun … 6=Sat)'),
    ('weekend_days',                '5,6',             'Comma-separated weekend day indices'),
    ('sick_alert_threshold_pct',    '10',              'Alert when sick percentage exceeds this value'),
    ('unavailable_alert_threshold', '20',              'Alert when unavailable percentage exceeds this value'),
    ('min_manpower_threshold_pct',  '70',              'Minimum acceptable manpower coverage percentage'),
    ('transfer_require_approval',   'true',            'Whether transfers require commander approval'),
    ('password_min_length',         '8',               'Minimum password length for user accounts'),
    ('max_failed_login_attempts',   '5',               'Lock account after this many consecutive failures'),
    ('notification_email_enabled',  'false',           'Enable email notification dispatch'),
    ('notification_sms_enabled',    'false',           'Enable SMS notification dispatch'),
    ('scheduler_snapshot_interval', '60',              'Minutes between snapshot generation background runs'),
    ('scheduler_alert_interval',    '5',               'Minutes between alert evaluation background checks'),
    ('scheduler_cleanup_interval',  '1440',            'Minutes between expired logs and files pruning runs'),
    ('scheduler_retention_days',    '90',              'Data retention threshold in days for logs and snapshots')
ON CONFLICT (key) DO NOTHING;


-- ============================================================================
-- Phase 7.1 Seed: Analytics Permissions and Default Rules
-- ============================================================================
DO $$
DECLARE
    analytics_group_id UUID;
    role_uuid UUID := '00000000-0000-0000-0000-0000000000a1';
    tenant_uuid UUID := '00000000-0000-0000-0000-000000000001';
BEGIN
    -- Create Analytics permission group
    INSERT INTO security.permission_groups (name, description) VALUES
        ('Analytics & Reports', 'Operations for viewing and managing workforce intelligence, snapshots, and generated reports')
    ON CONFLICT (name) DO NOTHING;

    SELECT id INTO analytics_group_id FROM security.permission_groups WHERE name = 'Analytics & Reports';

    IF analytics_group_id IS NOT NULL THEN
        INSERT INTO security.permissions (group_id, code, description) VALUES
            (analytics_group_id, 'analytics.view',     'Allows viewing dashboard snapshots, metrics, and generated reports'),
            (analytics_group_id, 'analytics.manage',   'Allows managing alert rules and triggering report generation tasks'),
            (analytics_group_id, 'analytics.export',   'Allows exporting analytics metrics and generated reports data')
        ON CONFLICT (code) DO NOTHING;
    END IF;

    -- Grant permissions to admin role globally
    INSERT INTO security.role_permissions (role_id, permission_id, permission_scope_type)
    SELECT role_uuid, id, 'GLOBAL'
    FROM security.permissions
    WHERE code IN ('analytics.view', 'analytics.manage', 'analytics.export')
    ON CONFLICT DO NOTHING;

    -- Seed default alert rule for sick rate threshold (> 10% sick rate over LAST_7_DAYS)
    INSERT INTO workforce.alert_rules (tenant_id, name, metric_name, operator, threshold_value, evaluation_period, severity, is_active) VALUES
    (tenant_uuid, 'Sick Rate High Alert', 'SICK_PERCENTAGE', '>', 10.00, 'LAST_7_DAYS', 'WARNING', true)
    ON CONFLICT DO NOTHING;

    -- Seed default report templates
    INSERT INTO workforce.report_templates (code, name, description, supported_formats, enabled) VALUES
    ('manpower_summary', 'Manpower Summary', 'Manpower availability and readiness dashboard report', 'PDF,EXCEL,CSV', true),
    ('alert_log', 'Alert Log', 'Active and resolved system alerts history log', 'PDF,EXCEL,CSV', true),
    ('schedule_details', 'Schedule Details', 'Detailed employee workforce shifts schedules roster', 'PDF,EXCEL,CSV', true),
    ('organization_summary', 'Organization Summary', 'Organization unit metadata and summary statistics', 'PDF,EXCEL,CSV', true),
    ('attendance_statistics', 'Attendance Statistics', 'Employee daily attendance and absence tracking report', 'PDF,EXCEL,CSV', true),
    ('personnel_distribution', 'Personnel Distribution', 'Workforce distribution across categories and roles', 'PDF,EXCEL,CSV', true)
    ON CONFLICT (code) DO NOTHING;

END $$;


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
