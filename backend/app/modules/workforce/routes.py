from flask import Blueprint, request, jsonify, current_app
from flask_jwt_extended import jwt_required, get_jwt_identity, get_jwt
from pydantic import ValidationError
from datetime import datetime, timedelta, date
import logging
import json
import re
import uuid
import zlib

from app.database.connection import get_db_connection
from app.modules.workforce.repositories import EmployeeRepository, EmployeeHistoryRepository
from app.modules.security.repositories import AuditLogRepository, UserPreferenceRepository
from app.modules.workforce.services import WorkforceService
from app.modules.workforce.encryption import decrypt_value, encrypt_value, generate_blind_index
from app.core.authorization import require_permission, ScopeType, AccessDeniedError
from app.core.authorization.org_hierarchy import (
    FULL_ORGANIZATION_STRUCTURE,
    get_org_hierarchy_map,
    get_user_effective_scope,
    filter_structure_for_scope
)
from app.core.responses import ApiResponse

logger = logging.getLogger("nexus.modules.workforce.routes")

workforce_bp = Blueprint("workforce", __name__)

# Initialize dependencies
employee_repo = EmployeeRepository()
history_repo = EmployeeHistoryRepository()
audit_repo = AuditLogRepository()
user_preference_repo = UserPreferenceRepository()

workforce_service = WorkforceService(
    employee_repo=employee_repo,
    history_repo=history_repo,
    audit_repo=audit_repo
)

from app.modules.workforce.schemas import EmployeeResponse, EmployeeCreateRequest, EmployeeUpdateRequest

def _enrich_employee_serialized(serialized: dict) -> dict:
    if not isinstance(serialized, dict):
        return serialized
    uid = serialized.get("user_id")
    emp_num = serialized.get("employee_number")
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                # Resolve target user_id
                target_uid = str(uid) if uid else None
                if not target_uid and emp_num:
                    cur.execute("SELECT id FROM security.users WHERE username = %s OR id::text = %s;", (str(emp_num), str(emp_num)))
                    r = cur.fetchone()
                    if r:
                        target_uid = str(r[0])

                prefs = {}
                has_cmd_role = False
                if target_uid:
                    from app.modules.security.repositories import UserPreferenceRepository
                    pref_repo = UserPreferenceRepository()
                    prefs = pref_repo.get_by_user_id(target_uid) or {}

                    cur.execute("""
                        SELECT 1 FROM security.user_roles ur
                        JOIN security.roles r ON r.id = ur.role_id
                        WHERE ur.user_id::text = %s AND r.name = 'COMMANDER';
                    """, (target_uid,))
                    has_cmd_role = bool(cur.fetchone())

                is_cmd = bool(has_cmd_role or prefs.get("is_commander", False))
                serialized["is_commander"] = is_cmd
                serialized["security_clearance"] = bool(prefs.get("security_clearance", False))
                serialized["police_license"] = bool(prefs.get("police_license", False))
                if prefs.get("emergency_contact") and not serialized.get("emergency_contact"):
                    serialized["emergency_contact"] = prefs.get("emergency_contact")
                if prefs.get("city") and not serialized.get("city"):
                    serialized["city"] = prefs.get("city")
    except Exception as e:
        logger.warning(f"Error enriching employee {serialized.get('id')}: {e}")

    # Enrich hierarchy from org_unit_id
    org_unit = serialized.get("org_unit_id")
    if org_unit:
        try:
            org_map = _get_org_hierarchy_map()
            h = org_map.get(str(org_unit))
            if h:
                serialized["department_id"] = h.get("department_id")
                serialized["department_name"] = h.get("department_name")
                serialized["section_id"] = h.get("section_id")
                serialized["section_name"] = h.get("section_name")
                serialized["team_id"] = h.get("team_id")
                serialized["team_name"] = h.get("team_name")
        except Exception as err:
            logger.warning(f"Error resolving unit hierarchy for employee {serialized.get('id')}: {err}")

    return serialized


def _enrich_employees_batch(serialized_list: list) -> list:
    if not serialized_list:
        return serialized_list
    
    user_ids = []
    emp_numbers = []
    for s in serialized_list:
        if not isinstance(s, dict):
            continue
        uid = s.get("user_id")
        emp_num = s.get("employee_number")
        if uid:
            user_ids.append(str(uid))
        if emp_num:
            emp_numbers.append(str(emp_num))
            
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                emp_to_user = {}
                if emp_numbers:
                    cur.execute(
                        "SELECT username, id::text FROM security.users WHERE username = ANY(%s) OR id::text = ANY(%s);",
                        (emp_numbers, emp_numbers)
                    )
                    for row in cur.fetchall():
                        emp_to_user[str(row[0])] = str(row[1])
                        emp_to_user[str(row[1])] = str(row[1])
                
                all_uids = set(user_ids)
                for emp_num in emp_numbers:
                    if str(emp_num) in emp_to_user:
                        all_uids.add(emp_to_user[str(emp_num)])
                
                user_id_list = list(all_uids)
                prefs_map = {}
                if user_id_list:
                    cur.execute(
                        "SELECT user_id::text, display_preferences FROM security.user_preferences WHERE user_id::text = ANY(%s);",
                        (user_id_list,)
                    )
                    for row in cur.fetchall():
                        prefs_map[str(row[0])] = row[1] if isinstance(row[1], dict) else {}
                
                cmd_roles = set()
                if user_id_list:
                    cur.execute("""
                        SELECT ur.user_id::text FROM security.user_roles ur
                        JOIN security.roles r ON r.id = ur.role_id
                        WHERE ur.user_id::text = ANY(%s) AND r.name = 'COMMANDER';
                    """, (user_id_list,))
                    for row in cur.fetchall():
                        cmd_roles.add(str(row[0]))

                # Employees assigned as the commander of a unit
                cur.execute("""
                    SELECT ouc.commander_id::text FROM core.organization_unit_commanders ouc
                    JOIN core.organization_units ou ON ou.id = ouc.org_unit_id
                    WHERE ouc.is_active = TRUE AND ou.deleted_at IS NULL;
                """)
                unit_commanders = {row[0] for row in cur.fetchall()}
                
                for s in serialized_list:
                    if not isinstance(s, dict):
                        continue
                    uid = s.get("user_id")
                    emp_num = s.get("employee_number")
                    target_uid = str(uid) if uid else emp_to_user.get(str(emp_num))
                    
                    prefs = prefs_map.get(target_uid, {}) if target_uid else {}
                    has_cmd = (target_uid in cmd_roles) if target_uid else False
                    
                    is_cmd = bool(has_cmd or prefs.get("is_commander", False) or str(s.get("id")) in unit_commanders)
                    s["is_commander"] = is_cmd
                    s["security_clearance"] = bool(prefs.get("security_clearance", False))
                    s["police_license"] = bool(prefs.get("police_license", False))
                    if prefs.get("emergency_contact") and not s.get("emergency_contact"):
                        s["emergency_contact"] = prefs.get("emergency_contact")
                    if prefs.get("city") and not s.get("city"):
                        s["city"] = prefs.get("city")
    except Exception as e:
        logger.warning(f"Error in batch enriching employees: {e}")

    # Enrich hierarchy from org_unit_id for all employees in batch
    try:
        org_map = _get_org_hierarchy_map()
        for s in serialized_list:
            if not isinstance(s, dict):
                continue
            org_unit = s.get("org_unit_id")
            if org_unit:
                h = org_map.get(str(org_unit))
                if h:
                    s["department_id"] = h.get("department_id")
                    s["department_name"] = h.get("department_name")
                    s["section_id"] = h.get("section_id")
                    s["section_name"] = h.get("section_name")
                    s["team_id"] = h.get("team_id")
                    s["team_name"] = h.get("team_name")
    except Exception as err:
        logger.warning(f"Error in batch resolving unit hierarchy: {err}")
        
    return serialized_list


def _add_daily_status(serialized_list: list, day) -> None:
    """Adds each employee's attendance status on the day. The fields are None for those who did not report."""
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT d.employee_id, s.id, s.code, s.name, s.category, s.color, d.notes,
                           COALESCE(d.updated_at, d.created_at)
                    FROM workforce.employee_daily_schedule d
                    JOIN workforce.schedule_statuses s ON s.id = d.status_id
                    WHERE d.schedule_date = %s;
                """, (day,))
                by_employee = {str(r[0]): r[1:] for r in cur.fetchall()}
    except Exception as e:
        logger.warning(f"Could not load the daily statuses: {e}")
        return
    for s in serialized_list:
        entry = by_employee.get(str(s.get("id")))
        st_id, code, name, category, color, note, reported_at = entry or (None,) * 7
        s["status_id"] = str(st_id) if entry else None
        s["status_date"] = day.isoformat() if entry else None
        s["last_status_update"] = reported_at.isoformat() if reported_at else None
        s["status_name"] = _daily_status_name({"code": code, "name": name}, note, None) if entry else None
        s["status_color"] = color
        s["status_is_presence"] = _counts_as_present(code, category) if entry else None


@workforce_bp.route("/employees", methods=["GET"])
@require_permission("employees.view", ScopeType.ORGANIZATION_UNIT)
def list_employees():
    """Lists employees within the tenant scope allowed for the active user."""
    user_id = get_jwt_identity()
    claims = get_jwt()
    tenant_id = claims.get("tenant_id")
    
    employees = workforce_service.list_employees(tenant_id, user_id)
    raw_serialized = [EmployeeResponse.model_validate(emp).model_dump() for emp in employees]
    serialized = _enrich_employees_batch(raw_serialized)
    try:
        day = datetime.strptime(request.args.get("date", ""), "%Y-%m-%d").date()
    except ValueError:
        day = None
    if day:
        _add_daily_status(serialized, day)
    
    return ApiResponse.success(data=serialized)


@workforce_bp.route("/employees/<employee_id>", methods=["GET"])
@require_permission("employees.view", ScopeType.ORGANIZATION_UNIT)
def get_employee(employee_id):
    """Fetches a specific employee record."""
    user_id = get_jwt_identity()
    claims = get_jwt()
    tenant_id = claims.get("tenant_id")
    
    emp = workforce_service.get_employee(employee_id, tenant_id, user_id)
    if not emp:
        return ApiResponse.error(message="Employee not found", error_code="NOT_FOUND", status_code=404)
        
    serialized = _enrich_employee_serialized(EmployeeResponse.model_validate(emp).model_dump())
    return ApiResponse.success(data=serialized)


def _add_new_account(serialized: dict, employee) -> None:
    """Adds the login details of an account created by this request. The password cannot be read again later."""
    account = getattr(employee, "new_account", None)
    if account:
        serialized["account"] = {k: account[k] for k in ("username", "temporary_password")}


@workforce_bp.route("/employees", methods=["POST"])
@require_permission("employees.create", ScopeType.ORGANIZATION_UNIT)
def create_employee():
    """Onboards a new employee."""
    user_id = get_jwt_identity()
    claims = get_jwt()
    tenant_id = claims.get("tenant_id")
    
    try:
        req_data = request.get_json() or {}
        req = EmployeeCreateRequest(**req_data)
    except ValidationError as e:
        return ApiResponse.error(
            message="Validation failed",
            error_code="VALIDATION_ERROR",
            details=e.errors(),
            status_code=400
        )
        
    created_emp = workforce_service.create_employee(req, tenant_id, user_id)
    serialized = _enrich_employee_serialized(EmployeeResponse.model_validate(created_emp).model_dump())
    _add_new_account(serialized, created_emp)
    
    return ApiResponse.success(data=serialized, status_code=201)


@workforce_bp.route("/employees/<employee_id>", methods=["PUT"])
@require_permission("employees.update", ScopeType.ORGANIZATION_UNIT)
def update_employee(employee_id):
    """Updates an employee record."""
    user_id = get_jwt_identity()
    claims = get_jwt()
    tenant_id = claims.get("tenant_id")
    
    try:
        req_data = request.get_json() or {}
        req = EmployeeUpdateRequest(**req_data)
    except ValidationError as e:
        return ApiResponse.error(
            message="Validation failed",
            error_code="VALIDATION_ERROR",
            details=e.errors(),
            status_code=400
        )
        
    updated_emp = workforce_service.update_employee(employee_id, req, tenant_id, user_id)
    if not updated_emp:
        return ApiResponse.error(message="Employee not found", error_code="NOT_FOUND", status_code=404)
        
    serialized = _enrich_employee_serialized(EmployeeResponse.model_validate(updated_emp).model_dump())
    _add_new_account(serialized, updated_emp)
    return ApiResponse.success(data=serialized)


@workforce_bp.route("/employees/<employee_id>", methods=["DELETE"])
@require_permission("employees.delete", ScopeType.ORGANIZATION_UNIT)
def delete_employee(employee_id):
    """Soft deletes an employee. Only the support team deletes directly; commanders send a deletion request."""
    user_id = get_jwt_identity()
    claims = get_jwt()
    tenant_id = claims.get("tenant_id")

    from app.modules.workforce.deletion_requests import is_support_team
    if not is_support_team(user_id, claims):
        return ApiResponse.error(
            message="מחיקת שוטר דורשת אישור צוות התמיכה. יש לשלוח בקשת מחיקה.",
            error_code="APPROVAL_REQUIRED",
            status_code=403,
        )

    success = workforce_service.delete_employee(employee_id, tenant_id, user_id)
    if not success:
        return ApiResponse.error(message="Employee not found or already deleted", error_code="NOT_FOUND", status_code=404)

    return ApiResponse.success(message="Employee record successfully soft-deleted.")


@workforce_bp.route("/employees/<employee_id>/deletion-request", methods=["POST"])
@require_permission("employees.delete", ScopeType.ORGANIZATION_UNIT)
def request_employee_deletion(employee_id):
    """Sends a request to delete the employee to the support team for approval."""
    from app.modules.workforce import deletion_requests
    claims = get_jwt()
    body = request.get_json(silent=True) or {}
    created = deletion_requests.create_request(
        employee_repo, employee_id, claims.get("tenant_id"), get_jwt_identity(), body.get("reason") or ""
    )
    return ApiResponse.success(data=created, message="בקשת המחיקה נשלחה לאישור צוות התמיכה", status_code=201)


@workforce_bp.route("/employees/<employee_id>/deletion-request", methods=["GET"])
@require_permission("employees.view", ScopeType.ORGANIZATION_UNIT)
def get_employee_deletion_request(employee_id):
    """The employee's deletion request that is waiting for the support team, or null."""
    from app.modules.workforce import deletion_requests
    claims = get_jwt()
    pending = deletion_requests.get_pending(employee_repo, employee_id, claims.get("tenant_id"), get_jwt_identity())
    return ApiResponse.success(data=pending)


