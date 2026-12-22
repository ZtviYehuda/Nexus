"""Failed logins with an unknown username must be recorded and shown as unidentified."""
import datetime
from unittest.mock import MagicMock, patch

import pytest

from app.modules.audit.routes import _fetch_audit_logs
from app.modules.security import routes as security_routes


def test_unknown_username_login_is_recorded(client):
    repo = MagicMock()
    repo.count_failed_attempts.return_value = 0
    users = MagicMock()
    users.get_by_username_and_tenant.return_value = None
    users.get_by_email_and_tenant.return_value = None
    users.get_by_username.return_value = None

    with patch.object(security_routes, "user_repo", users), \
         patch.object(security_routes.security_service, "_login_history_repo", repo), \
         patch.object(security_routes.security_service, "resolve_tenant", return_value=None):
        response = client.post("/api/security/login", json={"username": "ghost", "password": "x"})

    assert response.status_code == 401
    history = repo.create.call_args[0][0]
    assert history.user_id is None
    assert history.is_successful is False
    assert history.failure_reason == "User not found: ghost"


def _cursor_with_login_row(mock_get_conn, executed):
    cur = MagicMock()
    mock_get_conn.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value = cur
    row = ("h1", None, "10.0.0.1", "agent", False, "User not found", datetime.datetime(2026, 1, 1), None)

    def execute(query, params=None):
        query % tuple("x" for _ in params)  # psycopg2-style: unescaped % signs raise here
        executed.append(query)

    cur.execute.side_effect = execute
    cur.fetchall.side_effect = lambda: [row] if "user_login_history" in executed[-1] else []


def test_unknown_user_attempt_is_not_attributed_to_admin():
    with patch("app.modules.audit.routes.get_db_connection") as conn:
        _cursor_with_login_row(conn, [])
        logs = _fetch_audit_logs()
    assert logs[0]["user_name"] == "משתמש לא מזוהה"
    assert logs[0]["action_type"] == "FAILED_LOGIN"


def test_suspicious_view_includes_failed_logins():
    with patch("app.modules.audit.routes.get_db_connection") as conn:
        _cursor_with_login_row(conn, [])
        logs = _fetch_audit_logs(suspicious_only=True)
    assert [log["action_type"] for log in logs] == ["FAILED_LOGIN"]


def test_logins_are_merged_even_when_audit_log_fills_the_limit():
    """Newest sign-ins must appear although audit_logs alone already has `limit` rows."""
    audit_row = ("a{}", "UPDATE", "X", "t", None, "ip", "ua", datetime.datetime(2025, 1, 1), "u", None, None, None, "INFO")
    login_row = ("h1", None, "ip", "ua", True, None, datetime.datetime(2026, 1, 1), "admin")
    executed = []
    with patch("app.modules.audit.routes.get_db_connection") as conn:
        _cursor_with_login_row(conn, executed)
        cur = conn.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value
        cur.fetchall.side_effect = lambda: (
            [login_row] if "user_login_history" in executed[-1] else [audit_row] * 5
        )
        logs = _fetch_audit_logs(limit=5)
    assert len(logs) == 5
    assert logs[0]["action_type"] == "LOGIN"


@pytest.mark.parametrize("password", ["123456", "654321"])
def test_admin_has_no_hardcoded_password(client, password):
    service = security_routes.security_service
    admin = MagicMock(id="admin-id", username="admin", is_active=True, locked_until=None,
                      password_hash=service.hash_password("a-real-secret"))
    users = MagicMock()
    users.get_by_username_and_tenant.return_value = admin

    with patch.object(security_routes, "user_repo", users), \
         patch.object(service, "is_rate_limited", return_value=False), \
         patch.object(service, "resolve_tenant", return_value=None), \
         patch.object(service, "increment_failed_attempts"), \
         patch.object(service, "log_login_attempt"):
        response = client.post("/api/security/login", json={"username": "admin", "password": password})

    assert response.status_code == 401
