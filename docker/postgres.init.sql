-- ============================================================================
-- Nexus (UNIT) database: schema + reference seed
--
-- Part 1 is `pg_dump --schema-only --no-owner` of the running nexus database
-- (2026-12-15, PostgreSQL 18), adjusted to load on Cloud SQL PostgreSQL 16 in one
-- transaction: psql \restrict lines and SET transaction_timeout (PG17+) removed,
-- SET / search_path made transaction-local.
-- Part 2 is the reference seed (statuses, permissions, org units, settings) from
-- the previous init file. The admin user gets its password from BOOTSTRAP_ADMIN_PASSWORD.
--
-- Loaded by docker-compose (initdb) and by the backend on first start against an
-- empty database (DB_AUTO_INIT=true, backend/app/database/bootstrap.py).
-- To refresh part 1: dump the reference database again and redo the same edits.
-- ============================================================================

--
-- PostgreSQL database dump
--


-- Dumped from database version 18.1
-- Dumped by pg_dump version 18.1

SET LOCAL statement_timeout = 0;
SET LOCAL lock_timeout = 0;
SET LOCAL idle_in_transaction_session_timeout = 0;
SET LOCAL client_encoding = 'UTF8';
SET LOCAL standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', true);
SET LOCAL check_function_bodies = false;
SET LOCAL xmloption = content;
SET LOCAL client_min_messages = warning;
SET LOCAL row_security = off;

--
-- Name: ai; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA ai;


--
-- Name: audit; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA audit;


--
-- Name: comms; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA comms;


--
-- Name: core; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA core;


--
-- Name: security; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA security;


--
-- Name: shifts; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA shifts;


--
-- Name: support; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA support;


--
-- Name: workforce; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA workforce;


--
-- Name: workforce_planning; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA workforce_planning;


--
-- Name: ltree; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS ltree WITH SCHEMA public;


--
-- Name: EXTENSION ltree; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION ltree IS 'data type for hierarchical tree-like structures';


--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


--
-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';


--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;


--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';


--
-- Name: uuid-ossp; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;


--
-- Name: EXTENSION "uuid-ossp"; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION "uuid-ossp" IS 'generate universally unique identifiers (UUIDs)';


--
-- Name: fn_check_circular_hierarchy(); Type: FUNCTION; Schema: core; Owner: -
--

CREATE FUNCTION core.fn_check_circular_hierarchy() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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
$$;


--
-- Name: fn_maintain_hierarchy_closure(); Type: FUNCTION; Schema: core; Owner: -
--

CREATE FUNCTION core.fn_maintain_hierarchy_closure() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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
$$;


--
-- Name: fn_update_timestamp(); Type: FUNCTION; Schema: core; Owner: -
--

CREATE FUNCTION core.fn_update_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$;


SET LOCAL default_tablespace = '';

SET LOCAL default_table_access_method = heap;

--
-- Name: ai_knowledge_base; Type: TABLE; Schema: ai; Owner: -
--

CREATE TABLE ai.ai_knowledge_base (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    title character varying(255) NOT NULL,
    content text NOT NULL,
    source_url character varying(255),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: ai_knowledge_tag_mappings; Type: TABLE; Schema: ai; Owner: -
--

CREATE TABLE ai.ai_knowledge_tag_mappings (
    article_id uuid NOT NULL,
    tag_id uuid NOT NULL
);


--
-- Name: ai_knowledge_tags; Type: TABLE; Schema: ai; Owner: -
--

CREATE TABLE ai.ai_knowledge_tags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(100) NOT NULL
);


--
-- Name: ai_messages; Type: TABLE; Schema: ai; Owner: -
--

CREATE TABLE ai.ai_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    sender character varying(50) NOT NULL,
    content text NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: ai_prompts_history; Type: TABLE; Schema: ai; Owner: -
--

CREATE TABLE ai.ai_prompts_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid,
    prompt_text text NOT NULL,
    response_text text NOT NULL,
    tokens_used integer,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: ai_sessions; Type: TABLE; Schema: ai; Owner: -
--

CREATE TABLE ai.ai_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    title character varying(255) DEFAULT 'Chat session'::character varying,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: attachment_access_logs; Type: TABLE; Schema: audit; Owner: -
--

CREATE TABLE audit.attachment_access_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    attachment_id uuid NOT NULL,
    user_id uuid,
    action character varying(50) NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: audit_logs; Type: TABLE; Schema: audit; Owner: -
--

CREATE TABLE audit.audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid,
    session_id character varying(100),
    request_id uuid NOT NULL,
    event_type character varying(100) NOT NULL,
    action character varying(100) NOT NULL,
    table_name character varying(100) NOT NULL,
    record_id uuid NOT NULL,
    old_values jsonb,
    new_values jsonb,
    ip_address character varying(50) NOT NULL,
    user_agent text NOT NULL,
    severity character varying(50) DEFAULT 'INFO'::character varying,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
)
PARTITION BY RANGE (created_at);


--
-- Name: audit_logs_default; Type: TABLE; Schema: audit; Owner: -
--

CREATE TABLE audit.audit_logs_default (
    id uuid DEFAULT gen_random_uuid() CONSTRAINT audit_logs_id_not_null NOT NULL,
    tenant_id uuid CONSTRAINT audit_logs_tenant_id_not_null NOT NULL,
    user_id uuid,
    session_id character varying(100),
    request_id uuid CONSTRAINT audit_logs_request_id_not_null NOT NULL,
    event_type character varying(100) CONSTRAINT audit_logs_event_type_not_null NOT NULL,
    action character varying(100) CONSTRAINT audit_logs_action_not_null NOT NULL,
    table_name character varying(100) CONSTRAINT audit_logs_table_name_not_null NOT NULL,
    record_id uuid CONSTRAINT audit_logs_record_id_not_null NOT NULL,
    old_values jsonb,
    new_values jsonb,
    ip_address character varying(50) CONSTRAINT audit_logs_ip_address_not_null NOT NULL,
    user_agent text CONSTRAINT audit_logs_user_agent_not_null NOT NULL,
    severity character varying(50) DEFAULT 'INFO'::character varying,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP CONSTRAINT audit_logs_created_at_not_null NOT NULL
);


--
-- Name: job_history; Type: TABLE; Schema: audit; Owner: -
--

CREATE TABLE audit.job_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid,
    job_name character varying(100) NOT NULL,
    started_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    finished_at timestamp with time zone,
    duration_ms integer,
    success boolean NOT NULL,
    error_message text,
    records_processed integer DEFAULT 0
);


--
-- Name: system_events; Type: TABLE; Schema: audit; Owner: -
--

CREATE TABLE audit.system_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid,
    event_type character varying(100) NOT NULL,
    aggregate_type character varying(100) NOT NULL,
    aggregate_id uuid NOT NULL,
    payload jsonb NOT NULL,
    is_processed boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: birthday_delivery_history; Type: TABLE; Schema: comms; Owner: -
--

CREATE TABLE comms.birthday_delivery_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    celebration_year integer NOT NULL,
    channel character varying(50) NOT NULL,
    sent_by uuid,
    delivery_status character varying(50) NOT NULL,
    delivered_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    error_message text
);


--
-- Name: birthday_templates; Type: TABLE; Schema: comms; Owner: -
--

CREATE TABLE comms.birthday_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title character varying(150) NOT NULL,
    message_body text NOT NULL,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: notification_deliveries; Type: TABLE; Schema: comms; Owner: -
--

CREATE TABLE comms.notification_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    notification_id uuid NOT NULL,
    channel character varying(50) NOT NULL,
    status character varying(50) DEFAULT 'PENDING'::character varying,
    provider_message_id character varying(255),
    sent_at timestamp with time zone,
    failed_reason text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: notification_read_receipts; Type: TABLE; Schema: comms; Owner: -
--

CREATE TABLE comms.notification_read_receipts (
    notification_id uuid NOT NULL,
    user_id uuid NOT NULL,
    read_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: notification_targets; Type: TABLE; Schema: comms; Owner: -
--

CREATE TABLE comms.notification_targets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    notification_id uuid NOT NULL,
    target_type character varying(50) NOT NULL,
    target_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: notifications; Type: TABLE; Schema: comms; Owner: -
--

CREATE TABLE comms.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sender_id uuid,
    priority character varying(50) DEFAULT 'NORMAL'::character varying,
    category character varying(100) NOT NULL,
    title character varying(255) NOT NULL,
    body text NOT NULL,
    action_url character varying(255),
    expiration_date timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone,
    created_by uuid,
    updated_by uuid
);


--
-- Name: whatsapp_history; Type: TABLE; Schema: comms; Owner: -
--

CREATE TABLE comms.whatsapp_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    queue_id uuid,
    recipient_phone character varying(50) NOT NULL,
    message_body text NOT NULL,
    status character varying(50) NOT NULL,
    sent_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    error_message text
);


--
-- Name: whatsapp_queue; Type: TABLE; Schema: comms; Owner: -
--

CREATE TABLE comms.whatsapp_queue (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    template_id uuid,
    recipient_phone character varying(50) NOT NULL,
    message_body text NOT NULL,
    priority integer DEFAULT 1,
    retry_count integer DEFAULT 0,
    status character varying(50) DEFAULT 'PENDING'::character varying,
    provider_message_id character varying(255),
    scheduled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: whatsapp_templates; Type: TABLE; Schema: comms; Owner: -
--

CREATE TABLE comms.whatsapp_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(100) NOT NULL,
    content text NOT NULL,
    language_code character varying(10) DEFAULT 'en'::character varying,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: alerts; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    organization_unit_id uuid NOT NULL,
    alert_type character varying(100) NOT NULL,
    severity character varying(50) NOT NULL,
    message text NOT NULL,
    status character varying(50) DEFAULT 'ACTIVE'::character varying,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    resolved_at timestamp with time zone
);


--
-- Name: announcements; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.announcements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    content text NOT NULL,
    priority character varying(50) DEFAULT 'normal'::character varying,
    status character varying(50) DEFAULT 'active'::character varying,
    target_audience character varying(100) DEFAULT 'all'::character varying,
    created_by text,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: automation_rules; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.automation_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(150) NOT NULL,
    description text,
    trigger_event character varying(100) NOT NULL,
    condition_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    action_type character varying(100) NOT NULL,
    action_config jsonb DEFAULT '{}'::jsonb NOT NULL,
    schedule_cron character varying(100),
    is_active boolean DEFAULT true,
    last_triggered_at timestamp with time zone,
    trigger_count integer DEFAULT 0,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: business_rules; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.business_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    organization_unit_id uuid,
    rule_type character varying(100) NOT NULL,
    name character varying(150) NOT NULL,
    description text,
    condition_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    action_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_active boolean DEFAULT true,
    priority integer DEFAULT 100,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: chat_messages; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.chat_messages (
    id integer NOT NULL,
    tenant_id text,
    sender_id text NOT NULL,
    sender_first text,
    sender_last text,
    recipient_id text NOT NULL,
    title text,
    description text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    read_at timestamp with time zone
);


--
-- Name: chat_messages_id_seq; Type: SEQUENCE; Schema: core; Owner: -
--

CREATE SEQUENCE core.chat_messages_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: chat_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: core; Owner: -
--

ALTER SEQUENCE core.chat_messages_id_seq OWNED BY core.chat_messages.id;


--
-- Name: chat_presence; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.chat_presence (
    user_id text NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    chat_status text DEFAULT 'online'::text NOT NULL,
    chat_status_custom text,
    typing_to text,
    typing_at timestamp with time zone
);


--
-- Name: conversation_members; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.conversation_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role character varying(32) DEFAULT 'MEMBER'::character varying,
    joined_at timestamp with time zone DEFAULT now(),
    left_at timestamp with time zone,
    permissions jsonb DEFAULT '{}'::jsonb
);


--
-- Name: conversation_user_states; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.conversation_user_states (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    last_read_message_id uuid,
    unread_count integer DEFAULT 0,
    is_muted boolean DEFAULT false,
    is_archived boolean DEFAULT false,
    is_pinned boolean DEFAULT false,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: conversations; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id character varying(64) DEFAULT 'default-tenant'::character varying,
    type character varying(32) DEFAULT 'DIRECT'::character varying NOT NULL,
    title character varying(255),
    description text,
    avatar_url text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    is_archived boolean DEFAULT false,
    settings jsonb DEFAULT '{}'::jsonb
);


--
-- Name: message_attachments; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.message_attachments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    message_id uuid NOT NULL,
    filename character varying(255) NOT NULL,
    mime_type character varying(128) NOT NULL,
    file_size integer NOT NULL,
    storage_path text NOT NULL,
    thumbnail_path text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: message_reads; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.message_reads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    message_id uuid NOT NULL,
    user_id uuid NOT NULL,
    read_at timestamp with time zone DEFAULT now()
);


--
-- Name: messages; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    sender_id uuid NOT NULL,
    content text NOT NULL,
    message_type character varying(32) DEFAULT 'TEXT'::character varying,
    status character varying(32) DEFAULT 'SENT'::character varying,
    reply_to_message_id uuid,
    forwarded_from_message_id uuid,
    created_at timestamp with time zone DEFAULT now(),
    edited_at timestamp with time zone,
    deleted_at timestamp with time zone,
    deleted_by uuid
);


--
-- Name: notification_templates; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.notification_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(150) NOT NULL,
    notification_type character varying(100) NOT NULL,
    channel character varying(50) DEFAULT 'IN_APP'::character varying NOT NULL,
    subject character varying(255),
    body_template text NOT NULL,
    variables_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_active boolean DEFAULT true,
    is_default boolean DEFAULT false,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: notifications; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    organization_unit_id uuid,
    user_id uuid,
    notification_type character varying(100) NOT NULL,
    severity character varying(50) NOT NULL,
    message text NOT NULL,
    status character varying(50) DEFAULT 'UNREAD'::character varying,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    read_at timestamp with time zone
);


--
-- Name: organization_settings; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.organization_settings (
    org_unit_id uuid NOT NULL,
    key character varying(100) NOT NULL,
    value text NOT NULL
);


