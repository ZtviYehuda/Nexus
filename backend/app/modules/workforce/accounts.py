"""Login accounts for employees who receive a command or administration role."""
import json
import logging
import re
import uuid
from typing import List, Optional

from app.core.authorization.exceptions import AccessDeniedError
from app.core.authorization.org_hierarchy import command_unit, get_org_hierarchy_map, get_user_effective_scope
from app.core.errors import AppError
from app.database.connection import get_db_connection

logger = logging.getLogger("matzevet.modules.workforce.accounts")

ROLE_DESCRIPTIONS = {
    "ADMIN": "System Administrator",
    "DIVISION_COMMANDER": "Commander of all departments",
    "COMMANDER": "Unit commander",
}
# The system recognises its main administrator by these, so nobody else may receive them
RESERVED_USERNAME = "admin"
RESERVED_EMAIL = "admin@matzevet.gov.il"


def requested_roles(req) -> List[str]:
    """Roles asked for in the employee form; empty for an employee who does not log in."""
    if getattr(req, "is_admin", False):
        return ["ADMIN"]
    if getattr(req, "is_division_commander", False):
        return ["DIVISION_COMMANDER", "COMMANDER"]
    return ["COMMANDER"] if req.is_commander else []


def check_can_grant(operator_user_id: str, roles: List[str], org_unit_id: str, position: Optional[str]) -> None:
    """A commander may only give access to units they command themselves; only an administrator gives more."""
    scope = get_user_effective_scope(operator_user_id)
    if scope.get("is_admin") or scope.get("level") == "global":
        return
    if not {"ADMIN", "DIVISION_COMMANDER"} & set(roles):
        if scope.get("level") == "division":
            return
        hierarchy = get_org_hierarchy_map().get(str(org_unit_id)) or {}
        level, _ = command_unit(hierarchy, position)
        # Commanding a unit also covers everything below it
        levels = ["department", "section", "team"]
        for covering in levels[:levels.index(level) + 1] if level else []:
            commanded = scope.get(f"commands_{covering}_id")
            if commanded and str(commanded) == str(hierarchy.get(f"{covering}_id")):
                return
    raise AccessDeniedError("אין לך הרשאה למנות מפקד ביחידה זו")


def create_account(
    *, tenant_id: str, roles: List[str], first_name: str, last_name: str,
    username: Optional[str], email: Optional[str],
) -> dict:
    """Creates the account and returns its id, username and one-time password (which is not stored)."""
    import bcrypt
    from psycopg2 import errors
    from app.modules.security.services import generate_temporary_password

    email = (email or "").strip()
    if email.lower() == RESERVED_EMAIL:
        raise AppError("לא ניתן להשתמש בכתובת הדוא\"ל הזו", 409, "EMAIL_TAKEN")

    user_id, password = str(uuid.uuid4()), generate_temporary_password()
    password_hash = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    preferences = {"must_change_password": True, "first_name": first_name, "last_name": last_name}

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            if email:
                cur.execute("SELECT 1 FROM security.users WHERE LOWER(email) = LOWER(%s);", (email,))
                if cur.fetchone():
                    raise AppError("כתובת הדוא\"ל כבר משויכת לחשבון אחר", 409, "EMAIL_TAKEN")
            username = _free_username(cur, username)
            try:
                cur.execute(
                    """INSERT INTO security.users (id, tenant_id, username, email, password_hash, is_active)
                       VALUES (%s, %s, %s, %s, %s, TRUE);""",
                    (user_id, tenant_id, username, email or f"{username}@system.local", password_hash),
                )
            except errors.UniqueViolation:
                raise AppError("שם המשתמש נתפס כרגע, יש לנסות שוב", 409, "USERNAME_TAKEN")
            for role in roles:
                cur.execute(
                    """INSERT INTO security.roles (id, tenant_id, name, description) VALUES (%s, %s, %s, %s)
                       ON CONFLICT (tenant_id, name) DO NOTHING;""",
                    (str(uuid.uuid4()), tenant_id, role, ROLE_DESCRIPTIONS[role]),
                )
                cur.execute(
                    """INSERT INTO security.user_roles (user_id, role_id)
                       SELECT %s, id FROM security.roles WHERE tenant_id = %s AND name = %s;""",
                    (user_id, tenant_id, role),
                )
            cur.execute(
                "INSERT INTO security.user_preferences (user_id, display_preferences) VALUES (%s, %s::jsonb);",
                (user_id, json.dumps(preferences)),
            )
        conn.commit()
    return {"user_id": user_id, "username": username, "temporary_password": password}


def delete_account(user_id: str) -> None:
    """Removes an account whose employee could not be saved."""
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM security.user_preferences WHERE user_id = %s;", (user_id,))
                cur.execute("DELETE FROM security.users WHERE id = %s;", (user_id,))
            conn.commit()
    except Exception as e:
        logger.error(f"Could not remove unused account {user_id}: {e}")


def _free_username(cur, wanted: Optional[str]) -> str:
    """The wanted name, or the same name with a number when somebody already has it."""
    base = re.sub(r"[^a-z0-9._-]", "", (wanted or "").lower())[:40] or "user"
    cur.execute(
        """SELECT LOWER(username) FROM security.users WHERE LOWER(username) LIKE %s
           UNION SELECT LOWER(employee_number) FROM workforce.employees WHERE LOWER(employee_number) LIKE %s;""",
        (base + "%", base + "%"),
    )
    taken = {row[0] for row in cur.fetchall()} | {RESERVED_USERNAME}
    name, number = base, 2
    while name in taken:
        name, number = f"{base}{number}", number + 1
    return name