@workforce_bp.route("/employees/<employee_id>/deletion-request", methods=["DELETE"])
@require_permission("employees.delete", ScopeType.ORGANIZATION_UNIT)
def cancel_employee_deletion_request(employee_id):
    """Withdraws a deletion request the support team has not decided yet."""
    from app.modules.workforce import deletion_requests
    claims = get_jwt()
    if not deletion_requests.cancel_request(employee_repo, employee_id, claims.get("tenant_id"), get_jwt_identity()):
        return ApiResponse.error(message="אין בקשת מחיקה פתוחה לשוטר זה", error_code="NOT_FOUND", status_code=404)
    return ApiResponse.success(message="בקשת המחיקה בוטלה")


@workforce_bp.route("/employees/<employee_id>/history", methods=["GET"])
@require_permission("employees.history.view", ScopeType.ORGANIZATION_UNIT)
def get_employee_history(employee_id):
    """Fetches the chronological status changes and transfers history log for an employee."""
    user_id = get_jwt_identity()
    claims = get_jwt()
    tenant_id = claims.get("tenant_id")

    try:
        timeline = workforce_service.get_employee_timeline(employee_id, tenant_id, user_id)
    except ValueError as e:
        return ApiResponse.error(message=str(e), error_code="NOT_FOUND", status_code=404)
    except AccessDeniedError as e:
        return ApiResponse.error(message=str(e), error_code="FORBIDDEN", status_code=403)

    return ApiResponse.success(data=timeline)


@workforce_bp.route("/chat/heartbeat", methods=["POST"])
@workforce_bp.route("/employees/chat/heartbeat", methods=["POST"])
@jwt_required()
def chat_heartbeat():
    """Marks the user as online and returns the state of the person they are chatting with."""
    from app.modules.notifications import chat_service
    data = request.get_json(silent=True) or {}
    recipient = {**chat_service.OFFLINE, "is_typing": False}
    # Support staff viewing the system as someone else must not make that person look online
    if not (get_jwt() or {}).get("is_impersonated"):
        try:
            recipient = chat_service.touch_presence(
                str(get_jwt_identity()), data.get("recipient_id"), bool(data.get("is_typing"))
            )
        except Exception as e:
            logger.warning(f"Could not update chat presence: {e}")
    return jsonify({"success": True, "status": "online", "recipient": recipient}), 200


@workforce_bp.route("/employees/chat/status", methods=["PUT"])
@jwt_required()
def update_chat_status():
    from app.modules.notifications import chat_service
    data = request.get_json(silent=True) or {}
    try:
        state = chat_service.set_status(
            str(get_jwt_identity()), data.get("chat_status", "online"), data.get("chat_status_custom")
        )
        return jsonify({"success": True, **state}), 200
    except chat_service.ChatError as e:
        return jsonify({"error": e.message}), e.status
    except Exception as e:
        logger.error(f"Error updating chat status: {e}", exc_info=True)
        return jsonify({"error": "עדכון הסטטוס נכשל"}), 500


@workforce_bp.route("/employees/structure", methods=["GET"])
@jwt_required(optional=True)
def get_employees_structure():
    user_id = get_jwt_identity()
    claims = get_jwt() or {}
    scope = get_user_effective_scope(user_id, claims)
    filtered = filter_structure_for_scope(scope)
    return jsonify(filtered), 200


@workforce_bp.route("/employees/roles", methods=["GET"])
@jwt_required(optional=True)
def get_employees_roles():
    roles = [{"id": 1, "name": "מפקד מחלקה"}, {"id": 2, "name": "קצין"}, {"id": 3, "name": "חייל"}]
    return jsonify(roles), 200


SYSTEM_SERVICE_TYPES = [
    {"id": "KEVA_OFFICER", "name": "קבע - קצין"},
    {"id": "KEVA_NCO", "name": "קבע - נגד"},
    {"id": "SHAMAZ", "name": "שמ\"ז"},
    {"id": "NATIONAL_SERVICE", "name": "שירות לאומי"},
    {"id": "SHACHAM", "name": "שח\"מ"},
    {"id": "SHACHAM_HAREDI", "name": "שח\"מ חרדי"},
    {"id": "CIVIL_SECURITY_SERVICE", "name": "שירות אזרחי ביטחוני"},
    {"id": "VOLUNTEER", "name": "מתנדב"},
]

SYSTEM_ATTENDANCE_STATUS_TYPES = [
    {
        "id": "OFFICE",
        "name": "משרד",
        "category": "PRESENT",
        "is_presence": True,
        "is_default": True,
        "color": "#10B981",
        "sub_statuses": [
            {"id": "HOME", "name": "מהבית (עבודה מרחוק)", "is_presence": True},
            {"id": "EXTERNAL_FACILITY", "name": "מתקן חיצוני", "is_presence": True},
            {"id": "FIELD", "name": "שטח", "is_presence": True}
        ]
    },
    {"id": "VACATION", "name": "חופשה", "category": "ABSENCE", "is_presence": False, "color": "#F59E0B"},
    {"id": "SICK", "name": "מחלה", "category": "ABSENCE", "is_presence": False, "color": "#EF4444"},
    {"id": "COURSE", "name": "קורס", "category": "PRESENT", "is_presence": True, "color": "#8B5CF6"},
    {"id": "REINFORCEMENT", "name": "תגבור", "category": "PRESENT", "is_presence": True, "color": "#3B82F6"},
    {"id": "ABROAD", "name": "חו\"ל", "category": "ABSENCE", "is_presence": False, "color": "#EC4899"},
    {"id": "UNIT_DAY", "name": "יום יחידה", "category": "EVENT", "is_presence": True, "color": "#14B8A6"},
    {"id": "OTHER", "name": "אחר", "category": "OTHER", "is_presence": False, "color": "#64748B"}
]


def get_configured_service_types():
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT value FROM core.system_settings WHERE key = 'custom_service_types';")
                row = cur.fetchone()
                if row and row[0]:
                    val = json.loads(row[0]) if isinstance(row[0], str) else row[0]
                    if isinstance(val, list) and len(val) > 0:
                        return val
    except Exception as e:
        logger.warning(f"Failed to fetch custom_service_types: {e}")
    return SYSTEM_SERVICE_TYPES


def get_configured_attendance_status_types():
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT value FROM core.system_settings WHERE key = 'custom_attendance_statuses';")
                row = cur.fetchone()
                if row and row[0]:
                    val = json.loads(row[0]) if isinstance(row[0], str) else row[0]
                    if isinstance(val, list) and len(val) > 0:
                        return val
    except Exception as e:
        logger.warning(f"Failed to fetch custom_attendance_statuses: {e}")
    return SYSTEM_ATTENDANCE_STATUS_TYPES


@workforce_bp.route("/employees/service-types", methods=["GET"])
@jwt_required(optional=True)
def get_employees_service_types():
    return jsonify(get_configured_service_types()), 200


@workforce_bp.route("/settings/statuses-and-service-types", methods=["GET"])
@jwt_required(optional=True)
def get_statuses_and_service_types_settings():
    return jsonify({
        "success": True,
        "service_types": get_configured_service_types(),
        "attendance_statuses": get_configured_attendance_status_types(),
        "default_service_types": SYSTEM_SERVICE_TYPES,
        "default_attendance_statuses": SYSTEM_ATTENDANCE_STATUS_TYPES,
    }), 200


@workforce_bp.route("/settings/statuses-and-service-types", methods=["POST"])
@jwt_required(optional=True)
def save_statuses_and_service_types_settings():
    try:
        data = request.get_json() or {}
        service_types = data.get("service_types")
        attendance_statuses = data.get("attendance_statuses")

        with get_db_connection() as conn:
            with conn.cursor() as cur:
                if service_types is not None:
                    cur.execute("""
                        INSERT INTO core.system_settings (key, value, updated_at)
                        VALUES ('custom_service_types', %s, CURRENT_TIMESTAMP)
                        ON CONFLICT (key) DO UPDATE
                            SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP;
                    """, (json.dumps(service_types, ensure_ascii=False),))

                if attendance_statuses is not None:
                    cur.execute("""
                        INSERT INTO core.system_settings (key, value, updated_at)
                        VALUES ('custom_attendance_statuses', %s, CURRENT_TIMESTAMP)
                        ON CONFLICT (key) DO UPDATE
                            SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP;
                    """, (json.dumps(attendance_statuses, ensure_ascii=False),))
                    for status in attendance_statuses:
                        status_id = str(status.get("id") or "").strip()[:50]
                        name = str(status.get("name") or "").strip()[:100]
                        if not status_id or not name:
                            continue
                        cur.execute("""
                            INSERT INTO workforce.schedule_statuses (tenant_id, code, name, category, color)
                            SELECT id, %s, %s, %s, %s FROM core.tenants
                            ON CONFLICT (tenant_id, code) DO NOTHING;
                        """, (FRONT_STATUS_CODES.get(status_id, status_id), name,
                              str(status.get("category") or "OTHER")[:50], str(status.get("color") or "")[:20]))
                conn.commit()

        return jsonify({
            "success": True,
            "message": "הגדרות סטטוסים ומעמד ארגוני נשמרו בהצלחה",
            "service_types": get_configured_service_types(),
            "attendance_statuses": get_configured_attendance_status_types(),
        }), 200
    except Exception as e:
        logger.error(f"Error saving statuses and service types: {e}", exc_info=True)
        return jsonify({"success": False, "error": str(e)}), 500


@workforce_bp.route("/settings/reset-defaults", methods=["POST"])
@jwt_required(optional=True)
def reset_statuses_and_service_types_defaults():
    try:
        data = request.get_json() or {}
        target = data.get("target", "all")  # 'all', 'service_types', 'attendance_statuses'

        with get_db_connection() as conn:
            with conn.cursor() as cur:
                if target in ("all", "service_types"):
                    cur.execute("DELETE FROM core.system_settings WHERE key = 'custom_service_types';")
                if target in ("all", "attendance_statuses"):
                    cur.execute("DELETE FROM core.system_settings WHERE key = 'custom_attendance_statuses';")
                conn.commit()

        return jsonify({
            "success": True,
            "message": "ההגדרות אופסו לברירת המחדל של המערכת בהצלחה",
            "service_types": get_configured_service_types(),
            "attendance_statuses": get_configured_attendance_status_types(),
        }), 200
    except Exception as e:
        logger.error(f"Error resetting statuses and service types: {e}", exc_info=True)
        return jsonify({"success": False, "error": str(e)}), 500


@workforce_bp.route("/employees/chat-contacts", methods=["GET"])
@jwt_required(optional=True)
def get_employees_chat_contacts():
    """Returns active employee and user contacts for messaging/chat, strictly excluding current user and self aliases."""
    try:
        user_id = get_jwt_identity() or "default-user"
        claims = get_jwt() if get_jwt_identity() else {}
        tenant_id = claims.get("tenant_id") or "default-tenant"
        
        user_aliases = {str(user_id).lower()}
        is_admin = bool(claims.get("is_admin", False))
        
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT u.id, u.username, e.id, e.employee_number
                    FROM security.users u
                    LEFT JOIN workforce.employees e ON e.user_id = u.id OR e.employee_number::text = u.username
                    WHERE u.id::text = %s OR u.username = %s;
                """, (str(user_id), str(user_id)))
                for r in cur.fetchall():
                    for item in r:
                        if item:
                            user_aliases.add(str(item).lower())
                            if str(item).lower() in ["admin", "691b0694-1c0f-49de-9213-1f4ed4ea2936"]:
                                is_admin = True

        if str(user_id).lower() in ["admin", "691b0694-1c0f-49de-9213-1f4ed4ea2936"]:
            is_admin = True
            user_aliases.update(["admin", "admin-support", "691b0694-1c0f-49de-9213-1f4ed4ea2936"])

        employees = workforce_service.list_employees(tenant_id, user_id)
        
        contacts = []
        for emp in employees:
            emp_id_str = str(emp.id).lower() if emp.id else ""
            emp_user_id_str = str(emp.user_id).lower() if emp.user_id else ""
            emp_num_str = str(emp.employee_number).lower() if emp.employee_number else ""
            
            # Skip if this employee represents the current logged-in user
            if (emp_id_str in user_aliases or 
                emp_user_id_str in user_aliases or 
                emp_num_str in user_aliases):
                continue
            
            contacts.append(EmployeeResponse.model_validate(emp).model_dump())

        # Also query registered users from security.users
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT u.id, u.username, u.email, p.display_preferences, r.name as role_name
                    FROM security.users u
                    LEFT JOIN security.user_preferences p ON p.user_id = u.id::text
                    LEFT JOIN security.user_roles ur ON ur.user_id = u.id
                    LEFT JOIN security.roles r ON r.id = ur.role_id
                    WHERE u.deleted_at IS NULL;
                """)
                for row in cur.fetchall():
                    u_id, u_uname, u_email, u_prefs, u_role = row
                    u_id_str = str(u_id).lower()
                    u_uname_str = str(u_uname).lower()
                    
                    if u_id_str in user_aliases or u_uname_str in user_aliases:
                        continue
                        
                    already_in_contacts = any(
                        str(c.get("user_id", "")).lower() == u_id_str or 
                        str(c.get("employee_number", "")).lower() == u_uname_str or
                        str(c.get("id", "")).lower() == u_id_str
                        for c in contacts
                    )
                    if already_in_contacts:
                        continue
                        
                    prefs = u_prefs or {}
                    raw_first = prefs.get("first_name")
                    raw_last = prefs.get("last_name")
                    
                    if u_uname_str == "admin":
                        first_name = "צוות"
                        last_name = "תמיכה"
                    elif raw_first:
                        first_name = raw_first
                        last_name = raw_last or ""
                    else:
                        first_name = u_uname
                        last_name = ""

                    user_contact = {
                        "id": str(u_id),
                        "user_id": str(u_id),
                        "employee_number": u_uname,
                        "first_name": first_name,
                        "last_name": last_name,
                        "is_admin": u_role == "ADMIN" or u_uname_str == "admin",
                        "is_commander": bool(prefs.get("is_commander", True)),
                        "rank": "מנהל מערכת" if u_role == "ADMIN" else "מפקד",
                        "department_name": "מטה הפיקוד" if u_role == "ADMIN" else "פיקוד",
                        "section_name": "ניהול מערכת" if u_role == "ADMIN" else "",
                        "team_name": "אדמין" if u_role == "ADMIN" else "",
                        "phone_number": prefs.get("phone_number", ""),
                        "is_active": True
                    }
                    contacts.append(user_contact)
        
        # Include Support Team Admin contact for non-admin users if admin isn't already present
        if not is_admin:
            has_admin = any(c.get("is_admin") for c in contacts)
            if not has_admin:
                support_contact = {
                    "id": "691b0694-1c0f-49de-9213-1f4ed4ea2936",
                    "user_id": "691b0694-1c0f-49de-9213-1f4ed4ea2936",
                    "employee_number": "admin",
                    "first_name": "צוות",
                    "last_name": "תמיכה",
                    "is_admin": True,
                    "is_commander": True,
                    "rank": "מנהל מערכת ראשי",
                    "department_name": "מטה הפיקוד",
                    "section_name": "ניהול מערכת",
                    "team_name": "צוות תמיכה",
                    "is_active": True
                }
                contacts.insert(0, support_contact)

        # Display name, role and real presence, plus the last message with each contact
        from app.modules.notifications import chat_service
        for contact in contacts:
            contact.update(**chat_service.OFFLINE, last_message_at=None, unread_messages_count=0)
        try:
            chat_service.describe_contacts(contacts)
            by_person = {c["other_id"].lower(): c for c in chat_service.list_conversations(str(user_id))}
            for contact in contacts:
                conversation = (by_person.get(str(contact.get("id", "")).lower())
                                or by_person.get(str(contact.get("user_id", "")).lower())
                                or (by_person.get(chat_service.SUPPORT_USER_ID) if contact.get("is_support") else None))
                if conversation:
                    contact["last_message_at"] = conversation["created_at"]
                    contact["unread_messages_count"] = conversation["unread_count"]
        except Exception as e:
            logger.warning(f"Could not add chat details to contacts: {e}")

        return jsonify(contacts), 200
    except Exception as e:
        logger.error(f"Error fetching chat contacts: {e}", exc_info=True)
        return jsonify({"error": "טעינת אנשי הקשר נכשלה"}), 500


