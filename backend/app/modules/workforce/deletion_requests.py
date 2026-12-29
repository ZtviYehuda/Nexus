"""
Deleting an employee goes through the support team.

A commander asks to delete an employee in a unit they manage; the employee stays in place
until the support team approves. Approval soft-deletes the employee (same as a direct delete),
which removes them from every list. The commander is told the outcome by an internal message.
"""
import logging
from typing import Optional

import psycopg2

from app.core.authorization.exceptions import AccessDeniedError
from app.core.authorization.policies import can_manage_unit, can_view_employee
from app.core.errors import AppError, NotFoundError
from app.database.connection import get_db_connection
from app.modules.notifications import dispatch

logger = logging.getLogger("nexus.modules.workforce.deletion_requests")

SUPPORT_SENDER_ID = "691b0694-1c0f-49de-9213-1f4ed4ea2936"
MAX_REASON_LENGTH = 1000

_COLUMNS = "id, employee_id, requested_by, reason, status, decided_by, decision_note, decided_at, created_at"


def is_support_team(user_id, claims: Optional[dict]) -> bool:
    """A support team member acting as themselves (an impersonation session never counts)."""
    claims = claims or {}
    if not user_id or claims.get("is_impersonated"):
        return False
    if str(user_id) in ("admin", SUPPORT_SENDER_ID):
        return True
    from app.core.authorization.org_hierarchy import get_user_effective_scope
    try:
        return bool(get_user_effective_scope(user_id, claims=claims).get("is_admin"))
    except Exception as e:
        logger.warning(f"Could not resolve whether {user_id} is on the support team: {e}")
        return False


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else (str(value) if value else None)


def _row_to_dict(row) -> dict:
    return {
        "id": str(row[0]),
        "employee_id": str(row[1]),
        "requested_by": str(row[2]),
        "reason": row[3] or "",
        "status": row[4],
        "decided_by": row[5],
        "decision_note": row[6] or "",
        "decided_at": _iso(row[7]),
        "created_at": _iso(row[8]),
    }


def _employee_name(emp) -> str:
    return f"{getattr(emp, 'first_name', '') or ''} {getattr(emp, 'last_name', '') or ''}".strip() or "השוטר"


def _active_employee(employee_repo, employee_id: str):
    emp = employee_repo.get_by_id(employee_id)
    if not emp or getattr(emp, "deleted_at", None) is not None:
        raise NotFoundError("השוטר לא נמצא או שכבר נמחק")
    return emp


def create_request(employee_repo, employee_id: str, tenant_id: str, user_id: str, reason: str = "") -> dict:
    """Opens a deletion request for an employee in a unit the commander manages."""
    from app.modules.workforce.services import is_protected_employee

    emp = _active_employee(employee_repo, employee_id)
    if is_protected_employee(emp):
        raise AccessDeniedError("משתמש 'צוות תמיכה' (אדמין ראשי) הינו משתמש מערכת מוגן ואינו ניתן למחיקה.")
    if getattr(emp, "user_id", None) and str(emp.user_id) == str(user_id):
        raise AppError("לא ניתן לבקש למחוק את המשתמש שלך", status_code=400, error_code="SELF_DELETE")
    if not can_manage_unit(user_id, tenant_id, emp.org_unit_id):
        raise AccessDeniedError("אין לך הרשאה למחוק שוטר ביחידה זו")

    reason = (reason or "").strip()[:MAX_REASON_LENGTH]
    already_requested = AppError(
        "כבר נשלחה בקשה למחיקת השוטר והיא ממתינה לאישור צוות התמיכה",
        status_code=409, error_code="ALREADY_REQUESTED",
    )
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT 1 FROM support.employee_deletion_requests WHERE employee_id = %s AND status = 'PENDING';",
                (str(employee_id),),
            )
            pending = cur.fetchone()
    if pending:
        raise already_requested
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query -- only the fixed column list / WHERE string is interpolated; values are bound parameters
                cur.execute(
                    f"""INSERT INTO support.employee_deletion_requests (tenant_id, employee_id, requested_by, reason)
                        VALUES (%s, %s, %s, %s) RETURNING {_COLUMNS};""",
                    (str(tenant_id or ""), str(employee_id), str(user_id), reason),
                )
                row = cur.fetchone()
            conn.commit()
    except psycopg2.errors.UniqueViolation:
        # Two requests at the same moment: the index lets only one through
        raise already_requested
    dispatch.notify(
        dispatch.admin_user_ids(), title="בקשת מחיקה ממתינה לאישור",
        body=f"התקבלה בקשה למחוק את {_employee_name(emp)}",
        url="/support-workspace/tickets", kind="DELETION_REQUESTED", severity="WARNING", exclude=[user_id],
    )
    return _row_to_dict(row)


