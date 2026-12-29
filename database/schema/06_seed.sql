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
