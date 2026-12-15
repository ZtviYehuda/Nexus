import uuid
import logging
import json
from typing import List, Optional, Any
from datetime import datetime

from app.database.connection import get_db_connection
from app.modules.workforce.models import Employee, EmployeeHistory
from app.modules.workforce.repositories import EmployeeRepository, EmployeeHistoryRepository
from app.modules.security.repositories import AuditLogRepository
from app.modules.workforce.schemas import EmployeeCreateRequest, EmployeeUpdateRequest
from app.modules.workforce.accounts import RESERVED_EMAIL, check_can_grant, create_account, delete_account, requested_roles
from app.core.authorization import can_view_employee, can_manage_unit, AccessDeniedError, resolve_access_scope, ScopeType

logger = logging.getLogger("matzevet.modules.workforce.services")

def to_uuid(val: Optional[Any] = None) -> str:
    if not val:
        return "00000000-0000-0000-0000-000000000001"
    val_str = str(val)
    if len(val_str) == 36 and "-" in val_str:
        try:
            return str(uuid.UUID(val_str))
        except ValueError:
            pass
    return str(uuid.uuid5(uuid.NAMESPACE_DNS, val_str))

GENERIC_POSITIONS = ("", "שוטר", "עובד")


def is_protected_employee(emp) -> bool:
    """The support team user / primary administrator, who may never be deleted."""
    return (
        getattr(emp, 'employee_number', '') in ["ADMIN", "1000", "0000", "SUPPORT"] or
        getattr(emp, 'personal_email', '') == "admin@matzevet.gov.il" or
        getattr(emp, 'username', '') == 'admin' or
        getattr(emp, 'user_id', '') in ['1', 'admin', 'system-admin'] or
        (getattr(emp, 'first_name', '') == "צוות" and getattr(emp, 'last_name', '') == "תמיכה")
    )