def get_pending(employee_repo, employee_id: str, tenant_id: str, user_id: str) -> Optional[dict]:
    """The open request for an employee, if there is one."""
    emp = _active_employee(employee_repo, employee_id)
    if not can_view_employee(user_id, tenant_id, emp.org_unit_id):
        raise AccessDeniedError("אין לך הרשאה לצפות בשוטר זה")
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query -- only the fixed column list / WHERE string is interpolated; values are bound parameters
            cur.execute(
                f"""SELECT {_COLUMNS} FROM support.employee_deletion_requests
                    WHERE employee_id = %s AND status = 'PENDING';""",
                (str(employee_id),),
            )
            row = cur.fetchone()
    return _row_to_dict(row) if row else None


def cancel_request(employee_repo, employee_id: str, tenant_id: str, user_id: str) -> bool:
    """Withdraws the open request. Anyone who may manage the employee's unit may withdraw it."""
    emp = _active_employee(employee_repo, employee_id)
    if not can_manage_unit(user_id, tenant_id, emp.org_unit_id):
        raise AccessDeniedError("אין לך הרשאה לבטל את הבקשה")
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """UPDATE support.employee_deletion_requests
                   SET status = 'CANCELLED', decided_by = %s, decided_at = NOW()
                   WHERE employee_id = %s AND status = 'PENDING';""",
                (str(user_id), str(employee_id)),
            )
            changed = cur.rowcount > 0
        conn.commit()
    return changed


def list_requests(status: Optional[str] = "PENDING") -> list:
    """Requests for the support team, newest first, with the employee's and the requester's names."""
    where, params = "", ()
    if status and status.upper() != "ALL":
        where, params = "WHERE r.status = %s", (status.upper(),)
    query = f"""
        SELECT r.id, r.employee_id, r.requested_by, r.reason, r.status, r.decided_by, r.decision_note,
               r.decided_at, r.created_at,
               e.first_name, e.last_name, e.employee_number, e.rank, e.position,
               ou.name AS unit_name, e.deleted_at,
               COALESCE(NULLIF(TRIM(CONCAT(re.first_name, ' ', re.last_name)), ''), ru.username, 'מפקד') AS requester_name
        FROM support.employee_deletion_requests r
        LEFT JOIN workforce.employees e ON e.id = r.employee_id
        LEFT JOIN core.organization_units ou ON ou.id = e.org_unit_id
        LEFT JOIN security.users ru ON ru.id::text = r.requested_by
        LEFT JOIN workforce.employees re ON re.user_id = ru.id AND re.deleted_at IS NULL
        {where}
        ORDER BY r.created_at DESC
        LIMIT 200;
    """
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query -- only the fixed column list / WHERE string is interpolated; values are bound parameters
            cur.execute(query, params)
            rows = cur.fetchall()
    result = []
    for r in rows:
        item = _row_to_dict(r)
        item.update({
            "employee_name": f"{r[9] or ''} {r[10] or ''}".strip(),
            "employee_number": r[11] or "",
            "employee_rank": r[12] or "",
            "employee_position": r[13] or "",
            "unit_name": r[14] or "",
            "employee_deleted": r[15] is not None,
            "requester_name": r[16] or "מפקד",
        })
        result.append(item)
    return result


