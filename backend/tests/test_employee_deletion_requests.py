"""A commander asks to delete an employee; only the support team's approval deletes them."""
import json
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import psycopg2
import pytest
from flask_jwt_extended import create_access_token

from app.core.authorization.exceptions import AccessDeniedError
from app.core.errors import AppError, NotFoundError
from app.modules.workforce import deletion_requests as dr

EMPLOYEE_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
COMMANDER = "cccccccc-cccc-cccc-cccc-cccccccccccc"
REQUEST_ID = "dddddddd-dddd-dddd-dddd-dddddddddddd"
UNIT = "00000000-0000-0000-0000-000000003006"


def employee(**overrides):
    values = dict(id=EMPLOYEE_ID, user_id=None, org_unit_id=UNIT, first_name="דנה", last_name="לוי",
                  employee_number="12345", deleted_at=None)
    values.update(overrides)
    return SimpleNamespace(**values)


class FakeDb:
    """Stands in for get_db_connection; each cursor returns the next prepared fetchone() result."""

    def __init__(self, *results, rowcount=1, error=None, error_on=None):
        self.results = list(results)
        self.rowcount = rowcount
        self.error = error
        self.error_on = error_on  # raise only for the query that starts with this
        self.queries = []

    @contextmanager
    def __call__(self):
        cur = MagicMock()
        cur.rowcount = self.rowcount

        def execute(sql, params=None):
            sql = " ".join(sql.split())
            self.queries.append((sql, params))
            if self.error and (self.error_on is None or sql.startswith(self.error_on)):
                raise self.error

        cur.execute.side_effect = execute
        cur.fetchone.side_effect = lambda: self.results.pop(0) if self.results else None
        conn = MagicMock()
        conn.cursor.return_value.__enter__.return_value = cur
        yield conn


def request_row(status="PENDING"):
    return (REQUEST_ID, EMPLOYEE_ID, COMMANDER, "עבר יחידה", status, None, None, None, None)


@pytest.fixture
def repo():
    r = MagicMock()
    r.get_by_id.return_value = employee()
    return r


# ── Opening a request ─────────────────────────────────────────────────────────

def test_commander_opens_request(repo):
    db = FakeDb(None, request_row())
    with patch.object(dr, "get_db_connection", db), patch.object(dr, "can_manage_unit", return_value=True):
        created = dr.create_request(repo, EMPLOYEE_ID, "tenant", COMMANDER, "  עבר יחידה  ")
    assert created["status"] == "PENDING" and created["employee_id"] == EMPLOYEE_ID
    sql, params = db.queries[1]
    assert sql.startswith("INSERT INTO support.employee_deletion_requests")
    assert params == ("tenant", EMPLOYEE_ID, COMMANDER, "עבר יחידה")
    repo.delete.assert_not_called()


def test_second_request_for_same_employee_is_refused(repo):
    db = FakeDb((1,))
    with patch.object(dr, "get_db_connection", db), patch.object(dr, "can_manage_unit", return_value=True):
        with pytest.raises(AppError) as err:
            dr.create_request(repo, EMPLOYEE_ID, "tenant", COMMANDER)
    assert err.value.status_code == 409
    assert not any(q.startswith("INSERT") for q, _ in db.queries)


def test_two_requests_at_the_same_moment(repo):
    db = FakeDb(None, error=psycopg2.errors.UniqueViolation(), error_on="INSERT")
    with patch.object(dr, "get_db_connection", db), patch.object(dr, "can_manage_unit", return_value=True):
        with pytest.raises(AppError) as err:
            dr.create_request(repo, EMPLOYEE_ID, "tenant", COMMANDER)
    assert err.value.status_code == 409


def test_commander_outside_the_unit_cannot_ask(repo):
    with patch.object(dr, "get_db_connection", FakeDb()), patch.object(dr, "can_manage_unit", return_value=False):
        with pytest.raises(AccessDeniedError):
            dr.create_request(repo, EMPLOYEE_ID, "tenant", COMMANDER)


def test_cannot_ask_to_delete_yourself(repo):
    repo.get_by_id.return_value = employee(user_id=COMMANDER)
    with patch.object(dr, "can_manage_unit", return_value=True):
        with pytest.raises(AppError) as err:
            dr.create_request(repo, EMPLOYEE_ID, "tenant", COMMANDER)
    assert err.value.error_code == "SELF_DELETE"


def test_support_user_cannot_be_requested(repo):
    repo.get_by_id.return_value = employee(employee_number="ADMIN")
    with patch.object(dr, "can_manage_unit", return_value=True):
        with pytest.raises(AccessDeniedError):
            dr.create_request(repo, EMPLOYEE_ID, "tenant", COMMANDER)


def test_deleted_employee_cannot_be_requested(repo):
    repo.get_by_id.return_value = employee(deleted_at="2026-01-01")
    with pytest.raises(NotFoundError):
        dr.create_request(repo, EMPLOYEE_ID, "tenant", COMMANDER)


