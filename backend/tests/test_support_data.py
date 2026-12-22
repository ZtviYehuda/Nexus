"""Support workspace numbers come from the tables that actually hold them."""
from contextlib import contextmanager
from unittest.mock import MagicMock, patch

from flask_jwt_extended import create_access_token

from app.modules.support import routes as support_routes


def auth(app):
    with app.app_context():
        token = create_access_token(identity="support-user", additional_claims={"is_admin": True})
    return {"Authorization": f"Bearer {token}"}


def fake_db(rows_for):
    """get_db_connection stand-in; rows_for(sql) returns the rows for each query."""
    executed = []
    cur = MagicMock()

    def execute(sql, params=None):
        executed.append((sql, params))
        rows = rows_for(sql)
        cur.fetchall.return_value = rows
        cur.fetchone.return_value = rows[0] if rows else None

    cur.execute.side_effect = execute

    @contextmanager
    def conn():
        c = MagicMock()
        c.cursor.return_value.__enter__.return_value = cur
        yield c

    return conn, executed


def test_dashboard_counts_failed_logins_from_login_history(app, client):
    def rows_for(sql):
        if "user_login_history" in sql:
            return [(4,)]
        if "user_sessions" in sql:
            return [(2,)]
        if "support.incidents" in sql and "COUNT" in sql:
            return [(0,)]
        return [(0,)] if "COUNT" in sql else []

    conn, executed = fake_db(rows_for)
    with patch.object(support_routes, "get_db_connection", conn), \
         patch.object(support_routes.DatabaseConnectionManager, "check_health", return_value=True):
        res = client.get("/api/support/dashboard", headers=auth(app))

    assert res.status_code == 200
    data = res.get_json()["data"]
    assert data["failed_logins_24h"] == 4
    assert data["active_sessions_count"] == 2
    sql = " ".join(q for q, _ in executed)
    assert "is_successful = FALSE" in sql
    assert "revoked_at IS NULL" in sql
    assert "action ILIKE '%FAILED%'" not in sql


def test_activity_applies_filters_and_returns_total(app, client):
    import datetime

    row = ("id-1", "LOGIN_FAILED", "LOGIN", "security.user_login_history", None, "10.0.0.1",
           datetime.datetime(2026, 12, 22, 10, 0), "ghost", None, "WARNING", {"failure_reason": "x"}, 37)
    conn, executed = fake_db(lambda sql: [row])
    with patch.object(support_routes, "get_db_connection", conn):
        res = client.get("/api/support/activity?severity=warning&search=gho&event_type=LOGIN&limit=10&offset=20",
                         headers=auth(app))

    assert res.status_code == 200
    body = res.get_json()
    assert body["total"] == 37
    assert body["activity"][0]["action"] == "LOGIN_FAILED"
    assert body["activity"][0]["severity"] == "WARNING"
    sql, params = executed[0]
    assert "security.user_login_history" in sql and "audit.audit_logs" in sql
    assert "WARNING" in params and "LOGIN" in params and "%gho%" in params
    assert params[-2:] == (10, 20)


def test_activity_rejects_non_numeric_paging(app, client):
    res = client.get("/api/support/activity?limit=abc", headers=auth(app))
    assert res.status_code == 400


def test_users_filter_accepts_is_active(app, client):
    conn, executed = fake_db(lambda sql: [(0,)] if "COUNT" in sql else [])
    with patch.object(support_routes, "get_db_connection", conn):
        res = client.get("/api/support/users?is_active=false", headers=auth(app))

    assert res.status_code == 200
    assert "u.is_active = FALSE" in executed[0][0]