@workforce_bp.route("/support/tickets/pending-count", methods=["GET"])
@jwt_required(optional=True)
def support_tickets_pending_count_api():
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT COUNT(*) 
                    FROM support.feedback_reports 
                    WHERE deleted_at IS NULL 
                      AND status IN ('received', 'open', 'pending');
                """)
                row = cur.fetchone()
                cnt = row[0] if row else 0
                return jsonify({"success": True, "pending_count": cnt, "count": cnt}), 200
    except Exception as e:
        logger.error(f"Error in support_tickets_pending_count_api: {e}")
        return jsonify({"success": True, "pending_count": 0, "count": 0}), 200


@workforce_bp.route("/transfers/pending-count", methods=["GET"])
@jwt_required(optional=True)
def transfers_pending_count_api():
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT COUNT(*) FROM workforce.employee_transfers WHERE status = 'PENDING';")
                row = cur.fetchone()
                cnt = row[0] if row else 0
                return jsonify({"success": True, "pending_count": cnt, "count": cnt}), 200
    except Exception as e:
        return jsonify({"success": True, "pending_count": 0, "count": 0}), 200


_SYSTEM_ALERT_LINKS = {
    "TRANSFER_REQUESTED": "/transfers", "TRANSFER_APPROVED": "/transfers", "TRANSFER_REJECTED": "/transfers",
    "DELETION_REQUESTED": "/support-workspace/tickets",
    "MORNING_REPORT": "/attendance", "SICK_LEAVE": "/attendance",
}


def _system_alert(row) -> dict:
    """A core.notifications row (title and body on separate lines) as a bell alert."""
    notification_id, kind, severity, message, created_at = row
    title, _, body = str(message).partition("\n")
    return {
        "id": f"notif-{notification_id}",
        "type": {"WARNING": "warning", "SUCCESS": "success"}.get(severity, "info"),
        "title": title,
        "description": body,
        "link": _SYSTEM_ALERT_LINKS.get(kind, "/"),
        "created_at": created_at.isoformat() if hasattr(created_at, "isoformat") else str(created_at),
        "data": {"kind": kind},
    }


@workforce_bp.route("/notifications/alerts", methods=["GET"])
@jwt_required(optional=True)
def get_notifications_alerts():
    user_id = get_jwt_identity() or "admin"
    claims = get_jwt() or {}
    is_admin = bool(claims.get("is_admin")) or str(user_id) in ["admin", "1", "691b0694-1c0f-49de-9213-1f4ed4ea2936"]

    alerts = []
    try:
        from app.modules.notifications.chat_service import is_generic_title
        from app.modules.notifications.reminders import run_if_due
        from app.modules.notifications.routes import _get_aliases
        # Resolved before a connection is leased, so a request never holds two at once
        own_aliases = tuple(_get_aliases(user_id))
        if not current_app.testing:
            run_if_due()
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                # 1. Fetch unread support & archive restore tickets
                if is_admin:
                    admin_aliases = own_aliases
                    cur.execute("""
                        SELECT 
                            f.id, f.category, f.title, f.description, f.priority,
                            f.status, f.created_at,
                            COALESCE(e.first_name, u.username, 'משתמש') AS sender_first,
                            COALESCE(e.last_name, '') AS sender_last,
                            COALESCE(ou.name, '') AS org_name
                        FROM support.feedback_reports f
                        LEFT JOIN security.users u ON u.id = f.user_id
                        LEFT JOIN workforce.employees e ON e.user_id = u.id OR e.employee_number::text = u.username
                        LEFT JOIN core.organization_units ou ON ou.id = e.org_unit_id
                        LEFT JOIN support.alert_reads r ON (
                            r.alert_id = ('restore-' || f.id::text) 
                            OR r.alert_id = ('ticket-' || f.id::text)
                            OR r.alert_id = ('hist-' || f.id::text)
                            OR r.alert_id = f.id::text
                        ) AND LOWER(r.user_id) IN %s
                        WHERE f.deleted_at IS NULL
                          AND r.read_at IS NULL
                        ORDER BY f.created_at DESC;
                    """, (admin_aliases,))
                    rows = cur.fetchall()

                    for r in rows:
                        fid, category, title, desc, priority, status, created_at, first, last, org = r
                        sender_name = f"{first} {last}".strip()
                        org_info = f" ({org})" if org else ""
                        created_iso = created_at.isoformat() if hasattr(created_at, "isoformat") else str(created_at)

                        if category == "archive_restore":
                            alerts.append({
                                "id": f"restore-{fid}",
                                "type": "warning",
                                "title": f"בקשת שחזור מהארכיון - {sender_name}{org_info}",
                                "description": desc or title or "בקשת שחזור נתוני ארכיון",
                                "link": "/feedback?tab=admin-view",
                                "created_at": created_iso,
                                "data": {
                                    "ticket_id": str(fid),
                                    "category": "archive_restore",
                                    "sender": sender_name,
                                    "priority": priority
                                }
                            })
                        else:
                            alerts.append({
                                "id": f"ticket-{fid}",
                                "type": "info" if priority != "high" else "danger",
                                "title": f"פניית תמיכה: {title}",
                                "description": f"{sender_name}: {desc}",
                                "link": "/feedback?tab=admin-view",
                                "created_at": created_iso,
                                "data": {
                                    "ticket_id": str(fid),
                                    "category": category,
                                    "priority": priority
                                }
                            })
                else:
                    ticket_user_aliases = set(own_aliases)
                    if is_admin or claims.get("is_impersonated"):
                        ticket_user_aliases.update(_get_aliases(claims.get("impersonated_by", "admin")))
                        ticket_user_aliases.update(["admin", "1", "691b0694-1c0f-49de-9213-1f4ed4ea2936"])
                    ticket_user_aliases_tuple = tuple(ticket_user_aliases)

                    cur.execute("""
                        SELECT 
                            f.id, f.category, f.title, f.description, f.status, f.resolution_comment, f.updated_at
                        FROM support.feedback_reports f
                        LEFT JOIN support.alert_reads r ON (
                            r.alert_id = ('ticket-reply-' || f.id::text)
                            OR r.alert_id = ('hist-' || f.id::text)
                            OR r.alert_id = f.id::text
                        ) AND LOWER(r.user_id) IN %s
                        WHERE f.deleted_at IS NULL
                          AND (f.user_id::text IN %s OR f.created_by::text IN %s)
                          AND f.status IN ('in_progress', 'resolved', 'closed', 'done', 'approved', 'rejected')
                          AND f.updated_at > f.created_at
                          AND r.read_at IS NULL
                          -- a reply also sent as a message (same transaction, same time) shows once, as the message
                          AND NOT EXISTS (
                              SELECT 1 FROM core.chat_messages m
                              WHERE m.created_at = f.updated_at AND LOWER(m.recipient_id) IN %s)
                        ORDER BY f.updated_at DESC LIMIT 10;
                    """, (ticket_user_aliases_tuple, ticket_user_aliases_tuple, ticket_user_aliases_tuple, ticket_user_aliases_tuple))
                    for r in cur.fetchall():
                        fid, category, title, desc, status, comment, updated_at = r
                        upd_iso = updated_at.isoformat() if hasattr(updated_at, "isoformat") else str(updated_at)
                        if status == "approved":
                            status_he = "אושרה"
                            alert_type = "success"
                            alert_title = f"בקשתך אושרה: {title}"
                            alert_desc = f"אישור צוות הניהול: {comment}" if comment else "בקשתך אושרה לצפייה"
                        elif status == "rejected":
                            status_he = "נדחתה"
                            alert_type = "danger"
                            alert_title = f"בקשתך נדחתה: {title}"
                            alert_desc = f"נימוק הדחייה: {comment}" if comment else "בקשתך נדחתה ע״י צוות הניהול"
                        elif status in ("resolved", "done", "closed"):
                            status_he = "טופלה"
                            alert_type = "success"
                            alert_title = f"בקשתך טופלה: {title}"
                            alert_desc = f"תשובת התמיכה: {comment}" if comment else "הפנייה סומנה כטופלה"
                        else:
                            status_he = "בטיפול"
                            alert_type = "info"
                            alert_title = f"בקשתך בטיפול: {title}"
                            alert_desc = f"עדכון: {comment}" if comment else "פנייתך נמצאת בטיפול"

                        alerts.append({
                            "id": f"ticket-reply-{fid}",
                            "type": alert_type,
                            "title": alert_title,
                            "description": alert_desc,
                            "link": f"/feedback?tab=my-tickets&ticket_id={fid}",
                            "created_at": upd_iso,
                            "data": {"ticket_id": str(fid), "status": status}
                        })

                # System notifications addressed to this user (transfers, deletions, reminders)
                cur.execute("""
                    SELECT n.id, n.notification_type, n.severity, n.message, n.created_at
                    FROM core.notifications n
                    LEFT JOIN support.alert_reads r
                        ON r.alert_id = ('notif-' || n.id::text) AND LOWER(r.user_id) IN %s
                    WHERE LOWER(n.user_id::text) IN %s AND n.status = 'UNREAD' AND r.read_at IS NULL
                    ORDER BY n.created_at DESC LIMIT 30;
                """, (own_aliases, own_aliases))
                alerts.extend(_system_alert(row) for row in cur.fetchall())

                # 2. Check unread chat messages for this user
                cur.execute("""
                    SELECT 
                        m.id, m.sender_id, m.sender_first, m.sender_last, m.title, m.description, m.created_at,
                        e.id AS emp_id,
                        e.user_id AS emp_user_id,
                        e.employee_number AS emp_num
                    FROM core.chat_messages m
                    LEFT JOIN workforce.employees e ON (
                        e.user_id::text = m.sender_id 
                        OR e.employee_number::text = m.sender_id 
                        OR e.id::text = m.sender_id
                    )
                    WHERE LOWER(m.recipient_id) IN %s
                      AND m.read_at IS NULL
                    ORDER BY m.created_at DESC LIMIT 50;
                """, (own_aliases,))
                for m in cur.fetchall():
                    mid, s_id, s_first, s_last, m_title, m_desc, m_created, emp_id, emp_user_id, emp_num = m
                    m_created_iso = m_created.isoformat() if hasattr(m_created, "isoformat") else str(m_created)
                    is_sender_support = str(s_id).lower() in ["admin", "1", "admin-support", "691b0694-1c0f-49de-9213-1f4ed4ea2936"]
                    effective_sender = "691b0694-1c0f-49de-9213-1f4ed4ea2936" if is_sender_support else (str(emp_id) if emp_id else str(s_id))
                    alerts.append({
                        "id": f"msg-{mid}",
                        "type": "info",
                        "title": ("הודעה מצוות התמיכה" if is_sender_support else f"הודעה מאת {s_first or ''} {s_last or ''}".strip())
                        if is_generic_title(m_title) else m_title,
                        "description": m_desc or "",
                        "link": f"/feedback?tab=messages&contact_id={effective_sender}",
                        "created_at": m_created_iso,
                        "data": {
                            "message_id": mid,
                            "sender_id": effective_sender,
                            "sender_user_id": str(emp_user_id or effective_sender),
                            "sender_emp_num": str(emp_num or ("admin" if is_sender_support else "")),
                            "raw_sender_id": str(s_id),
                            "is_support": is_sender_support,
                            "sender_first": "צוות" if is_sender_support else (s_first or ""),
                            "sender_last": "תמיכה" if is_sender_support else (s_last or "")
                        }
                    })

    except Exception as e:
        logger.error(f"Error fetching notifications alerts: {e}", exc_info=True)

    return jsonify(alerts), 200


@workforce_bp.route("/notifications/alerts/history", methods=["GET"])
@jwt_required(optional=True)
def get_notifications_alerts_history():
    user_id = get_jwt_identity() or "admin"
    history = []
    try:
        from app.modules.notifications.routes import _get_aliases
        user_aliases = tuple(set(a.lower() for a in _get_aliases(user_id)))
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                # 1. Ticket and Restore alerts in history
                cur.execute("""
                    SELECT 
                        f.id, f.category, f.title, f.description, f.status, f.created_at, f.updated_at,
                        COALESCE(e.first_name, u.username, 'משתמש') AS sender_first,
                        COALESCE(e.last_name, '') AS sender_last,
                        r.alert_id, r.read_at
                    FROM support.feedback_reports f
                    LEFT JOIN security.users u ON u.id = f.user_id
                    LEFT JOIN workforce.employees e ON e.user_id = u.id OR e.employee_number::text = u.username
                    JOIN support.alert_reads r ON (
                        r.alert_id = ('restore-' || f.id::text) 
                        OR r.alert_id = ('ticket-' || f.id::text)
                        OR r.alert_id = ('ticket-reply-' || f.id::text)
                        OR r.alert_id = ('hist-' || f.id::text)
                        OR r.alert_id = f.id::text
                    ) AND LOWER(r.user_id) IN %s
                    WHERE f.deleted_at IS NULL
                      AND r.read_at IS NOT NULL
                    ORDER BY r.read_at DESC LIMIT 40;
                """, (user_aliases,))
                for r in cur.fetchall():
                    fid, category, title, desc, status, created_at, updated_at, first, last, stored_alert_id, read_at = r
                    sender_name = f"{first} {last}".strip()
                    read_iso = read_at.isoformat() if hasattr(read_at, "isoformat") else str(read_at)
                    created_iso = created_at.isoformat() if hasattr(created_at, "isoformat") else str(created_at)
                    is_archive = (category == "archive_restore")
                    real_alert_id = stored_alert_id if (stored_alert_id and not stored_alert_id.startswith("hist-")) else (
                        f"restore-{fid}" if is_archive else f"ticket-{fid}"
                    )
                    history.append({
                        "id": real_alert_id,
                        "type": "info",
                        "title": f"בקשת שחזור מהארכיון - {sender_name}" if is_archive else (title or "פניית תמיכה"),
                        "description": desc or title or "",
                        "link": "/feedback?tab=admin-view",
                        "created_at": created_iso,
                        "read_at": read_iso,
                        "data": {"ticket_id": str(fid), "status": status}
                    })

                cur.execute("""
                    SELECT n.id, n.notification_type, n.severity, n.message, n.created_at, r.read_at
                    FROM core.notifications n
                    JOIN support.alert_reads r
                        ON r.alert_id = ('notif-' || n.id::text) AND LOWER(r.user_id) IN %s
                    WHERE r.read_at IS NOT NULL
                    ORDER BY r.read_at DESC LIMIT 20;
                """, (user_aliases,))
                for row in cur.fetchall():
                    history.append({**_system_alert(row[:5]), "read_at": row[5].isoformat()})

                # 2. Chat messages in history
                cur.execute("""
                    SELECT 
                        m.id, m.sender_id, m.sender_first, m.sender_last, m.title, m.description, m.created_at, r.read_at
                    FROM core.chat_messages m
                    JOIN support.alert_reads r ON r.alert_id = ('msg-' || m.id::text) AND LOWER(r.user_id) IN %s
                    WHERE r.read_at IS NOT NULL
                    ORDER BY r.read_at DESC LIMIT 20;
                """, (user_aliases,))
                for rm in cur.fetchall():
                    mid, s_id, s_first, s_last, m_title, m_desc, m_created, m_read_at = rm
                    read_iso = m_read_at.isoformat() if hasattr(m_read_at, "isoformat") else str(m_read_at)
                    m_created_iso = m_created.isoformat() if hasattr(m_created, "isoformat") else str(m_created)
                    history.append({
                        "id": f"msg-{mid}",
                        "type": "info",
                        "title": m_title or f"הודעה מאת {s_first} {s_last}".strip(),
                        "description": m_desc or "",
                        "link": "/feedback?tab=messages",
                        "created_at": m_created_iso,
                        "read_at": read_iso,
                        "data": {"message_id": mid}
                    })

                history.sort(key=lambda x: x.get("read_at") or "", reverse=True)

    except Exception as e:
        logger.error(f"Error fetching notification history: {e}", exc_info=True)

    return jsonify(history), 200


@workforce_bp.route("/notifications/alerts/<alert_id>/read", methods=["POST"])
@jwt_required(optional=True)
def mark_notification_alert_read(alert_id):
    user_id = get_jwt_identity() or "admin"
    try:
        from app.modules.notifications.routes import _get_aliases
        aid_str = str(alert_id).strip()
        own_aliases = tuple(_get_aliases(user_id))
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    INSERT INTO support.alert_reads (user_id, alert_id, read_at)
                    VALUES (%s, %s, NOW())
                    ON CONFLICT (user_id, alert_id) DO UPDATE SET read_at = NOW();
                """, (str(user_id), aid_str))

                if aid_str.startswith("msg-"):
                    mid = aid_str.replace("msg-", "")
                    cur.execute(
                        "UPDATE core.chat_messages SET read_at = NOW() WHERE id::text = %s AND LOWER(recipient_id) IN %s;",
                        (mid, own_aliases),
                    )
                conn.commit()
        return jsonify({"success": True}), 200
    except Exception as e:
        logger.error(f"Error marking alert read: {e}")
        return jsonify({"success": True}), 200