--
-- Name: organization_unit_closure; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.organization_unit_closure (
    ancestor_id uuid NOT NULL,
    descendant_id uuid NOT NULL,
    depth integer NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: organization_unit_commanders; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.organization_unit_commanders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    org_unit_id uuid NOT NULL,
    commander_id uuid NOT NULL,
    assigned_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    is_active boolean DEFAULT true
);


--
-- Name: organization_unit_types; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.organization_unit_types (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(100) NOT NULL,
    rank integer NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: organization_units; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.organization_units (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    parent_id uuid,
    type_id uuid NOT NULL,
    name character varying(150) NOT NULL,
    code character varying(50) NOT NULL,
    description text,
    sort_order integer DEFAULT 0,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone,
    created_by uuid,
    updated_by uuid
);


--
-- Name: push_subscriptions; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.push_subscriptions (
    id integer NOT NULL,
    user_id text NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    user_agent text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: push_subscriptions_id_seq; Type: SEQUENCE; Schema: core; Owner: -
--

CREATE SEQUENCE core.push_subscriptions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: push_subscriptions_id_seq; Type: SEQUENCE OWNED BY; Schema: core; Owner: -
--

ALTER SEQUENCE core.push_subscriptions_id_seq OWNED BY core.push_subscriptions.id;


--
-- Name: system_settings; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.system_settings (
    key character varying(100) NOT NULL,
    value text NOT NULL,
    description text,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: tenants; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.tenants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(150) NOT NULL,
    code character varying(50) NOT NULL,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone
);


--
-- Name: permission_groups; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.permission_groups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(150) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: permissions; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.permissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    group_id uuid NOT NULL,
    code character varying(100) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: role_permissions; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.role_permissions (
    role_id uuid NOT NULL,
    permission_id uuid NOT NULL,
    permission_scope_type character varying(50) DEFAULT 'ORGANIZATION_UNIT'::character varying NOT NULL
);


--
-- Name: roles; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid,
    name character varying(100) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone,
    created_by uuid,
    updated_by uuid
);


--
-- Name: service_accounts; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.service_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(150) NOT NULL,
    api_key_hash character varying(255) NOT NULL,
    permissions jsonb,
    last_used_at timestamp with time zone,
    expires_at timestamp with time zone,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone
);


--
-- Name: user_login_history; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.user_login_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    tenant_id uuid,
    session_id uuid,
    login_method character varying(50) DEFAULT 'PASSWORD'::character varying,
    login_time timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    ip_address character varying(50) NOT NULL,
    device_information text,
    user_agent text NOT NULL,
    is_successful boolean NOT NULL,
    failure_reason text
);


--
-- Name: user_organization_access; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.user_organization_access (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    organization_unit_id uuid NOT NULL,
    access_type character varying(50) DEFAULT 'READ'::character varying,
    is_inheritable boolean DEFAULT true,
    is_temporary boolean DEFAULT false,
    valid_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone
);


--
-- Name: user_preferences; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.user_preferences (
    user_id character varying(255) NOT NULL,
    theme character varying(50) DEFAULT 'dark'::character varying,
    language character varying(10) DEFAULT 'he'::character varying,
    notification_preferences jsonb DEFAULT '{}'::jsonb,
    dashboard_layout jsonb DEFAULT '{}'::jsonb,
    default_page character varying(100) DEFAULT '/dashboard'::character varying,
    table_density character varying(50) DEFAULT 'comfortable'::character varying,
    accessibility_preferences jsonb DEFAULT '{}'::jsonb,
    display_preferences jsonb DEFAULT '{}'::jsonb,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: user_roles; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.user_roles (
    user_id uuid NOT NULL,
    role_id uuid NOT NULL
);


--
-- Name: user_security_credentials; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.user_security_credentials (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    credential_id text NOT NULL,
    public_key text NOT NULL,
    credential_type character varying(50) NOT NULL,
    counter bigint DEFAULT 0,
    device_name character varying(150) NOT NULL,
    backup_state boolean DEFAULT false,
    transports jsonb,
    is_active boolean DEFAULT true,
    last_verified_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: user_sessions; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.user_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    refresh_token_hash character varying(255) NOT NULL,
    device_name character varying(150),
    ip_address character varying(50),
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: user_settings; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.user_settings (
    user_id uuid NOT NULL,
    key character varying(100) NOT NULL,
    value text NOT NULL
);


--
-- Name: users; Type: TABLE; Schema: security; Owner: -
--

CREATE TABLE security.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    username character varying(100) NOT NULL,
    email character varying(255) NOT NULL,
    password_hash character varying(255),
    is_active boolean DEFAULT true,
    failed_login_attempts integer DEFAULT 0,
    locked_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone,
    created_by uuid,
    updated_by uuid,
    terms_accepted boolean DEFAULT false,
    terms_accepted_at timestamp with time zone
);


--
-- Name: employee_shift_attendance; Type: TABLE; Schema: shifts; Owner: -
--

CREATE TABLE shifts.employee_shift_attendance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    shift_assignment_id uuid,
    employee_id uuid NOT NULL,
    check_in_time timestamp with time zone,
    check_out_time timestamp with time zone,
    attendance_status character varying(50) NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: shift_assignments; Type: TABLE; Schema: shifts; Owner: -
--

CREATE TABLE shifts.shift_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    shift_schedule_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    status character varying(50) DEFAULT 'SCHEDULED'::character varying,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: shift_recurrence_rules; Type: TABLE; Schema: shifts; Owner: -
--

CREATE TABLE shifts.shift_recurrence_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    shift_template_id uuid NOT NULL,
    frequency character varying(50) NOT NULL,
    days_of_week integer[],
    start_date date NOT NULL,
    end_date date,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone
);


--
-- Name: shift_schedules; Type: TABLE; Schema: shifts; Owner: -
--

CREATE TABLE shifts.shift_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    shift_template_id uuid NOT NULL,
    schedule_date date NOT NULL,
    start_time_override time without time zone,
    end_time_override time without time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone,
    created_by uuid,
    updated_by uuid
);


--
-- Name: shift_swaps; Type: TABLE; Schema: shifts; Owner: -
--

CREATE TABLE shifts.shift_swaps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    requesting_employee_id uuid NOT NULL,
    target_employee_id uuid NOT NULL,
    source_schedule_id uuid NOT NULL,
    target_schedule_id uuid NOT NULL,
    status character varying(50) DEFAULT 'PENDING'::character varying,
    notes text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: shift_templates; Type: TABLE; Schema: shifts; Owner: -
--

CREATE TABLE shifts.shift_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    org_unit_id uuid NOT NULL,
    name character varying(100) NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    required_staff_count integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone,
    created_by uuid,
    updated_by uuid
);


--
-- Name: alert_reads; Type: TABLE; Schema: support; Owner: -
--

CREATE TABLE support.alert_reads (
    user_id text NOT NULL,
    alert_id text NOT NULL,
    read_at timestamp with time zone DEFAULT now()
);


--
-- Name: archive_access_grants; Type: TABLE; Schema: support; Owner: -
--

CREATE TABLE support.archive_access_grants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying(100) NOT NULL,
    ticket_id uuid,
    start_date date,
    end_date date,
    duration character varying(20) NOT NULL,
    expires_at timestamp with time zone,
    granted_by character varying(100),
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: attachments; Type: TABLE; Schema: support; Owner: -
--

CREATE TABLE support.attachments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entity_type character varying(100) NOT NULL,
    entity_id uuid NOT NULL,
    file_name character varying(255) NOT NULL,
    storage_path character varying(500) NOT NULL,
    mime_type character varying(100) NOT NULL,
    file_size bigint NOT NULL,
    checksum_sha256 character varying(64) NOT NULL,
    virus_scan_status character varying(50) DEFAULT 'PENDING'::character varying,
    is_quarantined boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone,
    created_by uuid
);


--
-- Name: employee_deletion_requests; Type: TABLE; Schema: support; Owner: -
--

CREATE TABLE support.employee_deletion_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id text NOT NULL,
    employee_id uuid NOT NULL,
    requested_by text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    status character varying(20) DEFAULT 'PENDING'::character varying NOT NULL,
    decided_by text,
    decision_note text,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT employee_deletion_requests_status_check CHECK (((status)::text = ANY ((ARRAY['PENDING'::character varying, 'APPROVED'::character varying, 'REJECTED'::character varying, 'CANCELLED'::character varying])::text[])))
);


--
-- Name: feedback_reports; Type: TABLE; Schema: support; Owner: -
--

CREATE TABLE support.feedback_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    assigned_to uuid,
    category character varying(100) NOT NULL,
    title character varying(250) NOT NULL,
    description text NOT NULL,
    priority character varying(50) DEFAULT 'NORMAL'::character varying,
    status character varying(50) DEFAULT 'PENDING'::character varying,
    resolution_comment text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone,
    created_by uuid,
    updated_by uuid,
    screenshot_url text,
    context_page character varying(255),
    start_date date,
    end_date date,
    access_duration character varying(20),
    access_expires_at timestamp with time zone
);


--
-- Name: incidents; Type: TABLE; Schema: support; Owner: -
--

CREATE TABLE support.incidents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    severity character varying(50) DEFAULT 'medium'::character varying,
    status character varying(50) DEFAULT 'OPEN'::character varying,
    affected_system character varying(100) DEFAULT 'כללי'::character varying,
    affected_users text DEFAULT ''::text,
    description text DEFAULT ''::text,
    resolution text DEFAULT ''::text,
    timeline jsonb DEFAULT '[]'::jsonb,
    started_at timestamp with time zone DEFAULT now(),
    resolved_at timestamp with time zone,
    created_by text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: alert_rules; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.alert_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    org_unit_id uuid,
    name character varying(150) NOT NULL,
    metric_name character varying(100) NOT NULL,
    operator character varying(10) NOT NULL,
    threshold_value numeric(10,2) NOT NULL,
    evaluation_period character varying(50) NOT NULL,
    severity character varying(50) DEFAULT 'WARNING'::character varying NOT NULL,
    is_active boolean DEFAULT true,
    created_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT alert_rules_evaluation_period_check CHECK (((evaluation_period)::text = ANY ((ARRAY['TODAY'::character varying, 'LAST_7_DAYS'::character varying, 'LAST_30_DAYS'::character varying])::text[]))),
    CONSTRAINT alert_rules_operator_check CHECK (((operator)::text = ANY ((ARRAY['>'::character varying, '>='::character varying, '<'::character varying, '<='::character varying, '='::character varying, '!='::character varying])::text[])))
);


--
-- Name: dashboard_snapshots; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.dashboard_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    org_unit_id uuid NOT NULL,
    snapshot_date date NOT NULL,
    snapshot_hour integer NOT NULL,
    total_employees integer DEFAULT 0,
    assigned_employees integer DEFAULT 0,
    unassigned_employees integer DEFAULT 0,
    available_count integer DEFAULT 0,
    sick_count integer DEFAULT 0,
    vacation_count integer DEFAULT 0,
    training_count integer DEFAULT 0,
    mission_count integer DEFAULT 0,
    reinforcement_count integer DEFAULT 0,
    other_count integer DEFAULT 0,
    readiness_percentage numeric(5,2) DEFAULT 100.00,
    status_distribution jsonb DEFAULT '{}'::jsonb,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: employee_assignments; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.employee_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    org_unit_id uuid NOT NULL,
    "position" character varying(150) NOT NULL,
    start_date date NOT NULL,
    end_date date,
    assignment_type character varying(50) DEFAULT 'PERMANENT'::character varying,
    assignment_reason text NOT NULL,
    approved_by uuid NOT NULL,
    end_reason text,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone,
    created_by uuid,
    updated_by uuid
);


--
-- Name: employee_command_history; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.employee_command_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    commander_id uuid,
    effective_from timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    effective_to timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: employee_daily_schedule; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.employee_daily_schedule (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    organization_unit_id uuid NOT NULL,
    schedule_date date NOT NULL,
    status_id uuid NOT NULL,
    shift_type_id uuid,
    start_time time without time zone,
    end_time time without time zone,
    notes text,
    created_by_commander_id uuid,
    updated_by_commander_id uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: employee_history; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.employee_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    change_type character varying(100) NOT NULL,
    org_unit_id uuid,
    commander_id uuid,
    rank character varying(100),
    "position" character varying(150),
    service_type character varying(100),
    status character varying(50),
    snapshot_json jsonb NOT NULL,
    effective_from timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    effective_to timestamp with time zone,
    change_reason text,
    recorded_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: employee_transfers; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.employee_transfers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    from_unit_id uuid NOT NULL,
    to_unit_id uuid NOT NULL,
    requested_by uuid NOT NULL,
    approved_by uuid,
    reason text,
    status character varying(50) NOT NULL,
    requested_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    approved_at timestamp with time zone,
    completed_at timestamp with time zone
);


--
-- Name: employees; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.employees (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    commander_id uuid,
    org_unit_id uuid NOT NULL,
    employee_number character varying(50) NOT NULL,
    first_name character varying(100) NOT NULL,
    last_name character varying(100) NOT NULL,
    phone_ciphertext bytea,
    phone_nonce bytea,
    phone_tag bytea,
    phone_blind_index character varying(64),
    email_ciphertext bytea,
    email_nonce bytea,
    email_tag bytea,
    email_blind_index character varying(64),
    birthdate_ciphertext bytea NOT NULL,
    birthdate_nonce bytea NOT NULL,
    birthdate_tag bytea NOT NULL,
    rank character varying(100) NOT NULL,
    "position" character varying(150) NOT NULL,
    service_type character varying(100) NOT NULL,
    status character varying(50) DEFAULT 'ACTIVE'::character varying,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deleted_at timestamp with time zone,
    created_by uuid,
    updated_by uuid,
    city character varying(100),
    emergency_contact character varying(255)
);


--
-- Name: generated_reports; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.generated_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    org_unit_id uuid,
    name character varying(255) NOT NULL,
    report_type character varying(100) NOT NULL,
    parameters_json jsonb DEFAULT '{}'::jsonb,
    format character varying(20) NOT NULL,
    file_path character varying(512),
    file_size integer,
    download_count integer DEFAULT 0,
    status character varying(50) DEFAULT 'PENDING'::character varying,
    error_message text,
    generated_by uuid NOT NULL,
    started_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    file_name character varying(255),
    generated_at timestamp with time zone,
    duration_ms integer,
    mime_type character varying(100),
    checksum character varying(64)
);


