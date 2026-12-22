"""Status ids on the dashboard are stable, so clicking a status can be sent back as a filter."""
from datetime import date
from unittest.mock import MagicMock, patch

import pytest
from flask_jwt_extended import create_access_token

from app import create_app
from app.modules.workforce import routes

OFFICE, SICK = "s-office", "s-sick"


class Cursor:
    """Serves the employee, schedule and status queries of the dashboard endpoints."""

    schedule = [("e1", SICK, ""), ("e2", OFFICE, ""), ("e3", OFFICE, "")]

    def __enter__(self): return self
    def __exit__(self, *_): return False

    def execute(self, sql, params=None):
        self.sql = sql

    def fetchall(self):
        if "FROM workforce.employees" in self.sql:
            ids = ["e1", "e2", "e3"]
            if "employee_number" in self.sql:
                return [(i, i, "א", "ב", "1001", None, None, None, "", "", "קבע", "ACTIVE", None, None, None, None) for i in ids]
            return [(i, "1001", "ACTIVE", None, None, None, "קבע") for i in ids]
        if "employee_daily_schedule" in self.sql:
            return self.schedule
        if "schedule_statuses" in self.sql:
            rows = [(OFFICE, "AVAILABLE", "משרד", "AVAILABLE", "#1"), (SICK, "SICK", "מחלה", "SICK", "#2")]
            return rows if "color" in self.sql else [r[:3] for r in rows]
        return []


@pytest.fixture
def get():
    app = create_app()
    conn = MagicMock()
    conn.cursor.side_effect = Cursor
    db = MagicMock()
    db.return_value.__enter__.return_value = conn
    db.return_value.__exit__.return_value = False
    scope = {"allowed_dept_ids": None, "allowed_sect_ids": None, "allowed_team_ids": None}
    with app.app_context():
        token = create_access_token("u1")
    with patch.object(routes, "get_db_connection", db), \
         patch.object(routes, "get_user_effective_scope", return_value=scope), \
         patch.object(routes, "get_org_hierarchy_map", return_value={"1001": {"dept_id": "1", "sect_id": "101", "team_id": "1001"}}):
        client = app.test_client()
        yield lambda path, **q: client.get(
            path, query_string={"date": date.today().isoformat(), **q}, headers={"Authorization": f"Bearer {token}"}
        ).get_json()


def ids(body):
    return {s["status_name"]: s["status_id"] for s in body["stats"]}


def test_filtering_by_a_returned_status_id_finds_its_employees(get):
    everyone = get("/api/attendance/stats")
    assert everyone["total"] == 3
    office = get("/api/attendance/stats", status_id=ids(everyone)["משרד"])
    assert office["total"] == 2
    assert ids(office) == {"משרד": ids(everyone)["משרד"]}  # same id in a different response


def test_comparison_uses_the_same_status_ids(get):
    sick = ids(get("/api/attendance/stats"))["מחלה"]
    body = get("/api/attendance/stats/comparison", status_id=sick)
    departments = body["all_levels"]["departments"] if isinstance(body, dict) else body
    assert sum(d["total_count"] for d in departments) == 1


def test_employee_without_a_report_is_not_counted_as_present(get, monkeypatch):
    monkeypatch.setattr(Cursor, "schedule", [("e1", SICK, ""), ("e2", OFFICE, "")])
    body = get("/api/attendance/stats")
    assert (body["total"], body["present"], body["unreported"]) == (3, 1, 1)
    counts = {s["status_name"]: s["count"] for s in body["stats"]}
    assert counts == {"מחלה": 1, "משרד": 1, "לא דווח": 1}
    departments = get("/api/attendance/stats/comparison")["all_levels"]["departments"]
    assert sum(d["present_count"] for d in departments) == 1