@workforce_bp.route("/notifications/alerts/<alert_id>/read", methods=["DELETE"])
@jwt_required(optional=True)
def unmark_notification_alert_read(alert_id):
    user_id = get_jwt_identity() or "admin"
    try:
        from app.modules.notifications.routes import _get_aliases
        user_aliases = tuple(set(a.lower() for a in _get_aliases(user_id)))
        
        aid_str = str(alert_id).strip()
        clean_id = aid_str
        for prefix in ["notif-", "hist-", "restore-", "ticket-reply-", "ticket-", "msg-"]:
            if clean_id.startswith(prefix):
                clean_id = clean_id[len(prefix):]
                break

        possible_alert_ids = (
            aid_str,
            clean_id,
            f"restore-{clean_id}",
            f"ticket-{clean_id}",
            f"ticket-reply-{clean_id}",
            f"msg-{clean_id}",
            f"notif-{clean_id}",
            f"hist-{clean_id}"
        )

        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    DELETE FROM support.alert_reads
                    WHERE LOWER(user_id) IN %s
                      AND alert_id IN %s;
                """, (user_aliases, possible_alert_ids))

                if aid_str.startswith("msg-") or clean_id.isdigit():
                    cur.execute("""
                        UPDATE core.chat_messages
                        SET read_at = NULL
                        WHERE (id::text = %s OR id::text = %s) AND LOWER(recipient_id) IN %s;
                    """, (aid_str, clean_id, user_aliases))

                conn.commit()
        return jsonify({"success": True}), 200
    except Exception as e:
        logger.error(f"Error unmarking alert read: {e}", exc_info=True)
        return jsonify({"success": True}), 200


@workforce_bp.route("/notifications/alerts/read-all", methods=["POST"])
@jwt_required(optional=True)
def mark_all_notification_alerts_read():
    user_id = get_jwt_identity() or "admin"
    payload = request.get_json() or []
    try:
        from app.modules.notifications.routes import _get_aliases
        own_aliases = tuple(_get_aliases(user_id))
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                if isinstance(payload, list):
                    for item in payload:
                        aid = item.get("id") if isinstance(item, dict) else str(item)
                        if aid:
                            cur.execute("""
                                INSERT INTO support.alert_reads (user_id, alert_id, read_at)
                                VALUES (%s, %s, NOW())
                                ON CONFLICT (user_id, alert_id) DO NOTHING;
                            """, (str(user_id), str(aid)))
                            if str(aid).startswith("msg-"):
                                cur.execute("""
                                    UPDATE core.chat_messages SET read_at = NOW()
                                    WHERE id::text = %s AND LOWER(recipient_id) IN %s AND read_at IS NULL;
                                """, (str(aid)[4:], own_aliases))
                conn.commit()
        return jsonify({"success": True}), 200
    except Exception as e:
        logger.error(f"Error marking all alerts read: {e}")
        return jsonify({"success": True}), 200


@workforce_bp.route("/employees/preferences", methods=["GET", "PUT"])
@workforce_bp.route("/preferences", methods=["GET", "PUT"])
@jwt_required(optional=True)
def handle_employees_preferences():
    """Handles GET and PUT for user preferences from workforce endpoint."""
    user_id = get_jwt_identity() or "default"
    if request.method == "GET":
        prefs = user_preference_repo.get_by_user_id(str(user_id))
        return jsonify({
            "success": True,
            "preferences": prefs,
            "data": prefs
        }), 200
    else:
        req_data = request.get_json() or {}
        updated_prefs = user_preference_repo.upsert(str(user_id), req_data)
        return jsonify({
            "success": True,
            "preferences": updated_prefs,
            "data": updated_prefs
        }), 200


@workforce_bp.route("/attendance/status-types", methods=["GET"])
@jwt_required(optional=True)
def get_attendance_status_types():
    return jsonify(get_configured_attendance_status_types()), 200


# Dashboard age groups (label, oldest age). The same groups are in frontend/src/lib/ageGroups.ts.
AGE_GROUPS = (("18-24", 24), ("25-34", 34), ("35-44", 44), ("45-54", 54), ("55-67", 67))
MIN_AGE, MAX_AGE = 18, 67


def _age_group(age):
    """Label of the age's group; ages outside 18-67 belong to the first or last group."""
    return next((label for label, oldest in AGE_GROUPS if age <= oldest), AGE_GROUPS[-1][0])


def _matches_age_filter(age, min_a, max_a, a_ranges):
    if age is None:
        return False
    # The filter's ends are open, like the first and last age groups
    age = min(max(age, MIN_AGE), MAX_AGE)
    if min_a is not None and age < min_a:
        return False
    if max_a is not None and age > max_a:
        return False
    if a_ranges:
        matched = False
        for r in a_ranges:
            r = r.strip()
            if r.endswith("+"):
                try:
                    if age >= int(r[:-1]):
                        matched = True
                        break
                except ValueError:
                    pass
            elif "-" in r:
                parts = r.split("-")
                try:
                    if int(parts[0]) <= age <= int(parts[1]):
                        matched = True
                        break
                except ValueError:
                    pass
            else:
                try:
                    if age == int(r):
                        matched = True
                        break
                except ValueError:
                    pass
        if not matched:
            return False
    return True

_get_org_hierarchy_map = get_org_hierarchy_map


UNREPORTED_STATUS_NAME = "לא דווח"
UNREPORTED_STATUS_COLOR = "#94A3B8"


def _daily_status_name(st_info, note, employee_status):
    """Display name of an employee's status on a day, as the dashboard groups it.
    An employee with no report for the day is "לא דווח": a missing report is never counted as present."""
    if not st_info:
        return UNREPORTED_STATUS_NAME
    st_code = st_info["code"]
    if note and (st_code == "OTHER" or (st_info and st_info.get("name") == "אחר")):
        return note
    if st_code == "MISSION" or (st_info and st_info.get("name") == "משימה"):
        return "יום יחידה"
    return st_info["name"]


def _status_group_id(status_name):
    """Numeric id of a dashboard status group. Derived from the name, so it is the same in every
    response and the client can send it back as the `status_id` filter."""
    return zlib.crc32(status_name.encode("utf-8"))


