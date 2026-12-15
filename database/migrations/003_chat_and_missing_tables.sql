-- Tables and columns the application uses that were never part of the schema files.
-- Without them internal chat, presence and push notifications fail on a new database.
-- Safe to run more than once.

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