--
-- Name: main_statuses; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.main_statuses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(100) NOT NULL,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: office_sub_statuses; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.office_sub_statuses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    main_status_id uuid NOT NULL,
    name character varying(100) NOT NULL,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: report_templates; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.report_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(100) NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    supported_formats character varying(100) NOT NULL,
    enabled boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: schedule_settings; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.schedule_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    organization_unit_id uuid NOT NULL,
    scheduling_mode character varying(50) DEFAULT 'DIRECT_STATUS'::character varying,
    unassigned_threshold numeric DEFAULT 10.0,
    sick_threshold numeric DEFAULT 5.0,
    shortage_threshold numeric DEFAULT 70.0,
    created_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: schedule_statuses; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.schedule_statuses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    code character varying(50) NOT NULL,
    name character varying(100) NOT NULL,
    category character varying(50) NOT NULL,
    color character varying(20),
    is_active boolean DEFAULT true,
    sort_order integer DEFAULT 0,
    created_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: shift_types; Type: TABLE; Schema: workforce; Owner: -
--

CREATE TABLE workforce.shift_types (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    organization_unit_id uuid NOT NULL,
    name character varying(100) NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    active boolean DEFAULT true,
    created_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: audit_logs_default; Type: TABLE ATTACH; Schema: audit; Owner: -
--

ALTER TABLE ONLY audit.audit_logs ATTACH PARTITION audit.audit_logs_default DEFAULT;


--
-- Name: chat_messages id; Type: DEFAULT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.chat_messages ALTER COLUMN id SET DEFAULT nextval('core.chat_messages_id_seq'::regclass);


--
-- Name: push_subscriptions id; Type: DEFAULT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.push_subscriptions ALTER COLUMN id SET DEFAULT nextval('core.push_subscriptions_id_seq'::regclass);


--
-- Name: ai_knowledge_base ai_knowledge_base_pkey; Type: CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_knowledge_base
    ADD CONSTRAINT ai_knowledge_base_pkey PRIMARY KEY (id);


--
-- Name: ai_knowledge_tag_mappings ai_knowledge_tag_mappings_pkey; Type: CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_knowledge_tag_mappings
    ADD CONSTRAINT ai_knowledge_tag_mappings_pkey PRIMARY KEY (article_id, tag_id);


--
-- Name: ai_knowledge_tags ai_knowledge_tags_name_key; Type: CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_knowledge_tags
    ADD CONSTRAINT ai_knowledge_tags_name_key UNIQUE (name);


--
-- Name: ai_knowledge_tags ai_knowledge_tags_pkey; Type: CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_knowledge_tags
    ADD CONSTRAINT ai_knowledge_tags_pkey PRIMARY KEY (id);


--
-- Name: ai_messages ai_messages_pkey; Type: CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_messages
    ADD CONSTRAINT ai_messages_pkey PRIMARY KEY (id);


--
-- Name: ai_prompts_history ai_prompts_history_pkey; Type: CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_prompts_history
    ADD CONSTRAINT ai_prompts_history_pkey PRIMARY KEY (id);


--
-- Name: ai_sessions ai_sessions_pkey; Type: CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_sessions
    ADD CONSTRAINT ai_sessions_pkey PRIMARY KEY (id);


--
-- Name: attachment_access_logs attachment_access_logs_pkey; Type: CONSTRAINT; Schema: audit; Owner: -
--

ALTER TABLE ONLY audit.attachment_access_logs
    ADD CONSTRAINT attachment_access_logs_pkey PRIMARY KEY (id);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: audit; Owner: -
--

ALTER TABLE ONLY audit.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id, created_at);


--
-- Name: audit_logs_default audit_logs_default_pkey; Type: CONSTRAINT; Schema: audit; Owner: -
--

ALTER TABLE ONLY audit.audit_logs_default
    ADD CONSTRAINT audit_logs_default_pkey PRIMARY KEY (id, created_at);


--
-- Name: job_history job_history_pkey; Type: CONSTRAINT; Schema: audit; Owner: -
--

ALTER TABLE ONLY audit.job_history
    ADD CONSTRAINT job_history_pkey PRIMARY KEY (id);


--
-- Name: system_events system_events_pkey; Type: CONSTRAINT; Schema: audit; Owner: -
--

ALTER TABLE ONLY audit.system_events
    ADD CONSTRAINT system_events_pkey PRIMARY KEY (id);


--
-- Name: birthday_delivery_history birthday_delivery_history_pkey; Type: CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.birthday_delivery_history
    ADD CONSTRAINT birthday_delivery_history_pkey PRIMARY KEY (id);


--
-- Name: birthday_templates birthday_templates_pkey; Type: CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.birthday_templates
    ADD CONSTRAINT birthday_templates_pkey PRIMARY KEY (id);


--
-- Name: notification_deliveries notification_deliveries_pkey; Type: CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.notification_deliveries
    ADD CONSTRAINT notification_deliveries_pkey PRIMARY KEY (id);


--
-- Name: notification_read_receipts notification_read_receipts_pkey; Type: CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.notification_read_receipts
    ADD CONSTRAINT notification_read_receipts_pkey PRIMARY KEY (notification_id, user_id);


--
-- Name: notification_targets notification_targets_pkey; Type: CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.notification_targets
    ADD CONSTRAINT notification_targets_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: birthday_delivery_history uq_employee_birthday_year_channel; Type: CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.birthday_delivery_history
    ADD CONSTRAINT uq_employee_birthday_year_channel UNIQUE (employee_id, celebration_year, channel);


--
-- Name: whatsapp_history whatsapp_history_pkey; Type: CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.whatsapp_history
    ADD CONSTRAINT whatsapp_history_pkey PRIMARY KEY (id);


--
-- Name: whatsapp_queue whatsapp_queue_pkey; Type: CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.whatsapp_queue
    ADD CONSTRAINT whatsapp_queue_pkey PRIMARY KEY (id);


--
-- Name: whatsapp_templates whatsapp_templates_name_key; Type: CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.whatsapp_templates
    ADD CONSTRAINT whatsapp_templates_name_key UNIQUE (name);


--
-- Name: whatsapp_templates whatsapp_templates_pkey; Type: CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.whatsapp_templates
    ADD CONSTRAINT whatsapp_templates_pkey PRIMARY KEY (id);


--
-- Name: alerts alerts_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.alerts
    ADD CONSTRAINT alerts_pkey PRIMARY KEY (id);


--
-- Name: announcements announcements_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.announcements
    ADD CONSTRAINT announcements_pkey PRIMARY KEY (id);


--
-- Name: automation_rules automation_rules_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.automation_rules
    ADD CONSTRAINT automation_rules_pkey PRIMARY KEY (id);


--
-- Name: business_rules business_rules_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.business_rules
    ADD CONSTRAINT business_rules_pkey PRIMARY KEY (id);


--
-- Name: chat_messages chat_messages_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.chat_messages
    ADD CONSTRAINT chat_messages_pkey PRIMARY KEY (id);


--
-- Name: chat_presence chat_presence_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.chat_presence
    ADD CONSTRAINT chat_presence_pkey PRIMARY KEY (user_id);


--
-- Name: conversation_members conversation_members_conversation_id_user_id_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.conversation_members
    ADD CONSTRAINT conversation_members_conversation_id_user_id_key UNIQUE (conversation_id, user_id);


--
-- Name: conversation_members conversation_members_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.conversation_members
    ADD CONSTRAINT conversation_members_pkey PRIMARY KEY (id);


--
-- Name: conversation_user_states conversation_user_states_conversation_id_user_id_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.conversation_user_states
    ADD CONSTRAINT conversation_user_states_conversation_id_user_id_key UNIQUE (conversation_id, user_id);


--
-- Name: conversation_user_states conversation_user_states_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.conversation_user_states
    ADD CONSTRAINT conversation_user_states_pkey PRIMARY KEY (id);


--
-- Name: conversations conversations_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.conversations
    ADD CONSTRAINT conversations_pkey PRIMARY KEY (id);


--
-- Name: message_attachments message_attachments_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.message_attachments
    ADD CONSTRAINT message_attachments_pkey PRIMARY KEY (id);


--
-- Name: message_reads message_reads_message_id_user_id_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.message_reads
    ADD CONSTRAINT message_reads_message_id_user_id_key UNIQUE (message_id, user_id);


--
-- Name: message_reads message_reads_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.message_reads
    ADD CONSTRAINT message_reads_pkey PRIMARY KEY (id);


--
-- Name: messages messages_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);


--
-- Name: notification_templates notification_templates_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.notification_templates
    ADD CONSTRAINT notification_templates_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: organization_settings organization_settings_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_settings
    ADD CONSTRAINT organization_settings_pkey PRIMARY KEY (org_unit_id, key);


--
-- Name: organization_unit_closure organization_unit_closure_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_unit_closure
    ADD CONSTRAINT organization_unit_closure_pkey PRIMARY KEY (ancestor_id, descendant_id);


--
-- Name: organization_unit_commanders organization_unit_commanders_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_unit_commanders
    ADD CONSTRAINT organization_unit_commanders_pkey PRIMARY KEY (id);


--
-- Name: organization_unit_types organization_unit_types_name_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_unit_types
    ADD CONSTRAINT organization_unit_types_name_key UNIQUE (name);


--
-- Name: organization_unit_types organization_unit_types_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_unit_types
    ADD CONSTRAINT organization_unit_types_pkey PRIMARY KEY (id);


--
-- Name: organization_unit_types organization_unit_types_rank_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_unit_types
    ADD CONSTRAINT organization_unit_types_rank_key UNIQUE (rank);


--
-- Name: organization_units organization_units_code_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_units
    ADD CONSTRAINT organization_units_code_key UNIQUE (code);


--
-- Name: organization_units organization_units_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_units
    ADD CONSTRAINT organization_units_pkey PRIMARY KEY (id);


--
-- Name: push_subscriptions push_subscriptions_endpoint_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.push_subscriptions
    ADD CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint);


--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: system_settings system_settings_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.system_settings
    ADD CONSTRAINT system_settings_pkey PRIMARY KEY (key);


--
-- Name: tenants tenants_code_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.tenants
    ADD CONSTRAINT tenants_code_key UNIQUE (code);


--
-- Name: tenants tenants_name_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.tenants
    ADD CONSTRAINT tenants_name_key UNIQUE (name);


--
-- Name: tenants tenants_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);


--
-- Name: organization_unit_commanders uq_org_unit_active_commander; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_unit_commanders
    ADD CONSTRAINT uq_org_unit_active_commander UNIQUE (org_unit_id, is_active);


--
-- Name: notification_templates uq_template_type_channel; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.notification_templates
    ADD CONSTRAINT uq_template_type_channel UNIQUE (tenant_id, notification_type, channel);


--
-- Name: permission_groups permission_groups_name_key; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.permission_groups
    ADD CONSTRAINT permission_groups_name_key UNIQUE (name);


--
-- Name: permission_groups permission_groups_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.permission_groups
    ADD CONSTRAINT permission_groups_pkey PRIMARY KEY (id);


--
-- Name: permissions permissions_code_key; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.permissions
    ADD CONSTRAINT permissions_code_key UNIQUE (code);


--
-- Name: permissions permissions_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.permissions
    ADD CONSTRAINT permissions_pkey PRIMARY KEY (id);


--
-- Name: role_permissions role_permissions_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.role_permissions
    ADD CONSTRAINT role_permissions_pkey PRIMARY KEY (role_id, permission_id);


--
-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);


--
-- Name: service_accounts service_accounts_api_key_hash_key; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.service_accounts
    ADD CONSTRAINT service_accounts_api_key_hash_key UNIQUE (api_key_hash);


--
-- Name: service_accounts service_accounts_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.service_accounts
    ADD CONSTRAINT service_accounts_pkey PRIMARY KEY (id);


--
-- Name: roles uq_role_tenant_name; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.roles
    ADD CONSTRAINT uq_role_tenant_name UNIQUE (tenant_id, name);


--
-- Name: user_login_history user_login_history_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_login_history
    ADD CONSTRAINT user_login_history_pkey PRIMARY KEY (id);


--
-- Name: user_organization_access user_organization_access_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_organization_access
    ADD CONSTRAINT user_organization_access_pkey PRIMARY KEY (id);