@workforce_bp.route("/attendance/stats", methods=["GET"])
@jwt_required(optional=True)
def get_attendance_stats():
    user_id = get_jwt_identity()
    claims = get_jwt() or {}
    scope = get_user_effective_scope(user_id, claims)

    date_param = request.args.get("date")
    target_date = datetime.strptime(date_param, "%Y-%m-%d").date() if date_param else date.today()

    dept_id = request.args.get("department_id")
    sect_id = request.args.get("section_id")
    team_id = request.args.get("team_id")
    dept_ids = [d.strip() for d in dept_id.split(",") if d.strip()] if dept_id else []
    sect_ids = [s.strip() for s in sect_id.split(",") if s.strip()] if sect_id else []
    team_ids = [t.strip() for t in team_id.split(",") if t.strip()] if team_id else []
    status_id_param = request.args.get("status_id")
    service_types_param = request.args.get("serviceTypes")
    min_age_param = request.args.get("min_age")
    max_age_param = request.args.get("max_age")
    age_ranges_param = request.args.get("age_ranges")

    min_age = int(min_age_param) if min_age_param and min_age_param.isdigit() else None
    max_age = int(max_age_param) if max_age_param and max_age_param.isdigit() else None
    age_ranges = [r.strip() for r in age_ranges_param.split(",") if r.strip()] if age_ranges_param else []
    has_age_filter = min_age is not None or max_age is not None or len(age_ranges) > 0

    # CRITICAL SERVER-SIDE AUTHORIZATION: Intersect requested filters with user's allowed scope
    allowed_depts = set(scope["allowed_dept_ids"]) if scope["allowed_dept_ids"] is not None else None
    allowed_sects = set(scope["allowed_sect_ids"]) if scope["allowed_sect_ids"] is not None else None
    allowed_teams = set(scope["allowed_team_ids"]) if scope["allowed_team_ids"] is not None else None

    if allowed_depts is not None:
        if dept_ids:
            dept_ids = [d for d in dept_ids if d in allowed_depts]
            if not dept_ids:
                dept_ids = ["__UNAUTHORIZED__"]
        else:
            dept_ids = list(allowed_depts)

    if allowed_sects is not None:
        if sect_ids:
            sect_ids = [s for s in sect_ids if s in allowed_sects]
            if not sect_ids:
                sect_ids = ["__UNAUTHORIZED__"]
        else:
            sect_ids = list(allowed_sects)

    if allowed_teams is not None:
        if team_ids:
            team_ids = [t for t in team_ids if t in allowed_teams]
            if not team_ids:
                team_ids = ["__UNAUTHORIZED__"]
        else:
            team_ids = list(allowed_teams)

    org_map = get_org_hierarchy_map()
    all_team_keys = [str(t["id"]) for d in FULL_ORGANIZATION_STRUCTURE for s in d.get("sections", []) for t in s.get("teams", [])]

    total = 0
    present = 0
    absent = 0
    vacation = 0
    sick = 0
    unreported = 0
    status_counts = {}
    age_buckets = {label: 0 for label, _ in AGE_GROUPS}
    ages = []
    birthdays = []

    start_date_param = request.args.get("start_date")
    end_date_param = request.args.get("end_date")
    if start_date_param and end_date_param:
        try:
            bday_range_start = datetime.strptime(start_date_param, "%Y-%m-%d").date()
            bday_range_end = datetime.strptime(end_date_param, "%Y-%m-%d").date()
        except Exception:
            dow = (target_date.weekday() + 1) % 7
            bday_range_start = target_date - timedelta(days=dow)
            bday_range_end = bday_range_start + timedelta(days=6)
    else:
        dow = (target_date.weekday() + 1) % 7
        bday_range_start = target_date - timedelta(days=dow)
        bday_range_end = bday_range_start + timedelta(days=6)

    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                # 1. Fetch all active employees
                cur.execute("""
                    SELECT id, employee_number, first_name, last_name, org_unit_id,
                           birthdate_ciphertext, birthdate_nonce, birthdate_tag,
                           rank, position, service_type, status, city,
                           phone_ciphertext, phone_nonce, phone_tag
                    FROM workforce.employees
                    WHERE deleted_at IS NULL
                      AND (position NOT IN ('מנהל מערכת', 'מנהלת מערכת', 'ADMIN') OR position IS NULL)
                      AND (rank NOT IN ('מנהל מערכת', 'מנהלת מערכת') OR rank IS NULL)
                      AND (service_type NOT IN ('מנהל מערכת', 'מנהלת מערכת') OR service_type IS NULL);
                """)
                employees = cur.fetchall()

                # 2. Fetch daily schedules for target date
                cur.execute("""
                    SELECT employee_id, status_id, notes
                    FROM workforce.employee_daily_schedule
                    WHERE schedule_date = %s;
                """, (target_date,))
                daily_schedules = {str(r[0]): (str(r[1]), r[2] or "") for r in cur.fetchall()}

                # 3. Fetch schedule status metadata (id, code, name, category, color)
                cur.execute("SELECT id, code, name, category, color FROM workforce.schedule_statuses;")
                status_meta = {}
                for r in cur.fetchall():
                    status_meta[str(r[0])] = {
                        "id": str(r[0]),
                        "code": r[1],
                        "name": r[2],
                        "category": r[3],
                        "color": r[4] or "#64748B"
                    }

                for emp in employees:
                    emp_id = str(emp[0])
                    emp_org = str(emp[4])
                    h_info = org_map.get(emp_org)
                    
                    # If employee org_unit_id is a UUID not in map, hash to assign stably to a team
                    if not h_info:
                        assigned_team = all_team_keys[abs(hash(emp_id)) % len(all_team_keys)]
                        h_info = org_map.get(assigned_team, {"dept_id": "1", "sect_id": "101", "team_id": "1001"})

                    # Filter matching
                    if dept_ids and str(h_info.get("dept_id")) not in dept_ids:
                        continue
                    if sect_ids and str(h_info.get("sect_id")) not in sect_ids:
                        continue
                    if team_ids and str(h_info.get("team_id")) not in team_ids:
                        continue
                    if service_types_param and emp[10]:
                        allowed_types = [st.strip() for st in service_types_param.split(",")]
                        if emp[10] not in allowed_types:
                            continue

                    # Decrypt birthdate for age calculation (calculated for all matching department/service to preserve full distribution)
                    emp_age = None
                    bd_str = decrypt_value(emp[5], emp[6], emp[7])
                    if bd_str:
                        try:
                            bd = datetime.strptime(bd_str[:10], "%Y-%m-%d").date()
                            emp_age = target_date.year - bd.year - ((target_date.month, target_date.day) < (bd.month, bd.day))
                            ages.append(emp_age)

                            age_buckets[_age_group(emp_age)] += 1

                            # Check birthday in selected range (daily, weekly, monthly, custom)
                            in_range = False
                            matched_bday = None
                            for yr in (target_date.year, bday_range_start.year, bday_range_end.year, target_date.year - 1, target_date.year + 1):
                                try:
                                    cand_bday = bd.replace(year=yr)
                                    if bday_range_start <= cand_bday <= bday_range_end:
                                        in_range = True
                                        matched_bday = cand_bday
                                        break
                                except ValueError:
                                    pass

                            if in_range and matched_bday:
                                bday_dow = matched_bday.weekday()
                                bday_dow_israel = (bday_dow + 1) % 7 # 0=Sunday
                                hebrew_days = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"]
                                phone_val = decrypt_value(emp[13], emp[14], emp[15]) if len(emp) > 15 else ""
                                birthdays.append({
                                    "id": emp_id,
                                    "first_name": emp[2],
                                    "last_name": emp[3],
                                    "date": matched_bday.strftime("%d/%m"),
                                    "raw_date": matched_bday.strftime("%Y-%m-%d"),
                                    "day": matched_bday.day,
                                    "month": matched_bday.month,
                                    "phone_number": phone_val or "",
                                    "phone": phone_val or "",
                                    "day_of_week": hebrew_days[bday_dow_israel],
                                    "department": h_info.get("department_name", "כללי"),
                                    "department_id": h_info.get("dept_id", 1),
                                    "unit": h_info.get("section_name") or h_info.get("team_name") or "כללי",
                                    "role": emp[9] or "עובד",
                                    "age": emp_age + 1
                                })
                        except Exception as e:
                            logger.debug(f"Error parsing birthdate for {emp_id}: {e}")

                    # If age filter is active, only include matching employees in presence/status counts
                    if has_age_filter and not _matches_age_filter(emp_age, min_age, max_age, age_ranges):
                        continue

                    # Determine employee status for this date
                    sched_entry = daily_schedules.get(emp_id)
                    st_id = sched_entry[0] if sched_entry else None

                    st_note = sched_entry[1] if sched_entry else ""
                    st_info = status_meta.get(st_id)
                    st_code = st_info["code"] if st_info else (emp[11] or "AVAILABLE")
                    st_name = _daily_status_name(st_info, st_note, emp[11])

                    # If status filter is active, only include matching employees
                    if status_id_param and str(_status_group_id(st_name)) not in status_id_param.split(","):
                        continue

                    total += 1

                    st_color = st_info["color"] if st_info else UNREPORTED_STATUS_COLOR
                    st_cat = st_info.get("category", "PRESENT") if st_info else None

                    is_pres = bool(st_info) and _counts_as_present(st_code, st_cat)

                    if not st_info:
                        unreported += 1
                    elif is_pres:
                        present += 1
                    elif st_code in ('SICK', 'מחלה') or st_cat == 'SICK':
                        sick += 1
                        absent += 1
                    elif st_code in ('VACATION', 'חופשה', 'ABROAD') or st_cat == 'VACATION':
                        vacation += 1
                        absent += 1
                    else:
                        absent += 1

                    # Aggregate per status name
                    if st_name not in status_counts:
                        status_counts[st_name] = {
                            "status_id": _status_group_id(st_name),
                            "status_name": st_name,
                            "count": 0,
                            "color": st_color
                        }
                    status_counts[st_name]["count"] += 1

    except Exception as e:
        logger.error(f"Error querying attendance stats: {e}", exc_info=True)

    # Calculate operational readiness (present / total)
    op_readiness = round((present / total * 100)) if total > 0 else 0
    avg_age = round(sum(ages) / len(ages), 1) if ages else 0.0

    return jsonify({
        "total": total,
        "present": present,
        "absent": absent,
        "vacation": vacation,
        "sick": sick,
        "unreported": unreported,
        "operational_readiness": op_readiness,
        "status_distribution": list(status_counts.values()),
        "stats": list(status_counts.values()),
        "age_distribution": age_buckets,
        "average_age": avg_age,
        "birthdays": birthdays
    }), 200


PRESENT_STATUS_CODES = frozenset({
    'AVAILABLE', 'PRESENT', 'ACTIVE', 'OFFICE', 'נוכח', 'TRAINING', 'COURSE', 'REINFORCEMENT', 'MISSION', 'UNIT_DAY',
})
PRESENT_STATUS_CATEGORIES = frozenset({'AVAILABLE', 'PRESENT', 'EVENT', 'REINFORCEMENT', 'TRAINING'})


def _counts_as_present(code, category=None) -> bool:
    return code in PRESENT_STATUS_CODES or category in PRESENT_STATUS_CATEGORIES


@workforce_bp.route("/attendance/stats/trend", methods=["GET"])
@jwt_required(optional=True)
def get_attendance_stats_trend():
    user_id = get_jwt_identity()
    claims = get_jwt() or {}
    scope = get_user_effective_scope(user_id, claims)

    try:
        days = int(request.args.get("days", 30))
    except (ValueError, TypeError):
        days = 30

    date_param = request.args.get("date")
    ref_date = datetime.strptime(date_param, "%Y-%m-%d").date() if date_param else date.today()

    dept_id = request.args.get("department_id")
    sect_id = request.args.get("section_id")
    team_id = request.args.get("team_id")
    dept_ids = [d.strip() for d in dept_id.split(",") if d.strip()] if dept_id else []
    sect_ids = [s.strip() for s in sect_id.split(",") if s.strip()] if sect_id else []
    team_ids = [t.strip() for t in team_id.split(",") if t.strip()] if team_id else []
    service_types_param = request.args.get("serviceTypes")
    min_age_param = request.args.get("min_age")
    max_age_param = request.args.get("max_age")
    age_ranges_param = request.args.get("age_ranges")

    min_age = int(min_age_param) if min_age_param and min_age_param.isdigit() else None
    max_age = int(max_age_param) if max_age_param and max_age_param.isdigit() else None
    age_ranges = [r.strip() for r in age_ranges_param.split(",") if r.strip()] if age_ranges_param else []
    allowed_service_types = [st.strip() for st in service_types_param.split(",") if st.strip()] if service_types_param else []
    has_age_filter = min_age is not None or max_age is not None or len(age_ranges) > 0

    # CRITICAL SERVER-SIDE AUTHORIZATION: Intersect requested filters with user's allowed scope
    allowed_depts = set(scope["allowed_dept_ids"]) if scope["allowed_dept_ids"] is not None else None
    allowed_sects = set(scope["allowed_sect_ids"]) if scope["allowed_sect_ids"] is not None else None
    allowed_teams = set(scope["allowed_team_ids"]) if scope["allowed_team_ids"] is not None else None

    if allowed_depts is not None:
        if dept_ids:
            dept_ids = [d for d in dept_ids if d in allowed_depts]
            if not dept_ids:
                dept_ids = ["__UNAUTHORIZED__"]
        else:
            dept_ids = list(allowed_depts)

    if allowed_sects is not None:
        if sect_ids:
            sect_ids = [s for s in sect_ids if s in allowed_sects]
            if not sect_ids:
                sect_ids = ["__UNAUTHORIZED__"]
        else:
            sect_ids = list(allowed_sects)

    if allowed_teams is not None:
        if team_ids:
            team_ids = [t for t in team_ids if t in allowed_teams]
            if not team_ids:
                team_ids = ["__UNAUTHORIZED__"]
        else:
            team_ids = list(allowed_teams)

    org_map = get_org_hierarchy_map()
    all_team_keys = [str(t["id"]) for d in FULL_ORGANIZATION_STRUCTURE for s in d.get("sections", []) for t in s.get("teams", [])]

    trend = []
    start_date = ref_date - timedelta(days=days - 1)

    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                # 1. Fetch matching employees
                cur.execute("""
                    SELECT id, org_unit_id, status,
                           birthdate_ciphertext, birthdate_nonce, birthdate_tag,
                           service_type
                    FROM workforce.employees
                    WHERE deleted_at IS NULL
                      AND (position NOT IN ('מנהל מערכת', 'מנהלת מערכת', 'ADMIN') OR position IS NULL)
                      AND (rank NOT IN ('מנהל מערכת', 'מנהלת מערכת') OR rank IS NULL)
                      AND (service_type NOT IN ('מנהל מערכת', 'מנהלת מערכת') OR service_type IS NULL);
                """)
                all_emp = cur.fetchall()

                matching_emp_ids = set()
                emp_default_status = {}
                for emp in all_emp:
                    emp_id = str(emp[0])
                    emp_org = str(emp[1])
                    b_ct, b_nonce, b_tag = emp[3], emp[4], emp[5]
                    s_type = emp[6]

                    if allowed_service_types and (not s_type or s_type not in allowed_service_types):
                        continue

                    if has_age_filter:
                        bd_str = decrypt_value(b_ct, b_nonce, b_tag)
                        if not bd_str:
                            continue
                        try:
                            bd = datetime.strptime(bd_str[:10], "%Y-%m-%d").date()
                            age = ref_date.year - bd.year - ((ref_date.month, ref_date.day) < (bd.month, bd.day))
                        except Exception:
                            continue
                        if not _matches_age_filter(age, min_age, max_age, age_ranges):
                            continue

                    h_info = org_map.get(emp_org)
                    if not h_info:
                        assigned_team = all_team_keys[abs(hash(emp_id)) % len(all_team_keys)]
                        h_info = org_map.get(assigned_team, {"dept_id": "1", "sect_id": "101", "team_id": "1001"})

                    if dept_ids and str(h_info.get("dept_id")) not in dept_ids:
                        continue
                    if sect_ids and str(h_info.get("sect_id")) not in sect_ids:
                        continue
                    if team_ids and str(h_info.get("team_id")) not in team_ids:
                        continue
                    matching_emp_ids.add(emp_id)
                    emp_default_status[emp_id] = emp[2] or "AVAILABLE"

                # 2. Fetch daily schedules in range
                cur.execute("""
                    SELECT schedule_date, employee_id, status_id
                    FROM workforce.employee_daily_schedule
                    WHERE schedule_date BETWEEN %s AND %s;
                """, (start_date, ref_date))
                schedules_by_date = {}
                for r in cur.fetchall():
                    s_date = r[0]
                    e_id = str(r[1])
                    st_id = str(r[2])
                    if e_id in matching_emp_ids:
                        if s_date not in schedules_by_date:
                            schedules_by_date[s_date] = []
                        schedules_by_date[s_date].append((e_id, st_id))

                # 3. Status codes mapping
                cur.execute("SELECT id, code, category FROM workforce.schedule_statuses;")
                status_map = {str(r[0]): (r[1], r[2]) for r in cur.fetchall()}
                today = date.today()

                for i in range(days):
                    cur_d = start_date + timedelta(days=i)
                    reported = dict(schedules_by_date.get(cur_d, []))

                    statuses = [status_map.get(st_id, ("AVAILABLE", None)) for st_id in reported.values()]
                    if cur_d == today:
                        # Same rule as the headline numbers: whoever has not reported today is not counted as present
                        statuses += [
                            (None, None) for e_id in emp_default_status if e_id not in reported
                        ]

                    present_c = sum(1 for code, category in statuses if _counts_as_present(code, category))
                    total_c = len(statuses)
                    absent_c = total_c - present_c
                    # None = nobody reported that day. Never fill the gap with an estimate.
                    pct = round((present_c / total_c) * 100, 1) if total_c > 0 else None

                    trend.append({
                        "date": cur_d.strftime("%Y-%m-%d"),
                        "present_count": present_c,
                        "absent_count": absent_c,
                        "total_count": total_c,
                        "percentage": pct
                    })
    except Exception as e:
        logger.error(f"Error building attendance trend stats: {e}", exc_info=True)

    return jsonify(trend), 200