class WorkforceService:
    """Service class encapsulating employee management domains."""

    def __init__(
        self,
        employee_repo: EmployeeRepository,
        history_repo: EmployeeHistoryRepository,
        audit_repo: AuditLogRepository
    ):
        self._employee_repo = employee_repo
        self._history_repo = history_repo
        self._audit_repo = audit_repo

    def _serialize_employee(self, emp: Employee) -> dict:
        return {
            "id": emp.id,
            "user_id": emp.user_id,
            "commander_id": emp.commander_id,
            "org_unit_id": emp.org_unit_id,
            "employee_number": emp.employee_number,
            "first_name": emp.first_name,
            "last_name": emp.last_name,
            "phone": emp.phone,
            "personal_email": emp.personal_email,
            "birthdate": emp.birthdate,
            "rank": emp.rank,
            "position": emp.position,
            "service_type": emp.service_type,
            "status": emp.status,
            "created_at": emp.created_at.isoformat() if emp.created_at else None,
            "updated_at": emp.updated_at.isoformat() if emp.updated_at else None
        }

    def _write_audit_log(
        self,
        tenant_id: str,
        user_id: str,
        event_type: str,
        action: str,
        record_id: str,
        new_values: Optional[dict] = None,
        old_values: Optional[dict] = None
    ) -> None:
        try:
            import flask
            request_id = str(uuid.uuid4())
            ip_address = "127.0.0.1"
            user_agent = "WorkforceService"
            if flask.has_request_context():
                request_id = flask.request.headers.get("X-Request-ID") or str(uuid.uuid4())
                ip_address = flask.request.headers.get("X-Forwarded-For", flask.request.remote_addr) or "127.0.0.1"
                user_agent = flask.request.headers.get("User-Agent", "")

            self._audit_repo.create({
                "id": str(uuid.uuid4()),
                "tenant_id": to_uuid(tenant_id),
                "user_id": to_uuid(user_id),
                "session_id": None,
                "request_id": request_id,
                "event_type": event_type,
                "action": action,
                "table_name": "workforce.employees",
                "record_id": record_id,
                "old_values": old_values,
                "new_values": new_values,
                "ip_address": ip_address,
                "user_agent": user_agent,
                "severity": "INFO"
            })
        except Exception as e:
            logger.error(f"Failed to write employee audit log: {e}", exc_info=True)

    def create_employee(
        self,
        req: EmployeeCreateRequest,
        tenant_id: str,
        operator_user_id: str
    ) -> Employee:
        """Creates a new employee record after validating operator manager access scopes."""
        # 1. Access Scope Policy Validation: Check if manager can manage unit
        #    (without a chosen unit the employee goes to the headquarters, which needs the same check)
        target_org_unit_id = to_uuid(req.org_unit_id)
        requested_unit_id = req.org_unit_id or target_org_unit_id
        if not can_manage_unit(operator_user_id, tenant_id, requested_unit_id):
            raise AccessDeniedError(f"Access Denied: Lacks authority to create employees in unit {requested_unit_id}.")

        valid_user_id = to_uuid(operator_user_id)
        valid_tenant_id = to_uuid(tenant_id)

        # Commanders and administrators get an account. Linking an existing account (user_id) also gives access.
        roles = requested_roles(req)
        if roles and (req.position or "").strip() in GENERIC_POSITIONS:
            req.position = {"ADMIN": "מנהל מערכת", "DIVISION_COMMANDER": "ראש החטיבה"}.get(roles[0], "מפקד")
        if roles or req.user_id:
            check_can_grant(operator_user_id, roles, requested_unit_id, req.position)
        account = None
        if roles and not req.user_id:
            account = create_account(
                tenant_id=valid_tenant_id, roles=roles, first_name=req.first_name, last_name=req.last_name,
                username=req.username or req.employee_number, email=req.personal_email,
            )
            if req.username and req.employee_number == req.username:
                req.employee_number = account["username"]
            req.user_id = account["user_id"]

        employee_id = str(uuid.uuid4())
        
        emp = Employee(
            id=employee_id,
            tenant_id=valid_tenant_id,
            user_id=to_uuid(req.user_id) if req.user_id else None,
            commander_id=to_uuid(req.commander_id) if req.commander_id else None,
            org_unit_id=target_org_unit_id,
            employee_number=req.employee_number,
            first_name=req.first_name,
            last_name=req.last_name,
            birthdate=req.birthdate,
            rank=req.rank,
            position=req.position,
            service_type=req.service_type,
            phone=req.phone,
            personal_email=req.personal_email,
            status=req.status
        )

        # 2. Database Insert
        try:
            created_emp = self._employee_repo.create(emp, created_by_user_id=valid_user_id)
        except Exception:
            if account:
                delete_account(account["user_id"])
            raise
        created_emp.new_account = account

        # 3. Create Immutable Change History Record
        history = EmployeeHistory(
            id=str(uuid.uuid4()),
            employee_id=employee_id,
            change_type="EMPLOYEE_CREATED",
            org_unit_id=target_org_unit_id,
            commander_id=req.commander_id,
            rank=req.rank,
            position=req.position,
            service_type=req.service_type,
            status=req.status,
            snapshot_json={
                "before": None,
                "after": self._serialize_employee(created_emp)
            },
            recorded_by=operator_user_id
        )
        self._history_repo.create(history)

        # 4. Write Audit Log
        self._write_audit_log(
            tenant_id=tenant_id,
            user_id=operator_user_id,
            event_type="EMPLOYEE_CREATED",
            action="CREATE",
            record_id=employee_id,
            new_values=self._serialize_employee(created_emp)
        )
        if account:
            self._audit_account(tenant_id, operator_user_id, employee_id, account, roles)

        return created_emp

    def _audit_account(self, tenant_id, operator_user_id, employee_id, account: dict, roles: List[str]) -> None:
        self._write_audit_log(
            tenant_id=tenant_id, user_id=operator_user_id, event_type="USER_ACCOUNT_CREATED", action="CREATE",
            record_id=employee_id, new_values={"username": account["username"], "roles": roles}
        )

    def get_employee(
        self,
        employee_id: str,
        tenant_id: str,
        operator_user_id: str
    ) -> Optional[Employee]:
        """Fetches employee record, validating that operator possesses the permission to read the profile."""
        emp = self._employee_repo.get_by_id(employee_id)
        if not emp:
            return None

        # Access Scope Policy Validation: Check if operator can view this unit or self
        # Allow if operator is querying their own user profile (SELF scope validation)
        is_self = (emp.user_id == operator_user_id)
        if not is_self and not can_view_employee(operator_user_id, tenant_id, emp.org_unit_id):
            raise AccessDeniedError(f"Access Denied: Lacks authority to view employee details for unit {emp.org_unit_id}.")

        # Log EMPLOYEE_VIEWED audit entry
        self._write_audit_log(
            tenant_id=tenant_id,
            user_id=operator_user_id,
            event_type="EMPLOYEE_VIEWED",
            action="READ",
            record_id=employee_id
        )

        # Populate organization info
        emp.organization_info = self.get_employee_organization_info(
            employee_id=emp.id,
            org_unit_id=emp.org_unit_id,
            commander_id=emp.commander_id,
            emp_position=emp.position,
            emp_rank=emp.rank,
            emp_status=emp.status
        )

        return emp

    def get_employee_organization_info(
        self,
        employee_id: str,
        org_unit_id: str,
        commander_id: Optional[str],
        emp_position: str,
        emp_rank: str,
        emp_status: str
    ) -> dict:
        info = {
            "organization_path": [],
            "current_unit": {"id": org_unit_id, "name": "Default Unit", "code": "default"},
            "direct_commander": None,
            "position": emp_position,
            "rank": emp_rank,
            "status": emp_status,
            "availability": "כשירות מלאה" if emp_status == "AVAILABLE" else "כשירות מוגבלת",
            "command_responsibilities": None
        }

        try:
            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    # 1. Fetch current unit info
                    cur.execute(
                        "SELECT name, code FROM core.organization_units WHERE id = %s AND deleted_at IS NULL",
                        (org_unit_id,)
                    )
                    unit_row = cur.fetchone()
                    if unit_row:
                        info["current_unit"] = {
                            "id": org_unit_id,
                            "name": unit_row[0],
                            "code": unit_row[1]
                        }

                    # 2. Fetch ancestors path
                    cur.execute(
                        """
                        SELECT ou.name 
                        FROM core.organization_units ou
                        JOIN core.organization_unit_closure ouc ON ouc.ancestor_id = ou.id
                        WHERE ouc.descendant_id = %s AND ouc.depth > 0 AND ou.deleted_at IS NULL
                        ORDER BY ouc.depth DESC, ou.sort_order;
                        """,
                        (org_unit_id,)
                    )
                    ancestor_names = [row[0] for row in cur.fetchall()]
                    info["organization_path"] = ancestor_names + [info["current_unit"]["name"]]

                    # 3. Fetch direct commander name
                    if commander_id:
                        cur.execute(
                            "SELECT rank, first_name, last_name FROM workforce.employees WHERE id = %s AND deleted_at IS NULL",
                            (commander_id,)
                        )
                        comm_row = cur.fetchone()
                        if comm_row:
                            rank = comm_row[0] or ""
                            fn = comm_row[1] or ""
                            ln = comm_row[2] or ""
                            info["direct_commander"] = f"{rank} {fn} {ln}".strip()

                    # 4. Check command responsibilities
                    cur.execute(
                        """
                        SELECT ou.id, out.name
                        FROM core.organization_unit_commanders ouc
                        JOIN core.organization_units ou ON ou.id = ouc.org_unit_id
                        JOIN core.organization_unit_types out ON out.id = ou.type_id
                        WHERE ouc.commander_id = %s AND ouc.is_active = TRUE AND ou.deleted_at IS NULL
                        """,
                        (employee_id,)
                    )
                    commanded_units = cur.fetchall()
                    if commanded_units:
                        # Commander details
                        scope_levels = list(set([row[1] for row in commanded_units]))
                        scope_level = ", ".join(scope_levels)
                        
                        sub_units_count = 0
                        employees_count = 0
                        
                        for c_unit_id, _ in commanded_units:
                            # Subordinate units count
                            cur.execute(
                                """
                                SELECT COUNT(DISTINCT descendant_id)
                                FROM core.organization_unit_closure
                                WHERE ancestor_id = %s AND depth > 0
                                """,
                                (c_unit_id,)
                            )
                            c_sub = cur.fetchone()
                            if c_sub:
                                sub_units_count += c_sub[0]

                            # Employees under responsibility
                            cur.execute(
                                """
                                SELECT COUNT(DISTINCT e.id)
                                FROM workforce.employees e
                                JOIN core.organization_unit_closure ouc ON ouc.descendant_id = e.org_unit_id
                                WHERE ouc.ancestor_id = %s AND e.deleted_at IS NULL
                                """,
                                (c_unit_id,)
                            )
                            c_emp = cur.fetchone()
                            if c_emp:
                                employees_count += c_emp[0]
                                
                        info["command_responsibilities"] = {
                            "scope_level": scope_level,
                            "subordinate_units_count": sub_units_count,
                            "employees_under_responsibility_count": employees_count
                        }

        except Exception as e:
            logger.error(f"Error fetching employee organization info: {e}", exc_info=True)

        return info

    def list_employees(
        self,
        tenant_id: str,
        operator_user_id: str
    ) -> List[Employee]:
        """Lists active employees. Automatically scopes entries the user is permitted to view, hiding commander from their own list."""
        all_emps = self._employee_repo.list_all()
        allowed_emps = []

        ctx = resolve_access_scope(operator_user_id, tenant_id)
        is_admin = (ctx.scope_type == ScopeType.GLOBAL) or (str(operator_user_id) == "admin")

        for emp in all_emps:
            emp_num = (emp.employee_number or "").upper()
            first = (emp.first_name or "")
            last = (emp.last_name or "")
            if emp_num == "ADMIN_SUPPORT" or "ADMIN" in emp_num or "תמיכה" in first or "תמיכה" in last:
                continue

            # If not admin, the commander/user must not see their own record in the workforce management list
            if not is_admin:
                if str(emp.user_id) == str(operator_user_id) or str(emp.id) == str(operator_user_id):
                    continue

            if can_view_employee(operator_user_id, tenant_id, emp.org_unit_id):
                allowed_emps.append(emp)

        return allowed_emps

    def _linked_user_id(self, emp: Employee) -> Optional[str]:
        """The employee's account: linked directly, or one whose username is the employee number."""
        if emp.user_id:
            return str(emp.user_id)
        from app.modules.security.repositories import UserRepository
        user = UserRepository().get_by_username(emp.employee_number) if emp.employee_number else None
        return str(user.id) if user else None

    def update_employee(
        self,
        employee_id: str,
        req: EmployeeUpdateRequest,
        tenant_id: str,
        operator_user_id: str
    ) -> Optional[Employee]:
        """Updates employee profile, logging history and transfers, checking parent organization unit managerships."""
        before_emp = self._employee_repo.get_by_id(employee_id)
        if not before_emp:
            return None

        # Access Scope Policy Validation: Check if manager can update employee's unit
        ctx = resolve_access_scope(operator_user_id, tenant_id)
        is_global_admin = (ctx.scope_type == ScopeType.GLOBAL.value or "admin" in str(operator_user_id).lower())
        if not is_global_admin:
            if not can_manage_unit(operator_user_id, tenant_id, before_emp.org_unit_id):
                raise AccessDeniedError(f"Access Denied: Lacks authority to modify employee in unit {before_emp.org_unit_id}.")

            # If transferring unit, check if manager has access on target unit as well
            if req.org_unit_id and req.org_unit_id != before_emp.org_unit_id:
                if not can_manage_unit(operator_user_id, tenant_id, req.org_unit_id):
                    raise AccessDeniedError(f"Access Denied: Lacks authority to transfer employee to unit {req.org_unit_id}.")

        # Update properties dynamically
        new_position = req.position if req.position is not None else before_emp.position
        if req.is_commander is not None:
            if req.is_commander and (not new_position or new_position in ["שוטר", "עובד"]):
                new_position = "מפקד"
            elif not req.is_commander and (new_position in ["מפקד", "קצין"]):
                new_position = "שוטר"

        # An account's access follows its unit and position, so changing those can give access too
        linked_user_id = self._linked_user_id(before_emp)
        target_unit_id = req.org_unit_id if req.org_unit_id is not None else before_emp.org_unit_id
        target_user_id = req.user_id if req.user_id is not None else before_emp.user_id
        access_changes = linked_user_id and (
            target_unit_id != before_emp.org_unit_id or new_position != before_emp.position)
        needs_account = bool(req.is_commander) and not linked_user_id and not target_user_id
        if needs_account or access_changes or target_user_id != before_emp.user_id:
            check_can_grant(operator_user_id, ["COMMANDER"], target_unit_id, new_position)
        account = None
        if needs_account:
            account = create_account(
                tenant_id=to_uuid(tenant_id), roles=["COMMANDER"],
                first_name=req.first_name or before_emp.first_name, last_name=req.last_name or before_emp.last_name,
                username=req.username or before_emp.employee_number,
                email=req.personal_email if req.personal_email is not None else before_emp.personal_email,
            )
            target_user_id = account["user_id"]

        updated_data = Employee(
            id=before_emp.id,
            tenant_id=before_emp.tenant_id,
            org_unit_id=req.org_unit_id if req.org_unit_id is not None else before_emp.org_unit_id,
            employee_number=req.employee_number if req.employee_number is not None else before_emp.employee_number,
            first_name=req.first_name if req.first_name is not None else before_emp.first_name,
            last_name=req.last_name if req.last_name is not None else before_emp.last_name,
            birthdate=req.birthdate if req.birthdate is not None else before_emp.birthdate,
            rank=req.rank if req.rank is not None else before_emp.rank,
            position=new_position,
            service_type=req.service_type if req.service_type is not None else before_emp.service_type,
            user_id=target_user_id,
            commander_id=req.commander_id if req.commander_id is not None else before_emp.commander_id,
            phone=req.phone if req.phone is not None else before_emp.phone,
            personal_email=req.personal_email if req.personal_email is not None else before_emp.personal_email,
            city=req.city if hasattr(req, 'city') and req.city is not None else before_emp.city,
            emergency_contact=req.emergency_contact if hasattr(req, 'emergency_contact') and req.emergency_contact is not None else before_emp.emergency_contact,
            status=req.status if req.status is not None else before_emp.status
        )

        try:
            after_emp = self._employee_repo.update(employee_id, updated_data, updated_by_user_id=operator_user_id)
        except Exception:
            if account:
                delete_account(account["user_id"])
            raise
        if not after_emp:
            if account:
                delete_account(account["user_id"])
            return None
        after_emp.new_account = account
        if account:
            self._audit_account(tenant_id, operator_user_id, employee_id, account, ["COMMANDER"])

        # Determine history change type: EMPLOYEE_TRANSFERRED or EMPLOYEE_UPDATED
        history_event = "EMPLOYEE_UPDATED"
        if before_emp.org_unit_id != after_emp.org_unit_id:
            history_event = "EMPLOYEE_TRANSFERRED"

        # Create Immutable change history
        history = EmployeeHistory(
            id=str(uuid.uuid4()),
            employee_id=employee_id,
            change_type=history_event,
            org_unit_id=after_emp.org_unit_id,
            commander_id=after_emp.commander_id,
            rank=after_emp.rank,
            position=after_emp.position,
            service_type=after_emp.service_type,
            status=after_emp.status,
            snapshot_json={
                "before": self._serialize_employee(before_emp),
                "after": self._serialize_employee(after_emp)
            },
            recorded_by=operator_user_id
        )
        self._history_repo.create(history)

        # Synchronize linked chat_messages sender names
        if after_emp.user_id or after_emp.id:
            try:
                with get_db_connection() as conn:
                    with conn.cursor() as cur:
                        cur.execute("""
                            UPDATE core.chat_messages
                            SET sender_first = %s, sender_last = %s
                            WHERE sender_id = %s OR sender_id = %s OR sender_id = %s;
                        """, (after_emp.first_name, after_emp.last_name, str(after_emp.user_id), str(after_emp.id), str(after_emp.employee_number)))
                        conn.commit()
            except Exception as e:
                logger.warning(f"Failed to sync chat_messages names on employee update: {e}")

        # Write Audit Log
        self._write_audit_log(
            tenant_id=tenant_id,
            user_id=operator_user_id,
            event_type="EMPLOYEE_UPDATED",
            action="UPDATE",
            record_id=employee_id,
            new_values=self._serialize_employee(after_emp),
            old_values=self._serialize_employee(before_emp)
        )

        # Synchronize linked security user profile & preferences & roles
        if after_emp.user_id or after_emp.employee_number:
            try:
                target_uid = str(after_emp.user_id) if after_emp.user_id else None
                from app.modules.security.repositories import UserRepository, UserPreferenceRepository
                user_repo = UserRepository()
                pref_repo = UserPreferenceRepository()
                
                if not target_uid and after_emp.employee_number:
                    u = user_repo.get_by_username(after_emp.employee_number)
                    if u:
                        target_uid = str(u.id)

                if target_uid:
                    u = user_repo.get_by_id(target_uid)
                    if u:
                        if after_emp.personal_email and after_emp.personal_email.strip().lower() != RESERVED_EMAIL:
                            u.email = after_emp.personal_email
                        user_repo.update(u.id, u)
                    
                    pref_updates = {
                        "first_name": after_emp.first_name,
                        "last_name": after_emp.last_name,
                        "phone_number": after_emp.phone,
                        "city": getattr(after_emp, "city", ""),
                        "emergency_contact": getattr(after_emp, "emergency_contact", ""),
                        "birth_date": getattr(after_emp, "birthdate", "")
                    }
                    if req.is_commander is not None:
                        pref_updates["is_commander"] = req.is_commander
                    if req.security_clearance is not None:
                        pref_updates["security_clearance"] = req.security_clearance
                    if req.police_license is not None:
                        pref_updates["police_license"] = req.police_license

                    pref_repo.upsert(target_uid, pref_updates)

                    # Update security.user_roles for COMMANDER
                    if req.is_commander is not None:
                        with get_db_connection() as conn:
                            with conn.cursor() as cur:
                                cur.execute("SELECT id FROM security.roles WHERE name = 'COMMANDER';")
                                cmd_row = cur.fetchone()
                                if cmd_row:
                                    cmd_role_id = cmd_row[0]
                                    if req.is_commander:
                                        cur.execute("""
                                            INSERT INTO security.user_roles (user_id, role_id)
                                            VALUES (%s, %s)
                                            ON CONFLICT DO NOTHING;
                                        """, (target_uid, cmd_role_id))
                                    else:
                                        cur.execute("""
                                            DELETE FROM security.user_roles
                                            WHERE user_id = %s AND role_id IN (
                                                SELECT id FROM security.roles
                                                WHERE name IN ('COMMANDER', 'DIVISION_COMMANDER')
                                            );
                                        """, (target_uid,))
                                conn.commit()
            except Exception as e:
                logger.warning(f"Notice: Failed to sync linked user profile/roles: {e}")

        return after_emp

    def delete_employee(
        self,
        employee_id: str,
        tenant_id: str,
        operator_user_id: str
    ) -> bool:
        """Deletes employee record (soft delete)."""
        before_emp = self._employee_repo.get_by_id(employee_id)
        if not before_emp:
            return False

        # Strict System Security Rule: Support Team user / Primary Admin cannot be deleted
        if is_protected_employee(before_emp):
            raise AccessDeniedError("משתמש 'צוות תמיכה' (אדמין ראשי) הינו משתמש מערכת מוגן ואינו ניתן למחיקה.")

        # Access Scope Policy Validation: Check if manager can manage unit
        if not can_manage_unit(operator_user_id, tenant_id, before_emp.org_unit_id):
            raise AccessDeniedError(f"Access Denied: Lacks authority to delete employee in unit {before_emp.org_unit_id}.")

        success = self._employee_repo.delete(employee_id, deleted_by_user_id=operator_user_id)
        if not success:
            return False

        # Create Immutable change history
        history = EmployeeHistory(
            id=str(uuid.uuid4()),
            employee_id=employee_id,
            change_type="EMPLOYEE_DELETED",
            org_unit_id=before_emp.org_unit_id,
            commander_id=before_emp.commander_id,
            rank=before_emp.rank,
            position=before_emp.position,
            service_type=before_emp.service_type,
            status="INACTIVE",
            snapshot_json={
                "before": self._serialize_employee(before_emp),
                "after": None
            },
            recorded_by=operator_user_id
        )
        self._history_repo.create(history)

        # Write Audit Log
        self._write_audit_log(
            tenant_id=tenant_id,
            user_id=operator_user_id,
            event_type="EMPLOYEE_DELETED",
            action="DELETE",
            record_id=employee_id,
            old_values=self._serialize_employee(before_emp)
        )

        return True

    def get_employee_timeline(self, employee_id: str, tenant_id: str, operator_user_id: str) -> List[dict]:
        """Queries and aggregates employee historical logs and unit transfers chronologically."""
        employee = self._employee_repo.get_by_id(employee_id)
        if not employee or employee.deleted_at is not None:
            raise ValueError("Employee profile not found.")

        if employee.tenant_id != tenant_id:
            raise AccessDeniedError("Tenant mismatch for employee profile.")

        # Scope checking
        if not can_view_employee(operator_user_id, tenant_id, employee.org_unit_id):
            raise AccessDeniedError("Access Denied: Lacks scope access to view this employee's history.")

        # Fetch history records
        query_history = """
            SELECT eh.id, eh.change_type, eh.org_unit_id, eh.commander_id, eh.rank, eh.position, eh.service_type, eh.status, eh.snapshot_json, eh.created_at, u.username
            FROM workforce.employee_history eh
            LEFT JOIN security.users u ON eh.recorded_by = u.id
            WHERE eh.employee_id = %s
            ORDER BY eh.created_at DESC;
        """
        # Fetch transfers records
        query_transfers = """
            SELECT et.id, et.from_unit_id, et.to_unit_id, et.reason, et.status, et.requested_at, et.completed_at, u_req.username, u_app.username
            FROM workforce.employee_transfers et
            LEFT JOIN security.users u_req ON et.requested_by = u_req.id
            LEFT JOIN security.users u_app ON et.approved_by = u_app.id
            WHERE et.employee_id = %s
            ORDER BY et.requested_at DESC;
        """

        timeline = []
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                # 1. Fetch history changes
                cur.execute(query_history, (employee_id,))
                history_rows = cur.fetchall()
                for r in history_rows:
                    org_name = ""
                    if r[2]:
                        cur.execute("SELECT name FROM core.organization_units WHERE id = %s", (r[2],))
                        unit_row = cur.fetchone()
                        if unit_row:
                            org_name = unit_row[0]

                    timeline.append({
                        "id": r[0],
                        "type": "HISTORY_CHANGE",
                        "change_type": r[1],
                        "org_unit_id": r[2],
                        "org_unit_name": org_name,
                        "rank": r[4],
                        "position": r[5],
                        "status": r[7],
                        "snapshot": r[8] if isinstance(r[8], dict) else json.loads(r[8]) if r[8] else {},
                        "timestamp": r[9].isoformat() if r[9] else None,
                        "operator": r[10] or "System"
                    })

                # 2. Fetch transfers
                cur.execute(query_transfers, (employee_id,))
                transfer_rows = cur.fetchall()
                for r in transfer_rows:
                    from_name = ""
                    to_name = ""
                    if r[1]:
                        cur.execute("SELECT name FROM core.organization_units WHERE id = %s", (r[1],))
                        unit_row = cur.fetchone()
                        from_name = unit_row[0] if unit_row else ""
                    if r[2]:
                        cur.execute("SELECT name FROM core.organization_units WHERE id = %s", (r[2],))
                        unit_row = cur.fetchone()
                        to_name = unit_row[0] if unit_row else ""

                    timeline.append({
                        "id": r[0],
                        "type": "TRANSFER",
                        "from_unit_name": from_name,
                        "to_unit_name": to_name,
                        "reason": r[3],
                        "status": r[4],
                        "timestamp": r[5].isoformat() if r[5] else None,
                        "completed_at": r[6].isoformat() if r[6] else None,
                        "requested_by": r[7] or "Unknown",
                        "approved_by": r[8]
                    })

        timeline.sort(key=lambda x: x["timestamp"] or "", reverse=True)
        return timeline