def pending_count() -> int:
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) FROM support.employee_deletion_requests WHERE status = 'PENDING';")
            return int(cur.fetchone()[0])


def _close(request_id: str, status: str, decided_by: str, note: str):
    """Marks an open request decided; returns (employee_id, tenant_id, requested_by) or None if it was not open."""
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """UPDATE support.employee_deletion_requests
                   SET status = %s, decided_by = %s, decision_note = %s, decided_at = NOW()
                   WHERE id = %s AND status = 'PENDING'
                   RETURNING employee_id, tenant_id, requested_by;""",
                (status, str(decided_by), note, str(request_id)),
            )
            row = cur.fetchone()
        conn.commit()
    return row


def _reopen(request_id: str) -> None:
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """UPDATE support.employee_deletion_requests
                   SET status = 'PENDING', decided_by = NULL, decision_note = NULL, decided_at = NULL
                   WHERE id = %s;""",
                (str(request_id),),
            )
        conn.commit()


def _notify(recipient_id: str, title: str, body: str) -> None:
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """INSERT INTO core.chat_messages (tenant_id, sender_id, sender_first, sender_last,
                                                       recipient_id, title, description, created_at)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, NOW()) RETURNING id;""",
                    ("default-tenant", SUPPORT_SENDER_ID, "צוות", "תמיכה", str(recipient_id), title, body),
                )
                message_id = cur.fetchone()[0]
            conn.commit()
        dispatch.push([recipient_id], title=title, body=body,
                      url="/messaging?tab=messages", tag=f"msg-{message_id}")
    except Exception as e:
        logger.warning(f"Could not tell {recipient_id} about the deletion decision: {e}")


def _status_error(request_id: str) -> AppError:
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT status FROM support.employee_deletion_requests WHERE id = %s;", (str(request_id),))
            row = cur.fetchone()
    if not row:
        return NotFoundError("הבקשה לא נמצאה")
    return AppError("הבקשה כבר טופלה", status_code=409, error_code="ALREADY_DECIDED")


def approve(workforce_service, employee_repo, request_id: str, support_user_id: str, note: str = "") -> dict:
    """Deletes the employee and closes the request. If deleting fails the request stays open."""
    note = (note or "").strip()[:MAX_REASON_LENGTH]
    emp_before = None
    closed = _close(request_id, "APPROVED", support_user_id, note)
    if not closed:
        raise _status_error(request_id)
    employee_id, tenant_id, requested_by = closed
    try:
        emp_before = employee_repo.get_by_id(str(employee_id))
        if emp_before is not None and getattr(emp_before, "deleted_at", None) is None:
            workforce_service.delete_employee(str(employee_id), tenant_id, support_user_id)
    except Exception:
        _reopen(request_id)
        raise

    name = _employee_name(emp_before)
    _notify(
        requested_by,
        f"בקשת המחיקה אושרה: {name}",
        f"צוות התמיכה אישר את בקשתך. {name} נמחק/ה מהמערכת ומהרשימות שלך." + (f"\nהערת צוות התמיכה: {note}" if note else ""),
    )
    return {"id": str(request_id), "employee_id": str(employee_id), "status": "APPROVED"}


def reject(employee_repo, request_id: str, support_user_id: str, note: str = "") -> dict:
    """Closes the request without deleting anyone."""
    note = (note or "").strip()[:MAX_REASON_LENGTH]
    closed = _close(request_id, "REJECTED", support_user_id, note)
    if not closed:
        raise _status_error(request_id)
    employee_id, _tenant_id, requested_by = closed
    name = _employee_name(employee_repo.get_by_id(str(employee_id)))
    _notify(
        requested_by,
        f"בקשת המחיקה נדחתה: {name}",
        f"צוות התמיכה דחה את בקשתך למחוק את {name}." + (f"\nהסבר: {note}" if note else ""),
    )
    return {"id": str(request_id), "employee_id": str(employee_id), "status": "REJECTED"}