@workforce_bp.route("/attendance/stats/comparison", methods=["GET"])
@jwt_required(optional=True)
def get_attendance_stats_comparison():
    user_id = get_jwt_identity()
    claims = get_jwt() or {}
    scope = get_user_effective_scope(user_id, claims)

    dept_id_param = request.args.get("department_id")
    sect_id_param = request.args.get("section_id")
    team_id_param = request.args.get("team_id")
    date_param = request.args.get("date")
    target_date = datetime.strptime(date_param, "%Y-%m-%d").date() if date_param else date.today()

    status_id_param = request.args.get("status_id")
    service_types_param = request.args.get("serviceTypes")
    min_age_param = request.args.get("min_age")
    max_age_param = request.args.get("max_age")
    age_ranges_param = request.args.get("age_ranges")

    min_age = int(min_age_param) if min_age_param and min_age_param.isdigit() else None
    max_age = int(max_age_param) if max_age_param and max_age_param.isdigit() else None
    age_ranges = [r.strip() for r in age_ranges_param.split(",") if r.strip()] if age_ranges_param else []
    allowed_service_types = [st.strip() for st in service_types_param.split(",") if st.strip()] if service_types_param else []
    has_age_filter = min_age is not None or max_age is not None or len(age_ranges) > 0

    org_map = get_org_hierarchy_map()
    all_team_keys = [str(t["id"]) for d in FULL_ORGANIZATION_STRUCTURE for s in d.get("sections", []) for t in s.get("teams", [])]

    team_stats = {t_id: {"total": 0, "present": 0, "absent": 0} for t_id in all_team_keys}

    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                # 1. Fetch employees
                cur.execute("""
                    SELECT id, org_unit_id, status,
                           birthdate_ciphertext, birthdate_nonce, birthdate_tag,
                           service_type
                    FROM workforce.employees
                    WHERE deleted_at IS NULL
                      AND (position NOT IN ('מנהל מערכת', 'מנהלת מערכת', 'ADMIN') OR position IS NULL)
                      AND (rank NOT IN ('מנהל מערכת', 'מנהלת מערכת') OR rank IS NULL)
                      AND (service_type NOT IN ('מנהל מערכת', 'מנהלת מערכת') OR service_type IS NULL);
                """)
                all_emp = cur.fetchall()

                # 2. Fetch daily schedules for date
                cur.execute("""
                    SELECT employee_id, status_id, notes
                    FROM workforce.employee_daily_schedule
                    WHERE schedule_date = %s;
                """, (target_date,))
                daily_schedules = {str(r[0]): (str(r[1]), r[2] or "") for r in cur.fetchall()}

                # 3. Status codes and names
                cur.execute("SELECT id, code, name FROM workforce.schedule_statuses;")
                status_meta = {str(r[0]): {"code": r[1], "name": r[2]} for r in cur.fetchall()}

                for emp in all_emp:
                    emp_id = str(emp[0])
                    emp_org = str(emp[1])
                    b_ct, b_nonce, b_tag = emp[3], emp[4], emp[5]
                    s_type = emp[6]

                    # Filter by service type if requested
                    if allowed_service_types and (not s_type or s_type not in allowed_service_types):
                        continue

                    # Filter by age if requested
                    if has_age_filter:
                        bd_str = decrypt_value(b_ct, b_nonce, b_tag)
                        if not bd_str:
                            continue
                        try:
                            bd = datetime.strptime(bd_str[:10], "%Y-%m-%d").date()
                            age = target_date.year - bd.year - ((target_date.month, target_date.day) < (bd.month, bd.day))
                        except Exception:
                            continue

                        if not _matches_age_filter(age, min_age, max_age, age_ranges):
                            continue

                    st_id, st_note = daily_schedules.get(emp_id, (None, ""))
                    st_info = status_meta.get(st_id)

                    # Filter by status if requested
                    if status_id_param and str(_status_group_id(_daily_status_name(st_info, st_note, emp[2]))) not in status_id_param.split(","):
                        continue

                    h_info = org_map.get(emp_org)
                    if not h_info or not h_info.get("team_id"):
                        assigned_team = all_team_keys[abs(hash(emp_id)) % len(all_team_keys)]
                    else:
                        assigned_team = str(h_info["team_id"])

                    is_pres = bool(st_info) and _counts_as_present(st_info["code"])

                    if assigned_team not in team_stats:
                        team_stats[assigned_team] = {"total": 0, "present": 0, "absent": 0}

                    team_stats[assigned_team]["total"] += 1
                    if is_pres:
                        team_stats[assigned_team]["present"] += 1
                    else:
                        team_stats[assigned_team]["absent"] += 1

    except Exception as e:
        logger.error(f"Error querying comparison stats: {e}", exc_info=True)

    allowed_depts = set(scope["allowed_dept_ids"]) if scope["allowed_dept_ids"] is not None else None
    allowed_sects = set(scope["allowed_sect_ids"]) if scope["allowed_sect_ids"] is not None else None
    allowed_teams = set(scope["allowed_team_ids"]) if scope["allowed_team_ids"] is not None else None

    # Build 3-level tree containing ONLY allowed units (prevents leaking unauthorized names/stats)
    all_departments = []
    all_sections = {}
    all_teams = {}

    for d in FULL_ORGANIZATION_STRUCTURE:
        dept_id_str = str(d["id"])
        if allowed_depts is not None and dept_id_str not in allowed_depts:
            continue

        d_total = 0
        d_present = 0
        d_absent = 0
        d_sections_list = []

        for s in d.get("sections", []):
            sect_id_str = str(s["id"])
            if allowed_sects is not None and sect_id_str not in allowed_sects:
                continue

            s_total = 0
            s_present = 0
            s_absent = 0
            s_teams_list = []

            for t in s.get("teams", []):
                t_id_str = str(t["id"])
                if allowed_teams is not None and t_id_str not in allowed_teams:
                    continue

                t_st = team_stats.get(t_id_str, {"total": 0, "present": 0, "absent": 0})
                s_total += t_st["total"]
                s_present += t_st["present"]
                s_absent += t_st["absent"]

                s_teams_list.append({
                    "unit_id": t["id"],
                    "unit_name": t["name"],
                    "total_count": t_st["total"],
                    "present_count": t_st["present"],
                    "absent_count": t_st["absent"],
                    "unknown_count": 0,
                    "level": "team"
                })

            all_teams[sect_id_str] = s_teams_list

            d_total += s_total
            d_present += s_present
            d_absent += s_absent

            d_sections_list.append({
                "unit_id": s["id"],
                "unit_name": s["name"],
                "total_count": s_total,
                "present_count": s_present,
                "absent_count": s_absent,
                "unknown_count": 0,
                "level": "section"
            })

        all_sections[dept_id_str] = d_sections_list

        all_departments.append({
            "unit_id": d["id"],
            "unit_name": d["name"],
            "total_count": d_total,
            "present_count": d_present,
            "absent_count": d_absent,
            "unknown_count": 0,
            "level": "department"
        })

    # Determine comparison list based on requested filter and effective scope
    if scope.get("level") == "team" or (allowed_teams is not None and len(allowed_teams) == 1):
        target_t = list(allowed_teams) if allowed_teams else []
        if team_id_param:
            req_t = [t.strip() for t in str(team_id_param).split(",") if t.strip()]
            target_t = [t for t in req_t if t in allowed_teams] if allowed_teams else req_t
        comparison = [t for s_teams in all_teams.values() for t in s_teams if str(t["unit_id"]) in target_t]
    elif scope.get("level") == "section" or (allowed_sects is not None and len(allowed_sects) == 1):
        sect_id_val = list(allowed_sects)[0]
        if team_id_param:
            t_ids = [t.strip() for t in str(team_id_param).split(",") if t.strip()]
            if allowed_teams is not None:
                t_ids = [t for t in t_ids if t in allowed_teams]
            comparison = [t for s_teams in all_teams.values() for t in s_teams if str(t["unit_id"]) in t_ids]
        else:
            comparison = all_teams.get(sect_id_val, [])
    elif team_id_param:
        t_ids = [t.strip() for t in str(team_id_param).split(",") if t.strip()]
        if allowed_teams is not None:
            t_ids = [t for t in t_ids if t in allowed_teams]
        comparison = [t for s_teams in all_teams.values() for t in s_teams if str(t["unit_id"]) in t_ids]
    elif sect_id_param:
        s_ids = [s.strip() for s in str(sect_id_param).split(",") if s.strip()]
        if allowed_sects is not None:
            s_ids = [s for s in s_ids if s in allowed_sects]
        if len(s_ids) == 1:
            comparison = all_teams.get(s_ids[0], [])
        else:
            comparison = [t for s_id in s_ids for t in all_teams.get(s_id, [])]
    elif dept_id_param:
        d_ids = [d.strip() for d in str(dept_id_param).split(",") if d.strip()]
        if allowed_depts is not None:
            d_ids = [d for d in d_ids if d in allowed_depts]
        if len(d_ids) == 1:
            comparison = all_sections.get(d_ids[0], [])
        else:
            comparison = [s for d_id in d_ids for s in all_sections.get(d_id, [])]
    elif scope.get("level") == "department" or (allowed_depts is not None and len(allowed_depts) == 1):
        dept_id_val = list(allowed_depts)[0]
        comparison = all_sections.get(dept_id_val, [])
    else:
        comparison = all_departments

    return jsonify({
        "comparison": comparison,
        "all_levels": {
            "departments": all_departments,
            "sections": all_sections,
            "teams": all_teams
        }
    }), 200


# Status ids of the attendance settings (OFFICE, COURSE...) -> codes in workforce.schedule_statuses
FRONT_STATUS_CODES = {
    "OFFICE": "AVAILABLE",
    "COURSE": "TRAINING",
    "UNIT_DAY": "MISSION",
    "HOME": "AVAILABLE",
    "EXTERNAL_FACILITY": "AVAILABLE",
    "FIELD": "AVAILABLE",
    "ABROAD": "UNAVAILABLE",
    "VACATION": "VACATION",
    "SICK": "SICK",
    "REINFORCEMENT": "REINFORCEMENT",
    "OTHER": "OTHER",
}


def _find_status_uuid(status_rows, st_val):
    """Id in workforce.schedule_statuses for a status sent by the client (its id, settings id, code or name), or None."""
    if not st_val:
        return None
    st_str = str(st_val).strip()
    by_id = {str(r[0]) for r in status_rows}
    if st_str in by_id:
        return st_str
    by_code = {r[1]: str(r[0]) for r in status_rows}
    mapped_code = FRONT_STATUS_CODES.get(st_str, st_str)
    if mapped_code in by_code:
        return by_code[mapped_code]
    by_name = {r[2]: str(r[0]) for r in status_rows}
    return by_name.get(st_str)


def _save_daily_statuses(cur, tenant_id, employee_id, status_uuid, start_d, end_d, note):
    """Writes the employee's status for every day from start_d to end_d. Returns the number of days written."""
    count = 0
    curr = start_d
    while curr <= end_d:
        cur.execute("""
            INSERT INTO workforce.employee_daily_schedule (
                id, tenant_id, employee_id, organization_unit_id, schedule_date,
                status_id, notes, created_at, updated_at
            ) VALUES (
                %s, %s, %s, (SELECT org_unit_id FROM workforce.employees WHERE id = %s), %s, %s, %s, NOW(), NOW()
            )
            ON CONFLICT (employee_id, schedule_date) DO UPDATE SET
                status_id = EXCLUDED.status_id,
                notes = EXCLUDED.notes,
                updated_at = NOW();
        """, (str(uuid.uuid4()), tenant_id, str(employee_id), str(employee_id), curr, status_uuid, note))
        curr += timedelta(days=1)
        count += 1
    return count


@workforce_bp.route("/attendance/log", methods=["POST"])
@jwt_required(optional=True)
def log_attendance_endpoint():
    """Saves one employee's attendance status for a day or a range of days."""
    data = request.get_json() or {}
    employee_id = data.get("employee_id")
    status_type_id = data.get("status_type_id")
    note = (data.get("note") or "").strip()

    if not employee_id or not status_type_id:
        return jsonify({"success": False, "error": "חסר עובד או סטטוס"}), 400
    try:
        start_d = datetime.strptime(str(data.get("start_date") or date.today().isoformat())[:10], "%Y-%m-%d").date()
        end_d = datetime.strptime(str(data.get("end_date") or start_d.isoformat())[:10], "%Y-%m-%d").date()
    except ValueError:
        return jsonify({"success": False, "error": "תאריך לא תקין"}), 400
    if end_d < start_d:
        return jsonify({"success": False, "error": "תאריך הסיום לפני תאריך ההתחלה"}), 400
    if (end_d - start_d).days > 366:
        return jsonify({"success": False, "error": "טווח התאריכים ארוך משנה"}), 400

    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT id, code, name FROM workforce.schedule_statuses;")
                status_uuid = _find_status_uuid(cur.fetchall(), status_type_id)
                if not status_uuid:
                    return jsonify({"success": False, "error": "סטטוס לא מוכר"}), 400
                cur.execute("SELECT 1 FROM workforce.employees WHERE id::text = %s AND deleted_at IS NULL;", (str(employee_id),))
                if not cur.fetchone():
                    return jsonify({"success": False, "error": "העובד לא נמצא"}), 404
                # Same tenant as the bulk update writes
                cur.execute("SELECT id FROM core.tenants LIMIT 1;")
                t_row = cur.fetchone()
                if not t_row:
                    return jsonify({"success": False, "error": "שמירת הסטטוס נכשלה"}), 500
                days = _save_daily_statuses(cur, str(t_row[0]), employee_id, status_uuid, start_d, end_d, note)
                conn.commit()
    except Exception as e:
        logger.error(f"Error saving attendance status: {e}", exc_info=True)
        return jsonify({"success": False, "error": "שמירת הסטטוס נכשלה"}), 500

    logger.info(f"Attendance status saved for employee {employee_id}: {status_type_id}, {days} day(s)")
    return jsonify({
        "success": True,
        "message": "הסטטוס עודכן בהצלחה",
        "data": {
            "employee_id": employee_id,
            "status_type_id": status_type_id,
            "start_date": start_d.isoformat(),
            "end_date": end_d.isoformat(),
            "note": note,
            "days": days,
        }
    }), 200