--
-- Name: user_preferences user_preferences_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_preferences
    ADD CONSTRAINT user_preferences_pkey PRIMARY KEY (user_id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (user_id, role_id);


--
-- Name: user_security_credentials user_security_credentials_credential_id_key; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_security_credentials
    ADD CONSTRAINT user_security_credentials_credential_id_key UNIQUE (credential_id);


--
-- Name: user_security_credentials user_security_credentials_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_security_credentials
    ADD CONSTRAINT user_security_credentials_pkey PRIMARY KEY (id);


--
-- Name: user_sessions user_sessions_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_sessions
    ADD CONSTRAINT user_sessions_pkey PRIMARY KEY (id);


--
-- Name: user_sessions user_sessions_refresh_token_hash_key; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_sessions
    ADD CONSTRAINT user_sessions_refresh_token_hash_key UNIQUE (refresh_token_hash);


--
-- Name: user_settings user_settings_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_settings
    ADD CONSTRAINT user_settings_pkey PRIMARY KEY (user_id, key);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: users users_username_key; Type: CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.users
    ADD CONSTRAINT users_username_key UNIQUE (username);


--
-- Name: employee_shift_attendance employee_shift_attendance_pkey; Type: CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.employee_shift_attendance
    ADD CONSTRAINT employee_shift_attendance_pkey PRIMARY KEY (id);


--
-- Name: shift_assignments shift_assignments_pkey; Type: CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_assignments
    ADD CONSTRAINT shift_assignments_pkey PRIMARY KEY (id);


--
-- Name: shift_assignments shift_assignments_shift_schedule_id_employee_id_key; Type: CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_assignments
    ADD CONSTRAINT shift_assignments_shift_schedule_id_employee_id_key UNIQUE (shift_schedule_id, employee_id);


--
-- Name: shift_recurrence_rules shift_recurrence_rules_pkey; Type: CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_recurrence_rules
    ADD CONSTRAINT shift_recurrence_rules_pkey PRIMARY KEY (id);


--
-- Name: shift_schedules shift_schedules_pkey; Type: CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_schedules
    ADD CONSTRAINT shift_schedules_pkey PRIMARY KEY (id);


--
-- Name: shift_schedules shift_schedules_shift_template_id_schedule_date_key; Type: CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_schedules
    ADD CONSTRAINT shift_schedules_shift_template_id_schedule_date_key UNIQUE (shift_template_id, schedule_date);


--
-- Name: shift_swaps shift_swaps_pkey; Type: CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_swaps
    ADD CONSTRAINT shift_swaps_pkey PRIMARY KEY (id);


--
-- Name: shift_templates shift_templates_pkey; Type: CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_templates
    ADD CONSTRAINT shift_templates_pkey PRIMARY KEY (id);


--
-- Name: alert_reads alert_reads_pkey; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.alert_reads
    ADD CONSTRAINT alert_reads_pkey PRIMARY KEY (user_id, alert_id);


--
-- Name: archive_access_grants archive_access_grants_pkey; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.archive_access_grants
    ADD CONSTRAINT archive_access_grants_pkey PRIMARY KEY (id);


--
-- Name: attachments attachments_pkey; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.attachments
    ADD CONSTRAINT attachments_pkey PRIMARY KEY (id);


--
-- Name: employee_deletion_requests employee_deletion_requests_pkey; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.employee_deletion_requests
    ADD CONSTRAINT employee_deletion_requests_pkey PRIMARY KEY (id);


--
-- Name: feedback_reports feedback_reports_pkey; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.feedback_reports
    ADD CONSTRAINT feedback_reports_pkey PRIMARY KEY (id);


--
-- Name: incidents incidents_pkey; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.incidents
    ADD CONSTRAINT incidents_pkey PRIMARY KEY (id);


--
-- Name: alert_rules alert_rules_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.alert_rules
    ADD CONSTRAINT alert_rules_pkey PRIMARY KEY (id);


--
-- Name: dashboard_snapshots dashboard_snapshots_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.dashboard_snapshots
    ADD CONSTRAINT dashboard_snapshots_pkey PRIMARY KEY (id);


--
-- Name: employee_assignments employee_assignments_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_assignments
    ADD CONSTRAINT employee_assignments_pkey PRIMARY KEY (id);


--
-- Name: employee_command_history employee_command_history_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_command_history
    ADD CONSTRAINT employee_command_history_pkey PRIMARY KEY (id);


--
-- Name: employee_daily_schedule employee_daily_schedule_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_daily_schedule
    ADD CONSTRAINT employee_daily_schedule_pkey PRIMARY KEY (id);


--
-- Name: employee_history employee_history_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_history
    ADD CONSTRAINT employee_history_pkey PRIMARY KEY (id);


--
-- Name: employee_transfers employee_transfers_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_transfers
    ADD CONSTRAINT employee_transfers_pkey PRIMARY KEY (id);


--
-- Name: employees employees_employee_number_key; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employees
    ADD CONSTRAINT employees_employee_number_key UNIQUE (employee_number);


--
-- Name: employees employees_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employees
    ADD CONSTRAINT employees_pkey PRIMARY KEY (id);


--
-- Name: employees employees_user_id_key; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employees
    ADD CONSTRAINT employees_user_id_key UNIQUE (user_id);


--
-- Name: generated_reports generated_reports_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.generated_reports
    ADD CONSTRAINT generated_reports_pkey PRIMARY KEY (id);


--
-- Name: main_statuses main_statuses_name_key; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.main_statuses
    ADD CONSTRAINT main_statuses_name_key UNIQUE (name);


--
-- Name: main_statuses main_statuses_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.main_statuses
    ADD CONSTRAINT main_statuses_pkey PRIMARY KEY (id);


--
-- Name: office_sub_statuses office_sub_statuses_id_main_status_id_key; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.office_sub_statuses
    ADD CONSTRAINT office_sub_statuses_id_main_status_id_key UNIQUE (id, main_status_id);


--
-- Name: office_sub_statuses office_sub_statuses_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.office_sub_statuses
    ADD CONSTRAINT office_sub_statuses_pkey PRIMARY KEY (id);


--
-- Name: report_templates report_templates_code_key; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.report_templates
    ADD CONSTRAINT report_templates_code_key UNIQUE (code);


--
-- Name: report_templates report_templates_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.report_templates
    ADD CONSTRAINT report_templates_pkey PRIMARY KEY (id);


--
-- Name: schedule_settings schedule_settings_organization_unit_id_key; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.schedule_settings
    ADD CONSTRAINT schedule_settings_organization_unit_id_key UNIQUE (organization_unit_id);


--
-- Name: schedule_settings schedule_settings_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.schedule_settings
    ADD CONSTRAINT schedule_settings_pkey PRIMARY KEY (id);


--
-- Name: schedule_statuses schedule_statuses_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.schedule_statuses
    ADD CONSTRAINT schedule_statuses_pkey PRIMARY KEY (id);


--
-- Name: shift_types shift_types_pkey; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.shift_types
    ADD CONSTRAINT shift_types_pkey PRIMARY KEY (id);


--
-- Name: employee_daily_schedule uq_employee_schedule_date; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_daily_schedule
    ADD CONSTRAINT uq_employee_schedule_date UNIQUE (employee_id, schedule_date);


--
-- Name: schedule_statuses uq_tenant_status_code; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.schedule_statuses
    ADD CONSTRAINT uq_tenant_status_code UNIQUE (tenant_id, code);


--
-- Name: dashboard_snapshots uq_workforce_snapshot_unit_date_hour; Type: CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.dashboard_snapshots
    ADD CONSTRAINT uq_workforce_snapshot_unit_date_hour UNIQUE (tenant_id, org_unit_id, snapshot_date, snapshot_hour);


--
-- Name: idx_audit_logs_request; Type: INDEX; Schema: audit; Owner: -
--

CREATE INDEX idx_audit_logs_request ON ONLY audit.audit_logs USING btree (request_id);


--
-- Name: audit_logs_default_request_id_idx; Type: INDEX; Schema: audit; Owner: -
--

CREATE INDEX audit_logs_default_request_id_idx ON audit.audit_logs_default USING btree (request_id);


--
-- Name: idx_audit_logs_lookup; Type: INDEX; Schema: audit; Owner: -
--

CREATE INDEX idx_audit_logs_lookup ON ONLY audit.audit_logs USING btree (table_name, record_id);


--
-- Name: audit_logs_default_table_name_record_id_idx; Type: INDEX; Schema: audit; Owner: -
--

CREATE INDEX audit_logs_default_table_name_record_id_idx ON audit.audit_logs_default USING btree (table_name, record_id);


--
-- Name: idx_audit_logs_tenant_timestamp; Type: INDEX; Schema: audit; Owner: -
--

CREATE INDEX idx_audit_logs_tenant_timestamp ON ONLY audit.audit_logs USING btree (tenant_id, created_at);


--
-- Name: audit_logs_default_tenant_id_created_at_idx; Type: INDEX; Schema: audit; Owner: -
--

CREATE INDEX audit_logs_default_tenant_id_created_at_idx ON audit.audit_logs_default USING btree (tenant_id, created_at);


--
-- Name: idx_notif_receipts_user; Type: INDEX; Schema: comms; Owner: -
--

CREATE INDEX idx_notif_receipts_user ON comms.notification_read_receipts USING btree (user_id);


--
-- Name: idx_notifications_recipient_unread; Type: INDEX; Schema: comms; Owner: -
--

CREATE INDEX idx_notifications_recipient_unread ON comms.notifications USING btree (created_by) WHERE (deleted_at IS NULL);


--
-- Name: idx_attachments_msg; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_attachments_msg ON core.message_attachments USING btree (message_id);


--
-- Name: idx_chat_messages_recipient; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_chat_messages_recipient ON core.chat_messages USING btree (lower(recipient_id), created_at DESC);


--
-- Name: idx_chat_messages_sender; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_chat_messages_sender ON core.chat_messages USING btree (lower(sender_id), created_at DESC);


--
-- Name: idx_chat_messages_unread; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_chat_messages_unread ON core.chat_messages USING btree (lower(recipient_id)) WHERE (read_at IS NULL);


--
-- Name: idx_conv_members_conv; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_conv_members_conv ON core.conversation_members USING btree (conversation_id);


--
-- Name: idx_conv_members_user; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_conv_members_user ON core.conversation_members USING btree (user_id);


--
-- Name: idx_conv_user_states; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_conv_user_states ON core.conversation_user_states USING btree (user_id, conversation_id);


--
-- Name: idx_message_reads_msg; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_message_reads_msg ON core.message_reads USING btree (message_id);


--
-- Name: idx_message_reads_user; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_message_reads_user ON core.message_reads USING btree (user_id);


--
-- Name: idx_messages_conv_created; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_messages_conv_created ON core.messages USING btree (conversation_id, created_at DESC);


--
-- Name: idx_notifications_status; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_notifications_status ON core.notifications USING btree (status);


--
-- Name: idx_notifications_tenant; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_notifications_tenant ON core.notifications USING btree (tenant_id);


--
-- Name: idx_notifications_unit; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_notifications_unit ON core.notifications USING btree (organization_unit_id);


--
-- Name: idx_notifications_user; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_notifications_user ON core.notifications USING btree (user_id);


--
-- Name: idx_org_unit_closure_search; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_org_unit_closure_search ON core.organization_unit_closure USING btree (ancestor_id, descendant_id, depth);


--
-- Name: idx_org_units_tenant; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_org_units_tenant ON core.organization_units USING btree (tenant_id);


--
-- Name: idx_push_subscriptions_user_id; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_push_subscriptions_user_id ON core.push_subscriptions USING btree (lower(user_id));


--
-- Name: idx_roles_tenant; Type: INDEX; Schema: security; Owner: -
--

CREATE INDEX idx_roles_tenant ON security.roles USING btree (tenant_id);


--
-- Name: idx_service_accounts_tenant; Type: INDEX; Schema: security; Owner: -
--

CREATE INDEX idx_service_accounts_tenant ON security.service_accounts USING btree (tenant_id);


--
-- Name: idx_users_tenant; Type: INDEX; Schema: security; Owner: -
--

CREATE INDEX idx_users_tenant ON security.users USING btree (tenant_id);


--
-- Name: idx_shift_assignments_composite; Type: INDEX; Schema: shifts; Owner: -
--

CREATE INDEX idx_shift_assignments_composite ON shifts.shift_assignments USING btree (shift_schedule_id, employee_id);


--
-- Name: idx_shift_schedules_date; Type: INDEX; Schema: shifts; Owner: -
--

CREATE INDEX idx_shift_schedules_date ON shifts.shift_schedules USING btree (schedule_date);


--
-- Name: idx_archive_grants_user; Type: INDEX; Schema: support; Owner: -
--

CREATE INDEX idx_archive_grants_user ON support.archive_access_grants USING btree (user_id, expires_at);


--
-- Name: idx_employee_deletion_status; Type: INDEX; Schema: support; Owner: -
--

CREATE INDEX idx_employee_deletion_status ON support.employee_deletion_requests USING btree (status, created_at DESC);


--
-- Name: uq_employee_deletion_pending; Type: INDEX; Schema: support; Owner: -
--

CREATE UNIQUE INDEX uq_employee_deletion_pending ON support.employee_deletion_requests USING btree (employee_id) WHERE ((status)::text = 'PENDING'::text);


--
-- Name: idx_active_employee_assignment; Type: INDEX; Schema: workforce; Owner: -
--

CREATE UNIQUE INDEX idx_active_employee_assignment ON workforce.employee_assignments USING btree (employee_id) WHERE ((is_active = true) AND (deleted_at IS NULL));


--
-- Name: idx_daily_status_composite; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_daily_status_composite ON workforce.employee_daily_schedule USING btree (schedule_date, status_id);


--
-- Name: idx_employees_commander; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_employees_commander ON workforce.employees USING btree (commander_id);


--
-- Name: idx_employees_email_blind; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_employees_email_blind ON workforce.employees USING btree (email_blind_index) WHERE (email_blind_index IS NOT NULL);


--
-- Name: idx_employees_name_trgm; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_employees_name_trgm ON workforce.employees USING gin (((((first_name)::text || ' '::text) || (last_name)::text)) public.gin_trgm_ops);


--
-- Name: idx_employees_org; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_employees_org ON workforce.employees USING btree (org_unit_id);


--
-- Name: idx_employees_phone_blind; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_employees_phone_blind ON workforce.employees USING btree (phone_blind_index) WHERE (phone_blind_index IS NOT NULL);


--
-- Name: idx_employees_user; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_employees_user ON workforce.employees USING btree (user_id);


--
-- Name: idx_snapshots_composite; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_snapshots_composite ON workforce.dashboard_snapshots USING btree (tenant_id, org_unit_id, snapshot_date);


--
-- Name: idx_transfers_employee; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_transfers_employee ON workforce.employee_transfers USING btree (employee_id);


--
-- Name: idx_transfers_from_unit; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_transfers_from_unit ON workforce.employee_transfers USING btree (from_unit_id);


--
-- Name: idx_transfers_status; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_transfers_status ON workforce.employee_transfers USING btree (status);


--
-- Name: idx_transfers_tenant; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_transfers_tenant ON workforce.employee_transfers USING btree (tenant_id);


--
-- Name: idx_transfers_to_unit; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_transfers_to_unit ON workforce.employee_transfers USING btree (to_unit_id);


--
-- Name: idx_workforce_alert_rules_tenant_metric; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_workforce_alert_rules_tenant_metric ON workforce.alert_rules USING btree (tenant_id, metric_name, is_active);


--
-- Name: idx_workforce_generated_reports_tenant_user; Type: INDEX; Schema: workforce; Owner: -
--

CREATE INDEX idx_workforce_generated_reports_tenant_user ON workforce.generated_reports USING btree (tenant_id, generated_by, created_at DESC);


--
-- Name: audit_logs_default_pkey; Type: INDEX ATTACH; Schema: audit; Owner: -
--

ALTER INDEX audit.audit_logs_pkey ATTACH PARTITION audit.audit_logs_default_pkey;


--
-- Name: audit_logs_default_request_id_idx; Type: INDEX ATTACH; Schema: audit; Owner: -
--

ALTER INDEX audit.idx_audit_logs_request ATTACH PARTITION audit.audit_logs_default_request_id_idx;


--
-- Name: audit_logs_default_table_name_record_id_idx; Type: INDEX ATTACH; Schema: audit; Owner: -
--

ALTER INDEX audit.idx_audit_logs_lookup ATTACH PARTITION audit.audit_logs_default_table_name_record_id_idx;


--
-- Name: audit_logs_default_tenant_id_created_at_idx; Type: INDEX ATTACH; Schema: audit; Owner: -
--

ALTER INDEX audit.idx_audit_logs_tenant_timestamp ATTACH PARTITION audit.audit_logs_default_tenant_id_created_at_idx;


--
-- Name: automation_rules tr_automation_rules_timestamp; Type: TRIGGER; Schema: core; Owner: -
--

CREATE TRIGGER tr_automation_rules_timestamp BEFORE UPDATE ON core.automation_rules FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: business_rules tr_business_rules_timestamp; Type: TRIGGER; Schema: core; Owner: -
--

CREATE TRIGGER tr_business_rules_timestamp BEFORE UPDATE ON core.business_rules FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: notification_templates tr_notification_templates_timestamp; Type: TRIGGER; Schema: core; Owner: -
--

CREATE TRIGGER tr_notification_templates_timestamp BEFORE UPDATE ON core.notification_templates FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: organization_unit_types tr_org_unit_types_timestamp; Type: TRIGGER; Schema: core; Owner: -
--

CREATE TRIGGER tr_org_unit_types_timestamp BEFORE UPDATE ON core.organization_unit_types FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: organization_units tr_org_units_closure_maintain; Type: TRIGGER; Schema: core; Owner: -
--

CREATE TRIGGER tr_org_units_closure_maintain AFTER INSERT OR UPDATE ON core.organization_units FOR EACH ROW EXECUTE FUNCTION core.fn_maintain_hierarchy_closure();


--
-- Name: organization_units tr_org_units_cycle_check; Type: TRIGGER; Schema: core; Owner: -
--

CREATE TRIGGER tr_org_units_cycle_check BEFORE INSERT OR UPDATE ON core.organization_units FOR EACH ROW EXECUTE FUNCTION core.fn_check_circular_hierarchy();


--
-- Name: organization_units tr_org_units_timestamp; Type: TRIGGER; Schema: core; Owner: -
--

CREATE TRIGGER tr_org_units_timestamp BEFORE UPDATE ON core.organization_units FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: tenants tr_tenants_timestamp; Type: TRIGGER; Schema: core; Owner: -
--

CREATE TRIGGER tr_tenants_timestamp BEFORE UPDATE ON core.tenants FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: roles tr_roles_timestamp; Type: TRIGGER; Schema: security; Owner: -
--

CREATE TRIGGER tr_roles_timestamp BEFORE UPDATE ON security.roles FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: users tr_users_timestamp; Type: TRIGGER; Schema: security; Owner: -
--

CREATE TRIGGER tr_users_timestamp BEFORE UPDATE ON security.users FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: shift_schedules tr_shift_schedules_timestamp; Type: TRIGGER; Schema: shifts; Owner: -
--

CREATE TRIGGER tr_shift_schedules_timestamp BEFORE UPDATE ON shifts.shift_schedules FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: shift_templates tr_shift_templates_timestamp; Type: TRIGGER; Schema: shifts; Owner: -
--

CREATE TRIGGER tr_shift_templates_timestamp BEFORE UPDATE ON shifts.shift_templates FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: feedback_reports tr_feedback_reports_timestamp; Type: TRIGGER; Schema: support; Owner: -
--

CREATE TRIGGER tr_feedback_reports_timestamp BEFORE UPDATE ON support.feedback_reports FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: alert_rules tr_alert_rules_timestamp; Type: TRIGGER; Schema: workforce; Owner: -
--

CREATE TRIGGER tr_alert_rules_timestamp BEFORE UPDATE ON workforce.alert_rules FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: dashboard_snapshots tr_dashboard_snapshots_timestamp; Type: TRIGGER; Schema: workforce; Owner: -
--

CREATE TRIGGER tr_dashboard_snapshots_timestamp BEFORE UPDATE ON workforce.dashboard_snapshots FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: employee_daily_schedule tr_employee_daily_status_timestamp; Type: TRIGGER; Schema: workforce; Owner: -
--

CREATE TRIGGER tr_employee_daily_status_timestamp BEFORE UPDATE ON workforce.employee_daily_schedule FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: employees tr_employees_timestamp; Type: TRIGGER; Schema: workforce; Owner: -
--

CREATE TRIGGER tr_employees_timestamp BEFORE UPDATE ON workforce.employees FOR EACH ROW EXECUTE FUNCTION core.fn_update_timestamp();


--
-- Name: ai_knowledge_base ai_knowledge_base_tenant_id_fkey; Type: FK CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_knowledge_base
    ADD CONSTRAINT ai_knowledge_base_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: ai_knowledge_tag_mappings ai_knowledge_tag_mappings_article_id_fkey; Type: FK CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_knowledge_tag_mappings
    ADD CONSTRAINT ai_knowledge_tag_mappings_article_id_fkey FOREIGN KEY (article_id) REFERENCES ai.ai_knowledge_base(id) ON DELETE CASCADE;


--
-- Name: ai_knowledge_tag_mappings ai_knowledge_tag_mappings_tag_id_fkey; Type: FK CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_knowledge_tag_mappings
    ADD CONSTRAINT ai_knowledge_tag_mappings_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES ai.ai_knowledge_tags(id) ON DELETE CASCADE;


--
-- Name: ai_messages ai_messages_session_id_fkey; Type: FK CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_messages
    ADD CONSTRAINT ai_messages_session_id_fkey FOREIGN KEY (session_id) REFERENCES ai.ai_sessions(id) ON DELETE CASCADE;


--
-- Name: ai_prompts_history ai_prompts_history_tenant_id_fkey; Type: FK CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_prompts_history
    ADD CONSTRAINT ai_prompts_history_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: ai_prompts_history ai_prompts_history_user_id_fkey; Type: FK CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_prompts_history
    ADD CONSTRAINT ai_prompts_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: ai_sessions ai_sessions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_sessions
    ADD CONSTRAINT ai_sessions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: ai_sessions ai_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: ai; Owner: -
--

ALTER TABLE ONLY ai.ai_sessions
    ADD CONSTRAINT ai_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE CASCADE;


--
-- Name: attachment_access_logs attachment_access_logs_attachment_id_fkey; Type: FK CONSTRAINT; Schema: audit; Owner: -
--

ALTER TABLE ONLY audit.attachment_access_logs
    ADD CONSTRAINT attachment_access_logs_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES support.attachments(id) ON DELETE CASCADE;


--
-- Name: attachment_access_logs attachment_access_logs_user_id_fkey; Type: FK CONSTRAINT; Schema: audit; Owner: -
--

ALTER TABLE ONLY audit.attachment_access_logs
    ADD CONSTRAINT attachment_access_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: audit_logs audit_logs_tenant_id_fkey; Type: FK CONSTRAINT; Schema: audit; Owner: -
--

ALTER TABLE audit.audit_logs
    ADD CONSTRAINT audit_logs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: audit_logs audit_logs_user_id_fkey; Type: FK CONSTRAINT; Schema: audit; Owner: -
--

ALTER TABLE audit.audit_logs
    ADD CONSTRAINT audit_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: job_history job_history_tenant_id_fkey; Type: FK CONSTRAINT; Schema: audit; Owner: -
--

ALTER TABLE ONLY audit.job_history
    ADD CONSTRAINT job_history_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: system_events system_events_tenant_id_fkey; Type: FK CONSTRAINT; Schema: audit; Owner: -
--

ALTER TABLE ONLY audit.system_events
    ADD CONSTRAINT system_events_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: birthday_delivery_history birthday_delivery_history_employee_id_fkey; Type: FK CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.birthday_delivery_history
    ADD CONSTRAINT birthday_delivery_history_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES workforce.employees(id) ON DELETE CASCADE;


--
-- Name: birthday_delivery_history birthday_delivery_history_sent_by_fkey; Type: FK CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.birthday_delivery_history
    ADD CONSTRAINT birthday_delivery_history_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: notification_deliveries notification_deliveries_notification_id_fkey; Type: FK CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.notification_deliveries
    ADD CONSTRAINT notification_deliveries_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES comms.notifications(id) ON DELETE CASCADE;


--
-- Name: notification_read_receipts notification_read_receipts_notification_id_fkey; Type: FK CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.notification_read_receipts
    ADD CONSTRAINT notification_read_receipts_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES comms.notifications(id) ON DELETE CASCADE;


--
-- Name: notification_read_receipts notification_read_receipts_user_id_fkey; Type: FK CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.notification_read_receipts
    ADD CONSTRAINT notification_read_receipts_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE CASCADE;


--
-- Name: notification_targets notification_targets_notification_id_fkey; Type: FK CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.notification_targets
    ADD CONSTRAINT notification_targets_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES comms.notifications(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_created_by_fkey; Type: FK CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.notifications
    ADD CONSTRAINT notifications_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: notifications notifications_sender_id_fkey; Type: FK CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.notifications
    ADD CONSTRAINT notifications_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: notifications notifications_updated_by_fkey; Type: FK CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.notifications
    ADD CONSTRAINT notifications_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: whatsapp_queue whatsapp_queue_template_id_fkey; Type: FK CONSTRAINT; Schema: comms; Owner: -
--

ALTER TABLE ONLY comms.whatsapp_queue
    ADD CONSTRAINT whatsapp_queue_template_id_fkey FOREIGN KEY (template_id) REFERENCES comms.whatsapp_templates(id) ON DELETE SET NULL;


--
-- Name: alerts alerts_organization_unit_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.alerts
    ADD CONSTRAINT alerts_organization_unit_id_fkey FOREIGN KEY (organization_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: alerts alerts_tenant_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.alerts
    ADD CONSTRAINT alerts_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: automation_rules automation_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.automation_rules
    ADD CONSTRAINT automation_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: automation_rules automation_rules_tenant_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.automation_rules
    ADD CONSTRAINT automation_rules_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: automation_rules automation_rules_updated_by_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.automation_rules
    ADD CONSTRAINT automation_rules_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: business_rules business_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.business_rules
    ADD CONSTRAINT business_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: business_rules business_rules_organization_unit_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.business_rules
    ADD CONSTRAINT business_rules_organization_unit_id_fkey FOREIGN KEY (organization_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: business_rules business_rules_tenant_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.business_rules
    ADD CONSTRAINT business_rules_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: business_rules business_rules_updated_by_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.business_rules
    ADD CONSTRAINT business_rules_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: conversation_members conversation_members_conversation_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.conversation_members
    ADD CONSTRAINT conversation_members_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES core.conversations(id) ON DELETE CASCADE;


--
-- Name: conversation_user_states conversation_user_states_conversation_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.conversation_user_states
    ADD CONSTRAINT conversation_user_states_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES core.conversations(id) ON DELETE CASCADE;


--
-- Name: organization_units fk_org_units_created_by; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_units
    ADD CONSTRAINT fk_org_units_created_by FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: organization_units fk_org_units_updated_by; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_units
    ADD CONSTRAINT fk_org_units_updated_by FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: message_attachments message_attachments_message_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.message_attachments
    ADD CONSTRAINT message_attachments_message_id_fkey FOREIGN KEY (message_id) REFERENCES core.messages(id) ON DELETE CASCADE;


--
-- Name: message_reads message_reads_message_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.message_reads
    ADD CONSTRAINT message_reads_message_id_fkey FOREIGN KEY (message_id) REFERENCES core.messages(id) ON DELETE CASCADE;


--
-- Name: messages messages_conversation_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.messages
    ADD CONSTRAINT messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES core.conversations(id) ON DELETE CASCADE;


--
-- Name: messages messages_forwarded_from_message_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.messages
    ADD CONSTRAINT messages_forwarded_from_message_id_fkey FOREIGN KEY (forwarded_from_message_id) REFERENCES core.messages(id) ON DELETE SET NULL;


--
-- Name: messages messages_reply_to_message_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.messages
    ADD CONSTRAINT messages_reply_to_message_id_fkey FOREIGN KEY (reply_to_message_id) REFERENCES core.messages(id) ON DELETE SET NULL;


--
-- Name: notification_templates notification_templates_created_by_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.notification_templates
    ADD CONSTRAINT notification_templates_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: notification_templates notification_templates_tenant_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.notification_templates
    ADD CONSTRAINT notification_templates_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: notification_templates notification_templates_updated_by_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.notification_templates
    ADD CONSTRAINT notification_templates_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: notifications notifications_organization_unit_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.notifications
    ADD CONSTRAINT notifications_organization_unit_id_fkey FOREIGN KEY (organization_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_tenant_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.notifications
    ADD CONSTRAINT notifications_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE CASCADE;


--
-- Name: organization_settings organization_settings_org_unit_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_settings
    ADD CONSTRAINT organization_settings_org_unit_id_fkey FOREIGN KEY (org_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: organization_unit_closure organization_unit_closure_ancestor_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_unit_closure
    ADD CONSTRAINT organization_unit_closure_ancestor_id_fkey FOREIGN KEY (ancestor_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: organization_unit_closure organization_unit_closure_descendant_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_unit_closure
    ADD CONSTRAINT organization_unit_closure_descendant_id_fkey FOREIGN KEY (descendant_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: organization_unit_commanders organization_unit_commanders_commander_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_unit_commanders
    ADD CONSTRAINT organization_unit_commanders_commander_id_fkey FOREIGN KEY (commander_id) REFERENCES workforce.employees(id) ON DELETE CASCADE;


--
-- Name: organization_unit_commanders organization_unit_commanders_org_unit_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_unit_commanders
    ADD CONSTRAINT organization_unit_commanders_org_unit_id_fkey FOREIGN KEY (org_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: organization_units organization_units_parent_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_units
    ADD CONSTRAINT organization_units_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES core.organization_units(id) ON DELETE RESTRICT;


--
-- Name: organization_units organization_units_tenant_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_units
    ADD CONSTRAINT organization_units_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: organization_units organization_units_type_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.organization_units
    ADD CONSTRAINT organization_units_type_id_fkey FOREIGN KEY (type_id) REFERENCES core.organization_unit_types(id) ON DELETE RESTRICT;


--
-- Name: permissions permissions_group_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.permissions
    ADD CONSTRAINT permissions_group_id_fkey FOREIGN KEY (group_id) REFERENCES security.permission_groups(id) ON DELETE CASCADE;


--
-- Name: role_permissions role_permissions_permission_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.role_permissions
    ADD CONSTRAINT role_permissions_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES security.permissions(id) ON DELETE CASCADE;


--
-- Name: role_permissions role_permissions_role_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.role_permissions
    ADD CONSTRAINT role_permissions_role_id_fkey FOREIGN KEY (role_id) REFERENCES security.roles(id) ON DELETE CASCADE;


--
-- Name: roles roles_created_by_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.roles
    ADD CONSTRAINT roles_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: roles roles_tenant_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.roles
    ADD CONSTRAINT roles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: roles roles_updated_by_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.roles
    ADD CONSTRAINT roles_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: service_accounts service_accounts_tenant_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.service_accounts
    ADD CONSTRAINT service_accounts_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: user_login_history user_login_history_tenant_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_login_history
    ADD CONSTRAINT user_login_history_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: user_login_history user_login_history_user_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_login_history
    ADD CONSTRAINT user_login_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE CASCADE;


--
-- Name: user_organization_access user_organization_access_organization_unit_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_organization_access
    ADD CONSTRAINT user_organization_access_organization_unit_id_fkey FOREIGN KEY (organization_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: user_organization_access user_organization_access_user_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_organization_access
    ADD CONSTRAINT user_organization_access_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_role_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_roles
    ADD CONSTRAINT user_roles_role_id_fkey FOREIGN KEY (role_id) REFERENCES security.roles(id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_user_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_roles
    ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE CASCADE;


--
-- Name: user_security_credentials user_security_credentials_user_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_security_credentials
    ADD CONSTRAINT user_security_credentials_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE CASCADE;


--
-- Name: user_sessions user_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_sessions
    ADD CONSTRAINT user_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE CASCADE;


--
-- Name: user_settings user_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.user_settings
    ADD CONSTRAINT user_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE CASCADE;


--
-- Name: users users_created_by_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.users
    ADD CONSTRAINT users_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: users users_tenant_id_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.users
    ADD CONSTRAINT users_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: users users_updated_by_fkey; Type: FK CONSTRAINT; Schema: security; Owner: -
--

ALTER TABLE ONLY security.users
    ADD CONSTRAINT users_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: employee_shift_attendance employee_shift_attendance_employee_id_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.employee_shift_attendance
    ADD CONSTRAINT employee_shift_attendance_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES workforce.employees(id) ON DELETE CASCADE;


--
-- Name: employee_shift_attendance employee_shift_attendance_shift_assignment_id_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.employee_shift_attendance
    ADD CONSTRAINT employee_shift_attendance_shift_assignment_id_fkey FOREIGN KEY (shift_assignment_id) REFERENCES shifts.shift_assignments(id) ON DELETE SET NULL;


--
-- Name: shift_assignments shift_assignments_employee_id_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_assignments
    ADD CONSTRAINT shift_assignments_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES workforce.employees(id) ON DELETE CASCADE;


--
-- Name: shift_assignments shift_assignments_shift_schedule_id_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_assignments
    ADD CONSTRAINT shift_assignments_shift_schedule_id_fkey FOREIGN KEY (shift_schedule_id) REFERENCES shifts.shift_schedules(id) ON DELETE CASCADE;


--
-- Name: shift_recurrence_rules shift_recurrence_rules_shift_template_id_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_recurrence_rules
    ADD CONSTRAINT shift_recurrence_rules_shift_template_id_fkey FOREIGN KEY (shift_template_id) REFERENCES shifts.shift_templates(id) ON DELETE CASCADE;


--
-- Name: shift_schedules shift_schedules_created_by_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_schedules
    ADD CONSTRAINT shift_schedules_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: shift_schedules shift_schedules_shift_template_id_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_schedules
    ADD CONSTRAINT shift_schedules_shift_template_id_fkey FOREIGN KEY (shift_template_id) REFERENCES shifts.shift_templates(id) ON DELETE RESTRICT;


--
-- Name: shift_schedules shift_schedules_updated_by_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_schedules
    ADD CONSTRAINT shift_schedules_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: shift_swaps shift_swaps_requesting_employee_id_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_swaps
    ADD CONSTRAINT shift_swaps_requesting_employee_id_fkey FOREIGN KEY (requesting_employee_id) REFERENCES workforce.employees(id) ON DELETE CASCADE;


--
-- Name: shift_swaps shift_swaps_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_swaps
    ADD CONSTRAINT shift_swaps_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: shift_swaps shift_swaps_source_schedule_id_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_swaps
    ADD CONSTRAINT shift_swaps_source_schedule_id_fkey FOREIGN KEY (source_schedule_id) REFERENCES shifts.shift_schedules(id) ON DELETE CASCADE;


--
-- Name: shift_swaps shift_swaps_target_employee_id_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_swaps
    ADD CONSTRAINT shift_swaps_target_employee_id_fkey FOREIGN KEY (target_employee_id) REFERENCES workforce.employees(id) ON DELETE CASCADE;


--
-- Name: shift_swaps shift_swaps_target_schedule_id_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_swaps
    ADD CONSTRAINT shift_swaps_target_schedule_id_fkey FOREIGN KEY (target_schedule_id) REFERENCES shifts.shift_schedules(id) ON DELETE CASCADE;


--
-- Name: shift_templates shift_templates_created_by_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_templates
    ADD CONSTRAINT shift_templates_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: shift_templates shift_templates_org_unit_id_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_templates
    ADD CONSTRAINT shift_templates_org_unit_id_fkey FOREIGN KEY (org_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: shift_templates shift_templates_updated_by_fkey; Type: FK CONSTRAINT; Schema: shifts; Owner: -
--

ALTER TABLE ONLY shifts.shift_templates
    ADD CONSTRAINT shift_templates_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: attachments attachments_created_by_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.attachments
    ADD CONSTRAINT attachments_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: employee_deletion_requests employee_deletion_requests_employee_id_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.employee_deletion_requests
    ADD CONSTRAINT employee_deletion_requests_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES workforce.employees(id) ON DELETE CASCADE;


--
-- Name: feedback_reports feedback_reports_assigned_to_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.feedback_reports
    ADD CONSTRAINT feedback_reports_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: feedback_reports feedback_reports_created_by_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.feedback_reports
    ADD CONSTRAINT feedback_reports_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: feedback_reports feedback_reports_updated_by_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.feedback_reports
    ADD CONSTRAINT feedback_reports_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: feedback_reports feedback_reports_user_id_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.feedback_reports
    ADD CONSTRAINT feedback_reports_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE CASCADE;


--
-- Name: alert_rules alert_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.alert_rules
    ADD CONSTRAINT alert_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: alert_rules alert_rules_org_unit_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.alert_rules
    ADD CONSTRAINT alert_rules_org_unit_id_fkey FOREIGN KEY (org_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: alert_rules alert_rules_tenant_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.alert_rules
    ADD CONSTRAINT alert_rules_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: dashboard_snapshots dashboard_snapshots_org_unit_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.dashboard_snapshots
    ADD CONSTRAINT dashboard_snapshots_org_unit_id_fkey FOREIGN KEY (org_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: dashboard_snapshots dashboard_snapshots_tenant_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.dashboard_snapshots
    ADD CONSTRAINT dashboard_snapshots_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: employee_assignments employee_assignments_approved_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_assignments
    ADD CONSTRAINT employee_assignments_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES security.users(id) ON DELETE RESTRICT;


--
-- Name: employee_assignments employee_assignments_created_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_assignments
    ADD CONSTRAINT employee_assignments_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: employee_assignments employee_assignments_employee_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_assignments
    ADD CONSTRAINT employee_assignments_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES workforce.employees(id) ON DELETE CASCADE;


--
-- Name: employee_assignments employee_assignments_org_unit_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_assignments
    ADD CONSTRAINT employee_assignments_org_unit_id_fkey FOREIGN KEY (org_unit_id) REFERENCES core.organization_units(id) ON DELETE RESTRICT;


--
-- Name: employee_assignments employee_assignments_updated_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_assignments
    ADD CONSTRAINT employee_assignments_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: employee_command_history employee_command_history_commander_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_command_history
    ADD CONSTRAINT employee_command_history_commander_id_fkey FOREIGN KEY (commander_id) REFERENCES workforce.employees(id) ON DELETE SET NULL;


--
-- Name: employee_command_history employee_command_history_employee_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_command_history
    ADD CONSTRAINT employee_command_history_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES workforce.employees(id) ON DELETE CASCADE;


--
-- Name: employee_daily_schedule employee_daily_schedule_created_by_commander_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_daily_schedule
    ADD CONSTRAINT employee_daily_schedule_created_by_commander_id_fkey FOREIGN KEY (created_by_commander_id) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: employee_daily_schedule employee_daily_schedule_employee_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_daily_schedule
    ADD CONSTRAINT employee_daily_schedule_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES workforce.employees(id) ON DELETE CASCADE;


--
-- Name: employee_daily_schedule employee_daily_schedule_organization_unit_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_daily_schedule
    ADD CONSTRAINT employee_daily_schedule_organization_unit_id_fkey FOREIGN KEY (organization_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: employee_daily_schedule employee_daily_schedule_shift_type_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_daily_schedule
    ADD CONSTRAINT employee_daily_schedule_shift_type_id_fkey FOREIGN KEY (shift_type_id) REFERENCES workforce.shift_types(id) ON DELETE SET NULL;


--
-- Name: employee_daily_schedule employee_daily_schedule_status_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_daily_schedule
    ADD CONSTRAINT employee_daily_schedule_status_id_fkey FOREIGN KEY (status_id) REFERENCES workforce.schedule_statuses(id) ON DELETE RESTRICT;


--
-- Name: employee_daily_schedule employee_daily_schedule_tenant_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_daily_schedule
    ADD CONSTRAINT employee_daily_schedule_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: employee_daily_schedule employee_daily_schedule_updated_by_commander_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_daily_schedule
    ADD CONSTRAINT employee_daily_schedule_updated_by_commander_id_fkey FOREIGN KEY (updated_by_commander_id) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: employee_history employee_history_commander_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_history
    ADD CONSTRAINT employee_history_commander_id_fkey FOREIGN KEY (commander_id) REFERENCES workforce.employees(id) ON DELETE SET NULL;


--
-- Name: employee_history employee_history_employee_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_history
    ADD CONSTRAINT employee_history_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES workforce.employees(id) ON DELETE CASCADE;


--
-- Name: employee_history employee_history_org_unit_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_history
    ADD CONSTRAINT employee_history_org_unit_id_fkey FOREIGN KEY (org_unit_id) REFERENCES core.organization_units(id) ON DELETE SET NULL;


--
-- Name: employee_history employee_history_recorded_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_history
    ADD CONSTRAINT employee_history_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: employee_transfers employee_transfers_approved_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_transfers
    ADD CONSTRAINT employee_transfers_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: employee_transfers employee_transfers_employee_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_transfers
    ADD CONSTRAINT employee_transfers_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES workforce.employees(id) ON DELETE CASCADE;


--
-- Name: employee_transfers employee_transfers_from_unit_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_transfers
    ADD CONSTRAINT employee_transfers_from_unit_id_fkey FOREIGN KEY (from_unit_id) REFERENCES core.organization_units(id) ON DELETE RESTRICT;


--
-- Name: employee_transfers employee_transfers_requested_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_transfers
    ADD CONSTRAINT employee_transfers_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES security.users(id) ON DELETE RESTRICT;


--
-- Name: employee_transfers employee_transfers_tenant_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_transfers
    ADD CONSTRAINT employee_transfers_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: employee_transfers employee_transfers_to_unit_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employee_transfers
    ADD CONSTRAINT employee_transfers_to_unit_id_fkey FOREIGN KEY (to_unit_id) REFERENCES core.organization_units(id) ON DELETE RESTRICT;


--
-- Name: employees employees_commander_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employees
    ADD CONSTRAINT employees_commander_id_fkey FOREIGN KEY (commander_id) REFERENCES workforce.employees(id) ON DELETE SET NULL;


--
-- Name: employees employees_created_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employees
    ADD CONSTRAINT employees_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: employees employees_org_unit_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employees
    ADD CONSTRAINT employees_org_unit_id_fkey FOREIGN KEY (org_unit_id) REFERENCES core.organization_units(id) ON DELETE RESTRICT;


--
-- Name: employees employees_updated_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employees
    ADD CONSTRAINT employees_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: employees employees_user_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.employees
    ADD CONSTRAINT employees_user_id_fkey FOREIGN KEY (user_id) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: generated_reports generated_reports_generated_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.generated_reports
    ADD CONSTRAINT generated_reports_generated_by_fkey FOREIGN KEY (generated_by) REFERENCES security.users(id) ON DELETE CASCADE;


--
-- Name: generated_reports generated_reports_org_unit_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.generated_reports
    ADD CONSTRAINT generated_reports_org_unit_id_fkey FOREIGN KEY (org_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: generated_reports generated_reports_tenant_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.generated_reports
    ADD CONSTRAINT generated_reports_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: office_sub_statuses office_sub_statuses_main_status_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.office_sub_statuses
    ADD CONSTRAINT office_sub_statuses_main_status_id_fkey FOREIGN KEY (main_status_id) REFERENCES workforce.main_statuses(id) ON DELETE CASCADE;


--
-- Name: schedule_settings schedule_settings_created_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.schedule_settings
    ADD CONSTRAINT schedule_settings_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: schedule_settings schedule_settings_organization_unit_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.schedule_settings
    ADD CONSTRAINT schedule_settings_organization_unit_id_fkey FOREIGN KEY (organization_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: schedule_settings schedule_settings_tenant_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.schedule_settings
    ADD CONSTRAINT schedule_settings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: schedule_statuses schedule_statuses_created_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.schedule_statuses
    ADD CONSTRAINT schedule_statuses_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: schedule_statuses schedule_statuses_tenant_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.schedule_statuses
    ADD CONSTRAINT schedule_statuses_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: shift_types shift_types_created_by_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.shift_types
    ADD CONSTRAINT shift_types_created_by_fkey FOREIGN KEY (created_by) REFERENCES security.users(id) ON DELETE SET NULL;


--
-- Name: shift_types shift_types_organization_unit_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.shift_types
    ADD CONSTRAINT shift_types_organization_unit_id_fkey FOREIGN KEY (organization_unit_id) REFERENCES core.organization_units(id) ON DELETE CASCADE;


--
-- Name: shift_types shift_types_tenant_id_fkey; Type: FK CONSTRAINT; Schema: workforce; Owner: -
--

ALTER TABLE ONLY workforce.shift_types
    ADD CONSTRAINT shift_types_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;


--
-- Name: audit_logs; Type: ROW SECURITY; Schema: audit; Owner: -
--

ALTER TABLE audit.audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: job_history; Type: ROW SECURITY; Schema: audit; Owner: -
--

ALTER TABLE audit.job_history ENABLE ROW LEVEL SECURITY;

--
-- Name: job_history job_history_tenant_policy; Type: POLICY; Schema: audit; Owner: -
--

CREATE POLICY job_history_tenant_policy ON audit.job_history USING (((tenant_id IS NULL) OR (tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)));


--
-- Name: system_events; Type: ROW SECURITY; Schema: audit; Owner: -
--

ALTER TABLE audit.system_events ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_logs tenant_isolation_audit_logs; Type: POLICY; Schema: audit; Owner: -
--

CREATE POLICY tenant_isolation_audit_logs ON audit.audit_logs USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: system_events tenant_isolation_system_events; Type: POLICY; Schema: audit; Owner: -
--

CREATE POLICY tenant_isolation_system_events ON audit.system_events USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: alerts; Type: ROW SECURITY; Schema: core; Owner: -
--

ALTER TABLE core.alerts ENABLE ROW LEVEL SECURITY;

--
-- Name: alerts alerts_tenant_policy; Type: POLICY; Schema: core; Owner: -
--

CREATE POLICY alerts_tenant_policy ON core.alerts USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: automation_rules; Type: ROW SECURITY; Schema: core; Owner: -
--

ALTER TABLE core.automation_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: automation_rules automation_rules_tenant_policy; Type: POLICY; Schema: core; Owner: -
--

CREATE POLICY automation_rules_tenant_policy ON core.automation_rules USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: business_rules; Type: ROW SECURITY; Schema: core; Owner: -
--

ALTER TABLE core.business_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: business_rules business_rules_tenant_policy; Type: POLICY; Schema: core; Owner: -
--

CREATE POLICY business_rules_tenant_policy ON core.business_rules USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: notification_templates; Type: ROW SECURITY; Schema: core; Owner: -
--

ALTER TABLE core.notification_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_templates notification_templates_tenant_policy; Type: POLICY; Schema: core; Owner: -
--

CREATE POLICY notification_templates_tenant_policy ON core.notification_templates USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: notifications; Type: ROW SECURITY; Schema: core; Owner: -
--

ALTER TABLE core.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications notifications_tenant_policy; Type: POLICY; Schema: core; Owner: -
--

CREATE POLICY notifications_tenant_policy ON core.notifications USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: organization_unit_commanders; Type: ROW SECURITY; Schema: core; Owner: -
--

ALTER TABLE core.organization_unit_commanders ENABLE ROW LEVEL SECURITY;

--
-- Name: organization_units; Type: ROW SECURITY; Schema: core; Owner: -
--

ALTER TABLE core.organization_units ENABLE ROW LEVEL SECURITY;

--
-- Name: organization_units tenant_isolation_org_units; Type: POLICY; Schema: core; Owner: -
--

CREATE POLICY tenant_isolation_org_units ON core.organization_units USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: organization_unit_commanders unit_commanders_tenant_policy; Type: POLICY; Schema: core; Owner: -
--

CREATE POLICY unit_commanders_tenant_policy ON core.organization_unit_commanders USING ((EXISTS ( SELECT 1
   FROM core.organization_units ou
  WHERE ((ou.id = organization_unit_commanders.org_unit_id) AND (ou.tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)))));


--
-- Name: roles; Type: ROW SECURITY; Schema: security; Owner: -
--

ALTER TABLE security.roles ENABLE ROW LEVEL SECURITY;

--
-- Name: service_accounts; Type: ROW SECURITY; Schema: security; Owner: -
--

ALTER TABLE security.service_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: roles tenant_isolation_roles; Type: POLICY; Schema: security; Owner: -
--

CREATE POLICY tenant_isolation_roles ON security.roles USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: service_accounts tenant_isolation_service_accounts; Type: POLICY; Schema: security; Owner: -
--

CREATE POLICY tenant_isolation_service_accounts ON security.service_accounts USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: users tenant_isolation_users; Type: POLICY; Schema: security; Owner: -
--

CREATE POLICY tenant_isolation_users ON security.users USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: users; Type: ROW SECURITY; Schema: security; Owner: -
--

ALTER TABLE security.users ENABLE ROW LEVEL SECURITY;

--
-- Name: shift_schedules; Type: ROW SECURITY; Schema: shifts; Owner: -
--

ALTER TABLE shifts.shift_schedules ENABLE ROW LEVEL SECURITY;

--
-- Name: shift_schedules shift_schedules_tenant_policy; Type: POLICY; Schema: shifts; Owner: -
--

CREATE POLICY shift_schedules_tenant_policy ON shifts.shift_schedules USING ((EXISTS ( SELECT 1
   FROM (shifts.shift_templates st
     JOIN core.organization_units ou ON ((ou.id = st.org_unit_id)))
  WHERE ((st.id = shift_schedules.shift_template_id) AND (ou.tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)))));


--
-- Name: shift_templates; Type: ROW SECURITY; Schema: shifts; Owner: -
--

ALTER TABLE shifts.shift_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: shift_templates shift_templates_tenant_policy; Type: POLICY; Schema: shifts; Owner: -
--

CREATE POLICY shift_templates_tenant_policy ON shifts.shift_templates USING ((EXISTS ( SELECT 1
   FROM core.organization_units ou
  WHERE ((ou.id = shift_templates.org_unit_id) AND (ou.tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)))));


--
-- Name: alert_rules; Type: ROW SECURITY; Schema: workforce; Owner: -
--

ALTER TABLE workforce.alert_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: alert_rules alert_rules_tenant_policy; Type: POLICY; Schema: workforce; Owner: -
--

CREATE POLICY alert_rules_tenant_policy ON workforce.alert_rules USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: dashboard_snapshots; Type: ROW SECURITY; Schema: workforce; Owner: -
--

ALTER TABLE workforce.dashboard_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: employee_assignments; Type: ROW SECURITY; Schema: workforce; Owner: -
--

ALTER TABLE workforce.employee_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: employee_assignments employee_assignments_tenant_policy; Type: POLICY; Schema: workforce; Owner: -
--

CREATE POLICY employee_assignments_tenant_policy ON workforce.employee_assignments USING ((EXISTS ( SELECT 1
   FROM core.organization_units ou
  WHERE ((ou.id = employee_assignments.org_unit_id) AND (ou.tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)))));


--
-- Name: employee_daily_schedule; Type: ROW SECURITY; Schema: workforce; Owner: -
--

ALTER TABLE workforce.employee_daily_schedule ENABLE ROW LEVEL SECURITY;

--
-- Name: employees employee_tenant_policy; Type: POLICY; Schema: workforce; Owner: -
--

CREATE POLICY employee_tenant_policy ON workforce.employees USING ((EXISTS ( SELECT 1
   FROM core.organization_units ou
  WHERE ((ou.id = employees.org_unit_id) AND (ou.tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)))));


--
-- Name: employee_transfers; Type: ROW SECURITY; Schema: workforce; Owner: -
--

ALTER TABLE workforce.employee_transfers ENABLE ROW LEVEL SECURITY;

--
-- Name: employees; Type: ROW SECURITY; Schema: workforce; Owner: -
--

ALTER TABLE workforce.employees ENABLE ROW LEVEL SECURITY;

--
-- Name: generated_reports; Type: ROW SECURITY; Schema: workforce; Owner: -
--

ALTER TABLE workforce.generated_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: generated_reports generated_reports_tenant_policy; Type: POLICY; Schema: workforce; Owner: -
--

CREATE POLICY generated_reports_tenant_policy ON workforce.generated_reports USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: report_templates; Type: ROW SECURITY; Schema: workforce; Owner: -
--

ALTER TABLE workforce.report_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: schedule_settings; Type: ROW SECURITY; Schema: workforce; Owner: -
--

ALTER TABLE workforce.schedule_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: schedule_statuses; Type: ROW SECURITY; Schema: workforce; Owner: -
--

ALTER TABLE workforce.schedule_statuses ENABLE ROW LEVEL SECURITY;

--
-- Name: employee_daily_schedule schedule_tenant_policy; Type: POLICY; Schema: workforce; Owner: -
--

CREATE POLICY schedule_tenant_policy ON workforce.employee_daily_schedule USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: schedule_settings settings_tenant_policy; Type: POLICY; Schema: workforce; Owner: -
--

CREATE POLICY settings_tenant_policy ON workforce.schedule_settings USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: shift_types; Type: ROW SECURITY; Schema: workforce; Owner: -
--

ALTER TABLE workforce.shift_types ENABLE ROW LEVEL SECURITY;

--
-- Name: shift_types shift_types_tenant_policy; Type: POLICY; Schema: workforce; Owner: -
--

CREATE POLICY shift_types_tenant_policy ON workforce.shift_types USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: dashboard_snapshots snapshots_tenant_policy; Type: POLICY; Schema: workforce; Owner: -
--

CREATE POLICY snapshots_tenant_policy ON workforce.dashboard_snapshots USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: schedule_statuses statuses_tenant_policy; Type: POLICY; Schema: workforce; Owner: -
--

CREATE POLICY statuses_tenant_policy ON workforce.schedule_statuses USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- Name: report_templates templates_global_policy; Type: POLICY; Schema: workforce; Owner: -
--

CREATE POLICY templates_global_policy ON workforce.report_templates FOR SELECT USING (true);


--
-- Name: employee_transfers transfers_tenant_policy; Type: POLICY; Schema: workforce; Owner: -
--

CREATE POLICY transfers_tenant_policy ON workforce.employee_transfers USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));


--
-- PostgreSQL database dump complete
--


-- ============================================================================
-- Part 2: reference seed
-- ============================================================================
SELECT pg_catalog.set_config('search_path', 'public', true);

-- 8. DEFAULT SEED METADATA
-- ----------------------------------------------------------------------------

INSERT INTO core.organization_unit_types (name, rank) VALUES
    ('Branch', 1),
    ('Department', 2),
    ('Section', 3),
    ('Team', 4)
ON CONFLICT (name) DO NOTHING;

INSERT INTO workforce.main_statuses (name) VALUES
    ('Office'),
    ('Sick'),
    ('Reinforcement'),
    ('Course'),
    ('Vacation'),
    ('Vacation Abroad')
ON CONFLICT (name) DO NOTHING;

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


-- 9. Seed Default Tenant, Users, Roles and Organization Units Hierarchy
-- ============================================================================
DO $$
DECLARE
    tenant_uuid UUID := 'de305d54-75b4-431b-adb2-eb6b9e546013';
    user_uuid UUID := '00000000-0000-4000-8000-000000000001';
    role_uuid UUID := '00000000-0000-4000-8000-000000000002';
    dept_type_id UUID;
    sect_type_id UUID;
    team_type_id UUID;
BEGIN
    -- Resolve Type IDs
    SELECT id INTO dept_type_id FROM core.organization_unit_types WHERE name = 'Department';
    SELECT id INTO sect_type_id FROM core.organization_unit_types WHERE name = 'Section';
    SELECT id INTO team_type_id FROM core.organization_unit_types WHERE name = 'Team';

    -- Ensure Default Tenant exists
    INSERT INTO core.tenants (id, name, code, is_active)
    VALUES (tenant_uuid, 'מפקדת החבל', 'tenant_code_123', true)
    ON CONFLICT (code) DO NOTHING;

    -- Ensure Default Admin User exists
    INSERT INTO security.users (id, tenant_id, username, email, password_hash, is_active)
    VALUES (user_uuid, tenant_uuid, 'admin', 'admin@matzevet.com', NULL, true)  -- password comes from BOOTSTRAP_ADMIN_PASSWORD
    ON CONFLICT (username) DO NOTHING;

    -- Ensure Admin Role exists
    INSERT INTO security.roles (id, tenant_id, name, description)
    VALUES (role_uuid, tenant_uuid, 'admin', 'System Administrator')
    ON CONFLICT (tenant_id, name) DO NOTHING;

    -- Link User to Role
    INSERT INTO security.user_roles (user_id, role_id)
    VALUES (user_uuid, role_uuid)
    ON CONFLICT DO NOTHING;

    -- Assign all permissions to the admin role
    INSERT INTO security.role_permissions (role_id, permission_id, permission_scope_type)
    SELECT role_uuid, id, 'GLOBAL'
    FROM security.permissions
    ON CONFLICT DO NOTHING;

    -- --- SEED DEPARTMENTS (מחלקות) ---
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('d0000000-0000-0000-0000-000000000001', tenant_uuid, NULL, dept_type_id, 'מחלקת טכנולוגיות', 'TECH_DEPT', 'מחלקת טכנולוגיות'),
    ('d0000000-0000-0000-0000-000000000002', tenant_uuid, NULL, dept_type_id, 'מחלקת התעצמות', 'EMPOWERMENT_DEPT', 'מחלקת התעצמות'),
    ('d0000000-0000-0000-0000-000000000003', tenant_uuid, NULL, dept_type_id, 'מחלקת מענה מבצעי', 'OPERATIONAL_RESPONSE_DEPT', 'מחלקת מענה מבצעי')
    ON CONFLICT (code) DO NOTHING;

    -- --- SEED SECTIONS (מדורים) ---
    -- Under Tech Department
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('50000000-0000-0000-0000-000000000001', tenant_uuid, 'd0000000-0000-0000-0000-000000000001', sect_type_id, 'מדור הסייבר המבצעי', 'TECH_OPS_CYBER_SECT', 'מדור הסייבר המבצעי'),
    ('50000000-0000-0000-0000-000000000002', tenant_uuid, 'd0000000-0000-0000-0000-000000000001', sect_type_id, 'מדור מערכות הסייבר', 'TECH_CYBER_SYS_SECT', 'מדור מערכות הסייבר'),
    ('50000000-0000-0000-0000-000000000003', tenant_uuid, 'd0000000-0000-0000-0000-000000000001', sect_type_id, 'מדור סיגמ"ה', 'TECH_SIGMA_SECT', 'מדור סיגמ"ה')
    ON CONFLICT (code) DO NOTHING;

    -- Under Empowerment Department
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('50000000-0000-0000-0000-000000000005', tenant_uuid, 'd0000000-0000-0000-0000-000000000002', sect_type_id, 'מדור הכוונה מבצעית', 'EMP_OPS_DIR_SECT', 'מדור הכוונה מבצעית'),
    ('50000000-0000-0000-0000-000000000004', tenant_uuid, 'd0000000-0000-0000-0000-000000000002', sect_type_id, 'מדור תכנון ייעודי ואסטרטגיה', 'EMP_STRAT_PLAN_SECT', 'מדור תכנון ייעודי ואסטרטגיה')
    ON CONFLICT (code) DO NOTHING;

    -- Under Operational Response Department
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('50000000-0000-0000-0000-000000000006', tenant_uuid, 'd0000000-0000-0000-0000-000000000003', sect_type_id, 'מדור שטח', 'OPS_FIELD_SECT', 'מדור שטח'),
    ('50000000-0000-0000-0000-000000000007', tenant_uuid, 'd0000000-0000-0000-0000-000000000003', sect_type_id, 'מדור יחידות ארציות', 'OPS_NAT_UNITS_SECT', 'מדור יחידות ארציות'),
    ('50000000-0000-0000-0000-000000000008', tenant_uuid, 'd0000000-0000-0000-0000-000000000003', sect_type_id, 'מדור שליטה מבצעית', 'OPS_CONTROL_SECT', 'מדור שליטה מבצעית'),
    ('50000000-0000-0000-0000-000000000009', tenant_uuid, 'd0000000-0000-0000-0000-000000000003', sect_type_id, 'מדור סייבר ארצי', 'OPS_NAT_CYBER_SECT', 'מדור סייבר ארצי')
    ON CONFLICT (code) DO NOTHING;

    -- --- SEED TEAMS (חוליות) ---
    -- Under Section 1 (מדור הסייבר המבצעי)
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('70000000-0000-0000-0000-000000000001', tenant_uuid, '50000000-0000-0000-0000-000000000001', team_type_id, 'חוליית מו"פ', 'CYBER_RD_TEAM', 'חוליית מו"פ'),
    ('70000000-0000-0000-0000-000000000002', tenant_uuid, '50000000-0000-0000-0000-000000000001', team_type_id, 'חוליית סייבר מבצעי', 'CYBER_OPS_TEAM', 'חוליית סייבר מבצעי'),
    ('70000000-0000-0000-0000-000000000003', tenant_uuid, '50000000-0000-0000-0000-000000000001', team_type_id, 'חוליית נגישות בסייבר', 'CYBER_ACCESS_TEAM', 'חוליית נגישות בסייבר')
    ON CONFLICT (code) DO NOTHING;

    -- Under Section 2 (מדור מערכות הסייבר)
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('70000000-0000-0000-0000-000000000004', tenant_uuid, '50000000-0000-0000-0000-000000000002', team_type_id, 'חוליית חברות תקשורת', 'SYS_TELECOM_TEAM', 'חוליית חברות תקשורת'),
    ('70000000-0000-0000-0000-000000000005', tenant_uuid, '50000000-0000-0000-0000-000000000002', team_type_id, 'חולייה פרויקטים ואמצעים', 'SYS_PROJ_MEANS_TEAM', 'חולייה פרויקטים ואמצעים')
    ON CONFLICT (code) DO NOTHING;

    -- Under Section 3 (מדור סיגמ"ה)
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('70000000-0000-0000-0000-000000000006', tenant_uuid, '50000000-0000-0000-0000-000000000003', team_type_id, 'חוליית אמצעי קצה', 'SIGMA_ENDPOINTS_TEAM', 'חוליית אמצעי קצה'),
    ('70000000-0000-0000-0000-000000000007', tenant_uuid, '50000000-0000-0000-0000-000000000003', team_type_id, 'חוליית סיוע מבצעי', 'SIGMA_OPS_ASSIST_TEAM', 'חוליית סיוע מבצעי'),
    ('70000000-0000-0000-0000-000000000008', tenant_uuid, '50000000-0000-0000-0000-000000000003', team_type_id, 'חוליית מענים מהירים', 'SIGMA_FAST_RESP_TEAM', 'חוליית מענים מהירים')
    ON CONFLICT (code) DO NOTHING;

    -- Under Section 4 (מדור תכנון ייעודי ואסטרטגיה)
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('70000000-0000-0000-0000-000000000009', tenant_uuid, '50000000-0000-0000-0000-000000000004', team_type_id, 'חוליית תקציב', 'STRAT_BUDGET_TEAM', 'חוליית תקציב'),
    ('70000000-0000-0000-0000-000000000011', tenant_uuid, '50000000-0000-0000-0000-000000000004', team_type_id, 'חוליית מערכה (אורית)', 'STRAT_CAMP_ORIT_TEAM', 'חוליית מערכה (אורית)'),
    ('70000000-0000-0000-0000-000000000012', tenant_uuid, '50000000-0000-0000-0000-000000000004', team_type_id, 'חוליית מערכה (רפאל)', 'STRAT_CAMP_RAFAEL_TEAM', 'חוליית מערכה (רפאל)'),
    ('70000000-0000-0000-0000-000000000013', tenant_uuid, '50000000-0000-0000-0000-000000000004', team_type_id, 'חוליית נ"מ', 'STRAT_NM_TEAM', 'חוליית נ"מ'),
    ('70000000-0000-0000-0000-000000000414', tenant_uuid, '50000000-0000-0000-0000-000000000004', team_type_id, 'חוליית קש"ח ושותפויות', 'STRAT_COOP_TEAM', 'חוליית קש"ח ושותפויות')
    ON CONFLICT (code) DO NOTHING;

    -- Under Section 5 (מדור הכוונה מבצעית)
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('70000000-0000-0000-0000-000000000014', tenant_uuid, '50000000-0000-0000-0000-000000000005', team_type_id, 'חוליית הפקה ארצית', 'DIR_NAT_PROD_TEAM', 'חוליית הפקה ארצית'),
    ('70000000-0000-0000-0000-000000000015', tenant_uuid, '50000000-0000-0000-0000-000000000005', team_type_id, 'חוליית ב"ר', 'DIR_BR_TEAM', 'חוליית ב"ר'),
    ('70000000-0000-0000-0000-000000000016', tenant_uuid, '50000000-0000-0000-0000-000000000005', team_type_id, 'חוליית סייבר', 'DIR_CYBER_TEAM', 'חוליית סייבר'),
    ('70000000-0000-0000-0000-000000000017', tenant_uuid, '50000000-0000-0000-0000-000000000005', team_type_id, 'חוליית מחת"ק', 'DIR_MACHTAK_TEAM', 'חוליית מחת"ק'),
    ('70000000-0000-0000-0000-000000000018', tenant_uuid, '50000000-0000-0000-0000-000000000005', team_type_id, 'חוליית בקרות', 'DIR_CONTROLS_TEAM', 'חוליית בקרות')
    ON CONFLICT (code) DO NOTHING;

    -- Under Section 6 (מדור שטח)
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('70000000-0000-0000-0000-000000000019', tenant_uuid, '50000000-0000-0000-0000-000000000006', team_type_id, 'חוליית מ"מ', 'FIELD_MM_TEAM', 'חוליית מ"מ'),
    ('70000000-0000-0000-0000-000000000020', tenant_uuid, '50000000-0000-0000-0000-000000000006', team_type_id, 'חוליית ביטחון מידע וחסיונות', 'FIELD_INFO_SEC_TEAM', 'חוליית ביטחון מידע וחסיונות'),
    ('70000000-0000-0000-0000-000000000021', tenant_uuid, '50000000-0000-0000-0000-000000000006', team_type_id, 'חוליית חות"ם', 'FIELD_CHOTAM_TEAM', 'חוליית חות"ם'),
    ('70000000-0000-0000-0000-000000000022', tenant_uuid, '50000000-0000-0000-0000-000000000006', team_type_id, 'חוליית חוס"ם', 'FIELD_CHOSAM_TEAM', 'חוליית חוס"ם')
    ON CONFLICT (code) DO NOTHING;

    -- Under Section 7 (מדור יחידות ארציות)
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('70000000-0000-0000-0000-000000000023', tenant_uuid, '50000000-0000-0000-0000-000000000007', team_type_id, 'חוליית סלע', 'NAT_SELA_TEAM', 'חוליית סלע'),
    ('70000000-0000-0000-0000-000000000024', tenant_uuid, '50000000-0000-0000-0000-000000000007', team_type_id, 'חוליית שהם', 'NAT_SHOHAM_TEAM', 'חוליית שהם'),
    ('70000000-0000-0000-0000-000000000025', tenant_uuid, '50000000-0000-0000-0000-000000000007', team_type_id, 'חוליית רשויות', 'NAT_AUTH_TEAM', 'חוליית רשויות'),
    ('70000000-0000-0000-0000-000000000026', tenant_uuid, '50000000-0000-0000-0000-000000000007', team_type_id, 'חוליית קיסר', 'NAT_KEISAR_TEAM', 'חוליית קיסר')
    ON CONFLICT (code) DO NOTHING;

    -- Under Section 8 (מדור שליטה מבצעית)
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('70000000-0000-0000-0000-000000000027', tenant_uuid, '50000000-0000-0000-0000-000000000008', team_type_id, 'חוליית 7100', 'CTRL_TEAM_7100', 'חוליית 7100'),
    ('70000000-0000-0000-0000-000000000028', tenant_uuid, '50000000-0000-0000-0000-000000000008', team_type_id, 'חוליית 7103', 'CTRL_TEAM_7103', 'חוליית 7103'),
    ('70000000-0000-0000-0000-000000000029', tenant_uuid, '50000000-0000-0000-0000-000000000008', team_type_id, 'חוליית משל"ט טכנו סיגינטי', 'CTRL_SIGINT_TEAM', 'חוליית משל"ט טכנו סיגינטי')
    ON CONFLICT (code) DO NOTHING;

    -- Under Section 9 (מדור סייבר ארצי)
    INSERT INTO core.organization_units (id, tenant_id, parent_id, type_id, name, code, description) VALUES
    ('70000000-0000-0000-0000-000000000030', tenant_uuid, '50000000-0000-0000-0000-000000000009', team_type_id, 'חוליית מס"א', 'NAT_CYBER_MASA_TEAM', 'חוליית מס"א'),
    ('70000000-0000-0000-0000-000000000031', tenant_uuid, '50000000-0000-0000-0000-000000000009', team_type_id, 'חוליית קריפטו', 'NAT_CYBER_CRYPTO_TEAM', 'חוליית קריפטו')
    ON CONFLICT (code) DO NOTHING;

    -- Give user explicit organization access permission mappings (inheritable)
    IF NOT EXISTS (SELECT 1 FROM security.user_organization_access WHERE user_id = user_uuid AND organization_unit_id = 'd0000000-0000-0000-0000-000000000001') THEN
        INSERT INTO security.user_organization_access (user_id, organization_unit_id, access_type, is_inheritable) VALUES
        (user_uuid, 'd0000000-0000-0000-0000-000000000001', 'ADMIN', true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM security.user_organization_access WHERE user_id = user_uuid AND organization_unit_id = 'd0000000-0000-0000-0000-000000000002') THEN
        INSERT INTO security.user_organization_access (user_id, organization_unit_id, access_type, is_inheritable) VALUES
        (user_uuid, 'd0000000-0000-0000-0000-000000000002', 'ADMIN', true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM security.user_organization_access WHERE user_id = user_uuid AND organization_unit_id = 'd0000000-0000-0000-0000-000000000003') THEN
        INSERT INTO security.user_organization_access (user_id, organization_unit_id, access_type, is_inheritable) VALUES
        (user_uuid, 'd0000000-0000-0000-0000-000000000003', 'ADMIN', true);
    END IF;

    -- Ensure schedule settings exist for each seeded unit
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
    role_uuid UUID := '00000000-0000-4000-8000-000000000002';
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
    role_uuid UUID := '00000000-0000-4000-8000-000000000002';
    tenant_uuid UUID := 'de305d54-75b4-431b-adb2-eb6b9e546013';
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
    ('manpower_summary',       'Manpower Summary',       'Manpower availability and readiness dashboard report',       'PDF,EXCEL,CSV', true),
    ('alert_log',              'Alert Log',              'Active and resolved system alerts history log',              'PDF,EXCEL,CSV', true),
    ('schedule_details',       'Schedule Details',       'Detailed employee workforce shifts schedules roster',        'PDF,EXCEL,CSV', true),
    ('organization_summary',   'Organization Summary',   'Organization unit metadata and summary statistics',          'PDF,EXCEL,CSV', true),
    ('attendance_statistics',  'Attendance Statistics',  'Employee daily attendance and absence tracking report',      'PDF,EXCEL,CSV', true),
    ('personnel_distribution', 'Personnel Distribution', 'Workforce distribution across categories and roles',         'PDF,EXCEL,CSV', true)
    ON CONFLICT (code) DO NOTHING;

END $$;