# ── Support team decisions ────────────────────────────────────────────────────

def test_approval_deletes_and_tells_the_commander(repo):
    db = FakeDb((EMPLOYEE_ID, "tenant", COMMANDER))
    service = MagicMock()
    with patch.object(dr, "get_db_connection", db):
        result = dr.approve(service, repo, REQUEST_ID, "support-user", "אושר")
    assert result["status"] == "APPROVED"
    service.delete_employee.assert_called_once_with(EMPLOYEE_ID, "tenant", "support-user")
    sqls = [q for q, _ in db.queries]
    assert "SET status = %s" in sqls[0] and "status = 'PENDING'" in sqls[0]
    message = db.queries[-1]
    assert message[0].startswith("INSERT INTO core.chat_messages")
    assert message[1][4] == COMMANDER and "אושרה" in message[1][5]


def test_failed_delete_leaves_request_open(repo):
    db = FakeDb((EMPLOYEE_ID, "tenant", COMMANDER))
    service = MagicMock()
    service.delete_employee.side_effect = RuntimeError("db down")
    with patch.object(dr, "get_db_connection", db):
        with pytest.raises(RuntimeError):
            dr.approve(service, repo, REQUEST_ID, "support-user")
    assert "SET status = 'PENDING'" in db.queries[-1][0]


def test_decided_request_cannot_be_decided_again(repo):
    db = FakeDb(None, ("APPROVED",))
    service = MagicMock()
    with patch.object(dr, "get_db_connection", db):
        with pytest.raises(AppError) as err:
            dr.approve(service, repo, REQUEST_ID, "support-user")
    assert err.value.status_code == 409
    service.delete_employee.assert_not_called()


def test_rejection_keeps_employee(repo):
    db = FakeDb((EMPLOYEE_ID, "tenant", COMMANDER))
    with patch.object(dr, "get_db_connection", db):
        result = dr.reject(repo, REQUEST_ID, "support-user", "השוטר עדיין ביחידה")
    assert result["status"] == "REJECTED"
    repo.delete.assert_not_called()
    assert db.queries[0][1][0] == "REJECTED"
    assert "נדחתה" in db.queries[-1][1][5]


# ── Who may do what over HTTP ─────────────────────────────────────────────────

def auth(app, user_id=COMMANDER, **claims):
    with app.app_context():
        token = create_access_token(identity=user_id, additional_claims={"tenant_id": "tenant", **claims})
    return {"Authorization": f"Bearer {token}"}


def test_commander_cannot_delete_directly(client, app, effective_scope):
    effective_scope([UNIT])
    with patch("app.modules.workforce.routes.workforce_service") as service:
        res = client.delete(f"/api/employees/{EMPLOYEE_ID}", headers=auth(app))
    assert res.status_code == 403
    assert json.loads(res.data)["error"]["code"] == "APPROVAL_REQUIRED"
    service.delete_employee.assert_not_called()


def test_impersonation_session_cannot_delete_directly(client, app, effective_scope):
    effective_scope(is_admin=True)
    with patch("app.modules.workforce.routes.workforce_service") as service:
        res = client.delete(f"/api/employees/{EMPLOYEE_ID}", headers=auth(app, is_impersonated=True))
    assert res.status_code == 403
    service.delete_employee.assert_not_called()


def test_support_team_can_still_delete_directly(client, app, effective_scope):
    effective_scope(is_admin=True)
    with patch("app.modules.workforce.routes.workforce_service") as service:
        service.delete_employee.return_value = True
        res = client.delete(f"/api/employees/{EMPLOYEE_ID}", headers=auth(app))
    assert res.status_code == 200
    service.delete_employee.assert_called_once()


@pytest.mark.parametrize("method,path", [
    ("get", "/api/support/deletion-requests"),
    ("post", f"/api/support/deletion-requests/{REQUEST_ID}/approve"),
    ("post", f"/api/support/deletion-requests/{REQUEST_ID}/reject"),
])
def test_commander_cannot_decide(client, app, effective_scope, method, path):
    effective_scope([UNIT])
    with patch.object(dr, "approve") as approve, patch.object(dr, "reject") as reject:
        res = getattr(client, method)(path, headers=auth(app), json={})
    assert res.status_code == 403
    approve.assert_not_called()
    reject.assert_not_called()


def test_support_team_approves_over_http(client, app, effective_scope):
    effective_scope(is_admin=True)
    with patch.object(dr, "approve", return_value={"id": REQUEST_ID, "employee_id": EMPLOYEE_ID, "status": "APPROVED"}) as approve, \
         patch("app.modules.support.routes._audit_support_action"):
        res = client.post(f"/api/support/deletion-requests/{REQUEST_ID}/approve", headers=auth(app), json={"note": "ok"})
    assert res.status_code == 200
    assert approve.call_args.args[2:] == (REQUEST_ID, COMMANDER, "ok")