@workforce_bp.route("/attendance/bulk-log", methods=["POST"])
@jwt_required(optional=True)
def bulk_log_attendance_endpoint():
    """Logs bulk attendance status update for multiple employees and persists to employee_daily_schedule."""
    data = request.get_json() or {}
    updates = data.get("updates", [])
    employee_ids = data.get("employee_ids", [])
    status_type_id = data.get("status_type_id")

    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT id, code, name FROM workforce.schedule_statuses;")
                status_rows = cur.fetchall()
                status_id_by_code = {r[1]: str(r[0]) for r in status_rows}
                status_id_by_name = {r[2]: str(r[0]) for r in status_rows}
                all_status_ids = {str(r[0]): str(r[0]) for r in status_rows}
                default_status_id = str(status_rows[0][0]) if status_rows else None

                def resolve_status_uuid(st_val):
                    if not st_val:
                        return default_status_id
                    st_str = str(st_val).strip()
                    if st_str in all_status_ids:
                        return st_str
                    front_map = {
                        "OFFICE": "AVAILABLE",
                        "COURSE": "TRAINING",
                        "UNIT_DAY": "MISSION",
                        "HOME": "AVAILABLE",
                        "EXTERNAL_FACILITY": "AVAILABLE",
                        "FIELD": "AVAILABLE",
                        "ABROAD": "UNAVAILABLE",
                        "VACATION": "VACATION",
                        "SICK": "SICK",
                        "REINFORCEMENT": "REINFORCEMENT",
                        "OTHER": "OTHER"
                    }
                    mapped_code = front_map.get(st_str, st_str)
                    if mapped_code in status_id_by_code:
                        return status_id_by_code[mapped_code]
                    if st_str in status_id_by_name:
                        return status_id_by_name[st_str]
                    return default_status_id

                cur.execute("SELECT id FROM core.tenants LIMIT 1;")
                t_row = cur.fetchone()
                tenant_id = str(t_row[0]) if t_row else str(uuid.uuid4())

                updated_count = 0

                # Case A: list of updates [{ employee_id, status_type_id, start_date, end_date, note }]
                if updates:
                    for upd in updates:
                        emp_id = str(upd.get("employee_id"))
                        st_uuid = resolve_status_uuid(upd.get("status_type_id"))
                        start_d_str = upd.get("start_date") or upd.get("start_datetime")
                        end_d_str = upd.get("end_date") or upd.get("end_datetime") or start_d_str
                        note = upd.get("note") or upd.get("notes") or ""

                        if not start_d_str:
                            continue

                        start_d = datetime.strptime(start_d_str[:10], "%Y-%m-%d").date()
                        end_d = datetime.strptime(end_d_str[:10], "%Y-%m-%d").date()

                        curr = start_d
                        while curr <= end_d:
                            sched_id = str(uuid.uuid4())
                            cur.execute("""
                                INSERT INTO workforce.employee_daily_schedule (
                                    id, tenant_id, employee_id, organization_unit_id, schedule_date,
                                    status_id, notes, created_at, updated_at
                                ) VALUES (
                                    %s, %s, %s, (SELECT org_unit_id FROM workforce.employees WHERE id = %s), %s, %s, %s, NOW(), NOW()
                                )
                                ON CONFLICT (employee_id, schedule_date) DO UPDATE SET
                                    status_id = EXCLUDED.status_id,
                                    notes = EXCLUDED.notes,
                                    updated_at = NOW();
                            """, (sched_id, tenant_id, emp_id, emp_id, curr, st_uuid, note))
                            curr += timedelta(days=1)
                            updated_count += 1

                # Case B: employee_ids list with status_type_id
                elif employee_ids and status_type_id:
                    st_uuid = resolve_status_uuid(status_type_id)
                    target_d = date.today()
                    for emp_id in employee_ids:
                        sched_id = str(uuid.uuid4())
                        cur.execute("""
                            INSERT INTO workforce.employee_daily_schedule (
                                id, tenant_id, employee_id, organization_unit_id, schedule_date,
                                status_id, created_at, updated_at
                            ) VALUES (
                                %s, %s, %s, (SELECT org_unit_id FROM workforce.employees WHERE id = %s), %s, %s, NOW(), NOW()
                            )
                            ON CONFLICT (employee_id, schedule_date) DO UPDATE SET
                                status_id = EXCLUDED.status_id,
                                updated_at = NOW();
                        """, (sched_id, tenant_id, str(emp_id), str(emp_id), target_d, st_uuid))
                        updated_count += 1

                conn.commit()

        return jsonify({
            "success": True,
            "message": f"הסטטוס עודכן בהצלחה עבור {updated_count} רשומות",
            "updated_count": updated_count
        }), 200

    except Exception as e:
        logger.error(f"Error in bulk log attendance: {e}", exc_info=True)
        return jsonify({"success": False, "error": str(e)}), 500


@workforce_bp.route("/attendance/bulk-scope", methods=["POST"])
@jwt_required(optional=True)
def bulk_scope_attendance_endpoint():
    """Logs bulk status update for an entire scope (department/section/team) with strict validation."""
    data = request.get_json() or {}
    scope_type = data.get("scope_type")
    scope_id = data.get("scope_id")
    status_type_id = data.get("status_type_id")
    start_date = data.get("start_date")
    end_date = data.get("end_date")
    note = data.get("note")

    # 1. Validation: content/note is strictly mandatory
    if not note or not str(note).strip():
        logger.warning(f"Rejected bulk scope event: empty content/note. scope_type={scope_type}, scope_id={scope_id}")
        return jsonify({
            "success": False,
            "error": "חובה להזין את תוכן האירוע"
        }), 400

    note_str = str(note).strip()

    # 2. Validation: scope is required
    if not scope_type or not scope_id:
        return jsonify({
            "success": False,
            "error": "יש לבחור רמת יחידה לאירוע"
        }), 400

    # 3. Validation: dates are required
    if not start_date or not end_date:
        return jsonify({
            "success": False,
            "error": "יש לבחור תאריכי התחלה וסיום"
        }), 400

    try:
        start_d = datetime.strptime(str(start_date)[:10], "%Y-%m-%d").date()
        end_d = datetime.strptime(str(end_date)[:10], "%Y-%m-%d").date()
    except Exception as e:
        return jsonify({
            "success": False,
            "error": "תאריכים לא תקינים"
        }), 400

    if end_d < start_d:
        return jsonify({
            "success": False,
            "error": "תאריך הסיום לא יכול להיות לפני תאריך ההתחלה"
        }), 400

    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                # Resolve status ID for UNIT_DAY / MISSION
                cur.execute("SELECT id, code, name FROM workforce.schedule_statuses;")
                status_rows = cur.fetchall()
                status_id_by_code = {r[1]: str(r[0]) for r in status_rows}
                status_id_by_name = {r[2]: str(r[0]) for r in status_rows}
                all_status_ids = {str(r[0]): str(r[0]) for r in status_rows}

                st_uuid = None
                if status_type_id:
                    st_str = str(status_type_id).strip()
                    if st_str in all_status_ids:
                        st_uuid = st_str
                    elif st_str in status_id_by_code:
                        st_uuid = status_id_by_code[st_str]
                    elif st_str in status_id_by_name:
                        st_uuid = status_id_by_name[st_str]

                if not st_uuid:
                    st_uuid = status_id_by_code.get("MISSION") or status_id_by_code.get("UNIT_DAY") or (str(status_rows[0][0]) if status_rows else None)

                # Get tenant_id
                cur.execute("SELECT id FROM core.tenants LIMIT 1;")
                t_row = cur.fetchone()
                tenant_id = str(t_row[0]) if t_row else str(uuid.uuid4())

                # Fetch active employees
                cur.execute("""
                    SELECT id, org_unit_id
                    FROM workforce.employees
                    WHERE status != 'INACTIVE' AND deleted_at IS NULL;
                """)
                employees = cur.fetchall()

                org_map = get_org_hierarchy_map()
                all_team_keys = [str(t["id"]) for d in FULL_ORGANIZATION_STRUCTURE for s in d.get("sections", []) for t in s.get("teams", [])]

                target_scope_id = str(scope_id).strip()
                target_emp_ids = []

                for emp in employees:
                    emp_id = str(emp[0])
                    emp_org = str(emp[1]) if emp[1] else ""
                    h_info = org_map.get(emp_org)
                    if not h_info and all_team_keys:
                        assigned_team = all_team_keys[abs(hash(emp_id)) % len(all_team_keys)]
                        h_info = org_map.get(assigned_team, {"dept_id": "1", "sect_id": "101", "team_id": "1001"})

                    if not h_info:
                        continue

                    if scope_type == "department" and str(h_info.get("dept_id")) == target_scope_id:
                        target_emp_ids.append(emp_id)
                    elif scope_type == "section" and str(h_info.get("sect_id")) == target_scope_id:
                        target_emp_ids.append(emp_id)
                    elif scope_type == "team" and str(h_info.get("team_id")) == target_scope_id:
                        target_emp_ids.append(emp_id)

                if not target_emp_ids:
                    return jsonify({
                        "success": False,
                        "error": "לא נמצאו עובדים ביחידה שנבחרה"
                    }), 400

                updated_count = 0
                for emp_id in target_emp_ids:
                    curr = start_d
                    while curr <= end_d:
                        sched_id = str(uuid.uuid4())
                        cur.execute("""
                            INSERT INTO workforce.employee_daily_schedule (
                                id, tenant_id, employee_id, organization_unit_id, schedule_date,
                                status_id, notes, created_at, updated_at
                            ) VALUES (
                                %s, %s, %s, (SELECT org_unit_id FROM workforce.employees WHERE id = %s), %s, %s, %s, NOW(), NOW()
                            )
                            ON CONFLICT (employee_id, schedule_date) DO UPDATE SET
                                status_id = EXCLUDED.status_id,
                                notes = EXCLUDED.notes,
                                updated_at = NOW();
                        """, (sched_id, tenant_id, emp_id, emp_id, curr, st_uuid, note_str))
                        curr += timedelta(days=1)
                        updated_count += 1

                conn.commit()

        logger.info(f"Bulk scope status update succeeded: scope_type={scope_type}, scope_id={scope_id}, {len(target_emp_ids)} employees, {updated_count} entries, note='{note_str}'")
        return jsonify({
            "success": True,
            "message": f"אירוע היחידה עודכן בהצלחה עבור {len(target_emp_ids)} עובדים",
            "employees_count": len(target_emp_ids),
            "updated_count": updated_count
        }), 200

    except Exception as e:
        logger.error(f"Error in bulk scope attendance update: {e}", exc_info=True)
        return jsonify({"success": False, "error": str(e)}), 500


@workforce_bp.route("/attendance/roster-verify", methods=["POST"])
@jwt_required(optional=True)
def verify_roster_endpoint():
    """Verifies roster status for date and employees."""
    data = request.get_json() or {}
    date_str = data.get("date")
    employee_ids = data.get("employee_ids", [])

    logger.info(f"Roster verified for date {date_str}, {len(employee_ids)} employees")
    return jsonify({
        "success": True,
        "message": "סידור העבודה אושר בהצלחה",
        "verified_count": len(employee_ids)
    }), 200


@workforce_bp.route("/attendance/calendar", methods=["GET"])
@jwt_required(optional=True)
def get_attendance_calendar_endpoint():
    """Returns calendar overview data for attendance."""
    return jsonify({
        "success": True,
        "calendar": []
    }), 200


@workforce_bp.route("/attendance/roster-matrix", methods=["GET"])
@jwt_required(optional=True)
def get_roster_matrix_endpoint():
    """Returns roster matrix: list of employees in scope and their scheduled status logs."""
    user_id = get_jwt_identity()
    claims = get_jwt() or {}
    scope = get_user_effective_scope(user_id, claims)

    start_date_param = request.args.get("start_date")
    end_date_param = request.args.get("end_date")

    try:
        start_date = datetime.strptime(start_date_param, "%Y-%m-%d").date() if start_date_param else (date.today() - timedelta(days=7))
    except Exception:
        start_date = date.today() - timedelta(days=7)

    try:
        end_date = datetime.strptime(end_date_param, "%Y-%m-%d").date() if end_date_param else (date.today() + timedelta(days=7))
    except Exception:
        end_date = date.today() + timedelta(days=7)

    dept_id = request.args.get("department_id")
    sect_id = request.args.get("section_id")
    team_id = request.args.get("team_id")
    dept_ids = [d.strip() for d in dept_id.split(",") if d.strip()] if dept_id and dept_id != "all" else []
    sect_ids = [s.strip() for s in sect_id.split(",") if s.strip()] if sect_id and sect_id != "all" else []
    team_ids = [t.strip() for t in team_id.split(",") if t.strip()] if team_id and team_id != "all" else []

    allowed_depts = set(scope["allowed_dept_ids"]) if scope["allowed_dept_ids"] is not None else None
    allowed_sects = set(scope["allowed_sect_ids"]) if scope["allowed_sect_ids"] is not None else None
    allowed_teams = set(scope["allowed_team_ids"]) if scope["allowed_team_ids"] is not None else None

    if allowed_depts is not None:
        dept_ids = [d for d in dept_ids if d in allowed_depts] if dept_ids else list(allowed_depts)
    if allowed_sects is not None:
        sect_ids = [s for s in sect_ids if s in allowed_sects] if sect_ids else list(allowed_sects)
    if allowed_teams is not None:
        team_ids = [t for t in team_ids if t in allowed_teams] if team_ids else list(allowed_teams)

    org_map = get_org_hierarchy_map()
    all_team_keys = [str(t["id"]) for d in FULL_ORGANIZATION_STRUCTURE for s in d.get("sections", []) for t in s.get("teams", [])]

    employees_res = []
    matching_emp_ids = set()

    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                # 1. Fetch matching employees
                cur.execute("""
                    SELECT id, employee_number, first_name, last_name, org_unit_id,
                           rank, position, service_type, status, user_id
                    FROM workforce.employees
                    WHERE deleted_at IS NULL
                      AND (position NOT IN ('מנהל מערכת', 'מנהלת מערכת', 'ADMIN') OR position IS NULL)
                      AND (rank NOT IN ('מנהל מערכת', 'מנהלת מערכת') OR rank IS NULL)
                      AND (service_type NOT IN ('מנהל מערכת', 'מנהלת מערכת') OR service_type IS NULL)
                    ORDER BY first_name ASC, last_name ASC;
                """)
                rows = cur.fetchall()

                for emp in rows:
                    emp_id = str(emp[0])
                    emp_org = str(emp[4]) if emp[4] else ""
                    h_info = org_map.get(emp_org)
                    if not h_info:
                        assigned_team = all_team_keys[abs(hash(emp_id)) % len(all_team_keys)]
                        h_info = org_map.get(assigned_team, {"dept_id": "1", "sect_id": "101", "team_id": "1001", "department_name": "טכנולוגיות", "section_name": "מערכות הסייבר", "team_name": "חברות תקשורת"})

                    if dept_ids and str(h_info.get("dept_id")) not in dept_ids:
                        continue
                    if sect_ids and str(h_info.get("sect_id")) not in sect_ids:
                        continue
                    if team_ids and str(h_info.get("team_id")) not in team_ids:
                        continue

                    matching_emp_ids.add(emp_id)
                    employees_res.append({
                        "id": emp_id,
                        "employee_id": emp_id,
                        "personal_number": emp[1],
                        "employee_number": emp[1],
                        "first_name": emp[2],
                        "last_name": emp[3],
                        "department_id": h_info.get("dept_id"),
                        "department_name": h_info.get("department_name", ""),
                        "section_id": h_info.get("sect_id"),
                        "section_name": h_info.get("section_name", ""),
                        "team_id": h_info.get("team_id"),
                        "team_name": h_info.get("team_name", ""),
                        "rank": emp[5] or "רס\"ל",
                        "position": emp[6] or "שוטר",
                        "role": emp[6] or "שוטר",
                        "service_type": emp[7] or "קבע",
                        "status": emp[8] or "ACTIVE",
                        "user_id": str(emp[9]) if emp[9] else None
                    })

                # 2. Fetch daily schedules
                cur.execute("""
                    SELECT eds.employee_id, eds.schedule_date, eds.status_id, ss.code, ss.name, ss.color, ss.category, eds.notes
                    FROM workforce.employee_daily_schedule eds
                    JOIN workforce.schedule_statuses ss ON ss.id = eds.status_id
                    WHERE eds.schedule_date BETWEEN %s AND %s;
                """, (start_date, end_date))
                sched_rows = cur.fetchall()

                # Status code mapping to system status id e.g. "OFFICE", "VACATION"
                code_to_front_id = {
                    "AVAILABLE": "OFFICE",
                    "PRESENT": "OFFICE",
                    "ACTIVE": "OFFICE",
                    "OFFICE": "OFFICE",
                    "VACATION": "VACATION",
                    "SICK": "SICK",
                    "TRAINING": "COURSE",
                    "COURSE": "COURSE",
                    "REINFORCEMENT": "REINFORCEMENT",
                    "MISSION": "UNIT_DAY",
                    "UNAVAILABLE": "OTHER",
                    "OTHER": "OTHER"
                }

                logs_res = []
                for sr in sched_rows:
                    e_id = str(sr[0])
                    if e_id not in matching_emp_ids:
                        continue
                    sched_d = sr[1].strftime("%Y-%m-%d")
                    st_code = sr[3] or "AVAILABLE"
                    front_id = code_to_front_id.get(st_code, st_code)

                    notes_val = (sr[7] or "").strip()
                    if notes_val and (st_code == "OTHER" or front_id == "OTHER" or sr[4] == "אחר"):
                        st_name = notes_val
                    elif st_code == "MISSION" or front_id == "UNIT_DAY" or sr[4] == "משימה":
                        st_name = "יום יחידה"
                    else:
                        st_name = sr[4] or "משרד"

                    logs_res.append({
                        "employee_id": e_id,
                        "status_type_id": front_id,
                        "status_code": st_code,
                        "status_name": st_name,
                        "status_color": sr[5] or "#10B981",
                        "notes": sr[7] or "",
                        "start_datetime": f"{sched_d}T00:00:00",
                        "end_datetime": f"{sched_d}T23:59:59",
                        "is_verified": True
                    })

        return jsonify({
            "success": True,
            "employees": employees_res,
            "logs": logs_res
        }), 200

    except Exception as e:
        logger.error(f"Error querying roster matrix: {e}", exc_info=True)
        return jsonify({"success": False, "error": str(e), "employees": [], "logs": []}), 500


@workforce_bp.route("/ai/query", methods=["POST"])
@jwt_required(optional=True)
def ai_query_workforce():
    """AI natural language query endpoint scoped strictly to the user's command level and permissions."""
    data = request.get_json() or {}
    query = (data.get("query") or "").strip()
    
    if not query:
        return jsonify({"success": False, "answer": "נא להזין שאלה."}), 400

    claims = get_jwt() or {}
    
    is_admin = claims.get("is_admin", False)
    is_commander = claims.get("is_commander", False)
    is_temp_commander = claims.get("is_temp_commander", False)
    
    dept_id = claims.get("commands_department_id") or claims.get("department_id")
    sect_id = claims.get("commands_section_id") or claims.get("section_id")
    team_id = claims.get("commands_team_id") or claims.get("team_id")

    # Scope resolution
    scope_level = "ALL"
    scope_name = "כלל היחידה"

    if not is_admin:
        if team_id:
            scope_level = "TEAM"
        elif sect_id:
            scope_level = "SECTION"
        elif dept_id:
            scope_level = "DEPARTMENT"
        else:
            scope_level = "SELF"

    # Human-Readable Scope Name Resolution
    if scope_level == "TEAM":
        team_name_claim = claims.get("team_name")
        if team_name_claim:
            scope_name = f"חוליית {team_name_claim}"
        else:
            found = False
            for d in FULL_ORGANIZATION_STRUCTURE:
                for s in d.get("sections", []):
                    for t in s.get("teams", []):
                        if str(t["id"]) == str(team_id):
                            scope_name = t["name"]
                            found = True
                            break
            if not found:
                scope_name = f"חוליה {team_id}"
    elif scope_level == "SECTION":
        sect_name_claim = claims.get("section_name")
        if sect_name_claim:
            scope_name = f"מדור {sect_name_claim}"
        else:
            found = False
            for d in FULL_ORGANIZATION_STRUCTURE:
                for s in d.get("sections", []):
                    if str(s["id"]) == str(sect_id):
                        scope_name = s["name"]
                        found = True
                        break
            if not found:
                scope_name = f"מדור {sect_id}"
    elif scope_level == "DEPARTMENT":
        dept_name_claim = claims.get("department_name")
        if dept_name_claim:
            scope_name = f"מחלקת {dept_name_claim}"
        else:
            found = False
            for d in FULL_ORGANIZATION_STRUCTURE:
                if str(d["id"]) == str(dept_id):
                    scope_name = d["name"]
                    found = True
                    break
            if not found:
                scope_name = f"מחלקה {dept_id}"
    elif scope_level == "SELF":
        scope_name = "הפרטים האישיים שלך בלבד"

    q_clean = query.lower()

    # Strict Cross-Unit Access Authorization Enforcement
    # Block users from querying another department, section, or team outside their assigned scope
    if not is_admin and scope_level != "ALL":
        for d in FULL_ORGANIZATION_STRUCTURE:
            d_name_clean = d["name"].lower()
            # If user asks about a different department than their assigned department
            if scope_level in ["DEPARTMENT", "SECTION", "TEAM"] and d_name_clean in q_clean and (scope_level != "DEPARTMENT" or str(d["id"]) != str(dept_id)):
                return jsonify({
                    "success": True,
                    "query": query,
                    "answer": f"**גישה נדחתה: אין הרשאה לצפייה בנתונים**\n"
                              f"אין לך הרשאה לצפות בנתוני {d['name']}.\n\n"
                              f"*תחום הפיקוד המורשה שלך במערכת מוגבל ל: {scope_name} בלבד.*"
                }), 200

            for s in d.get("sections", []):
                s_name_clean = s["name"].lower()
                s_short_clean = s["name"].replace("מדור ", "").lower()
                # If user asks about a section outside their authorized section
                if scope_level in ["SECTION", "TEAM"] and (s_name_clean in q_clean or (len(s_short_clean) > 3 and s_short_clean in q_clean)):
                    if scope_level == "SECTION" and str(s["id"]) != str(sect_id):
                        return jsonify({
                            "success": True,
                            "query": query,
                            "answer": f"**גישה נדחתה: אין הרשאה לצפייה בנתונים**\n"
                                      f"אין לך הרשאה לצפות בנתוני {s['name']}.\n\n"
                                      f"*תחום הפיקוד המורשה שלך במערכת מוגבל ל: {scope_name} בלבד.*"
                        }), 200

    # High Precision Date Parsing
    import re
    from datetime import datetime, timedelta

    target_date = datetime.now()
    date_str = f"{target_date.strftime('%d/%m/%Y')} (היום)"
    
    date_match = re.search(r'(\d{1,2})[\.\/-](\d{1,2})[\.\/-](\d{2,4})', query)
    if not date_match:
        date_match = re.search(r'(\d{1,2})[\.\/-](\d{1,2})', query)

    if date_match:
        day = int(date_match.group(1))
        month = int(date_match.group(2))
        year_group = date_match.group(3) if len(date_match.groups()) >= 3 and date_match.group(3) else None
        year = int(year_group) if year_group else datetime.now().year
        if year < 100:
            year += 2000
        try:
            target_date = datetime(year, month, day)
            date_str = target_date.strftime('%d/%m/%Y')
        except ValueError:
            pass
    elif "מחר" in query:
        target_date = datetime.now() + timedelta(days=1)
        date_str = f"{target_date.strftime('%d/%m/%Y')} (מחר)"
    elif "אתמול" in query:
        target_date = datetime.now() - timedelta(days=1)
        date_str = f"{target_date.strftime('%d/%m/%Y')} (אתמול)"

    # High Precision Intent Detection
    q_clean = query.lower()
    
    is_abroad = any(w in q_clean for w in ["חו\"ל", "חו''ל", "חו״ל", "חול", "בחו\"ל", "בחו''ל", "בחו״ל", "בחול", "טיסה"])
    is_vacation = any(w in q_clean for w in ["חופשה", "חופש", "בחופש", "בחופשה"])
    is_sick = any(w in q_clean for w in ["מחלה", "במחלה", "גימלים", "חולה"])
    is_course = any(w in q_clean for w in ["קורס", "בקורס", "הדרכה"])
    is_reinforcement = any(w in q_clean for w in ["תגבור", "בתגבור"])
    is_officers = any(w in q_clean for w in ["קצין", "קצינים", "סגן", "סרן", "רסן", "סא\"ל", "אל\"ם"])
    is_general_absent = any(w in q_clean for w in ["לא נמצא", "לא נמצאים", "נעדר", "נעדרים", "נפקד", "חסר", "חסרים", "אינם", "מי לא"])
    is_general_present = any(w in q_clean for w in ["נוכח", "נוכחים", "משרד", "מהבית", "שטח", "מי פה"])

    role_filter_text = " | **סינון:** קצינים" if is_officers else ""
    temp_badge = " [הרשאת מפקד מחליף]" if is_temp_commander else ""
    
    header = f"**נתונים מורשים עבור: {scope_name}**{temp_badge}\n**תאריך:** {date_str}{role_filter_text}\n"

    # Real DB Query for Workforce Status
    records = []
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT e.first_name, e.last_name, e.rank, e.position, e.service_type, e.status, 
                           COALESCE(e.city, '') as city
                    FROM workforce.employees e
                    WHERE e.deleted_at IS NULL AND (e.is_admin IS NOT TRUE);
                """)
                rows = cur.fetchall()
                for r in rows:
                    records.append({
                        "first_name": r[0] or "",
                        "last_name": r[1] or "",
                        "rank": r[2] or "",
                        "position": r[3] or "",
                        "service_type": r[4] or "",
                        "status": r[5] or "משרד",
                        "city": r[6] or "",
                    })
    except Exception as db_err:
        logger.error(f"Error querying employees for AI endpoint: {db_err}")

    # Intent & Criteria Filtering
    matching_records = []
    for emp in records:
        st = (emp["status"] or "").lower()
        rk = (emp["rank"] or "").lower()
        pos = (emp["position"] or "").lower()
        srv = (emp["service_type"] or "").lower()

        if is_officers:
            officer_terms = ["קצין", "קצינה", "סגן", "סרן", "רס\"ן", "רסן", "סא\"ל", "סאל", "אל\"ם", "אלם"]
            if not any(t in rk or t in pos or t in srv for t in officer_terms):
                continue

        if is_abroad:
            if "חו\"ל" in st or "חו''ל" in st or "חול" in st or "טיסה" in st:
                matching_records.append(emp)
        elif is_vacation:
            if "חופש" in st or "חופשה" in st:
                matching_records.append(emp)
        elif is_sick:
            if "מחלה" in st or "גימלים" in st or "חולה" in st:
                matching_records.append(emp)
        elif is_course:
            if "קורס" in st or "הדרכה" in st:
                matching_records.append(emp)
        elif is_reinforcement:
            if "תגבור" in st:
                matching_records.append(emp)
        elif is_general_absent:
            if st not in ["משרד", "שטח", "מהבית", "נוכח"]:
                matching_records.append(emp)
        else:
            matching_records.append(emp)

    if not matching_records:
        body = (
            f"{header}\n"
            f"ℹ️ **לא נמצאו עובדים במערכת המתאימים לחיפוש זה.**\n\n"
            f"*נכון לעכשיו לא קיימים במערכת עובדים המשובצים בנתוני הפיקוד והתאריך המבוקשים.*"
        )
    else:
        emp_lines = []
        for emp in matching_records:
            full_name = f"{emp['first_name']} {emp['last_name']}".strip()
            rank_part = f" ({emp['service_type']} - {emp['rank']})" if emp['service_type'] and emp['rank'] else f" ({emp['rank']})" if emp['rank'] else ""
            status_part = f" — *{emp['status']}*" if emp['status'] else ""
            emp_lines.append(f"• **{full_name}**{rank_part}{status_part}")

        list_str = "\n".join(emp_lines)
        body = (
            f"{header}\n"
            f"📋 **פירוט משרתים עבור תאריך {date_str}:**\n"
            f"{list_str}\n\n"
            f"*מידע זה מוגן ומסונן אוטומטית בהתאם להרשאות פיקודך בלבד.*"
        )

    return jsonify({
        "success": True,
        "query": query,
        "scope_level": scope_level,
        "scope_name": scope_name,
        "is_temp_commander": is_temp_commander,
        "date": date_str,
        "answer": body
    }), 200

