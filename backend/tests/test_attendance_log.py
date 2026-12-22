"""Updating one employee's status saves it for each day of the range."""
from datetime import date
from unittest.mock import MagicMock, patch

import pytest
from flask_jwt_extended import create_access_token

from app import create_app
from app.modules.workforce import routes

STATUSES = [("s-office", "AVAILABLE", "משרד"), ("s-sick", "SICK", "מחלה"), ("s-train", "TRAINING", "קורס")]


class Cursor:
    def __init__(self, saved):
        self.saved = saved

    def __enter__(self): return self
    def __exit__(self, *_): return False

    def execute(self, sql, params=None):
        self.sql = sql
        if "INSERT INTO workforce.employee_daily_schedule" in sql:
            self.saved.append((params[2], params[4], params[5], params[6]))

    def fetchall(self):
        return STATUSES if "schedule_statuses" in self.sql else []

    def fetchone(self):
        if "core.tenants" in self.sql:
            return ("t1",)
        if "workforce.employees" in self.sql:
            return (1,)
        return None


@pytest.fixture
def post():
    app = create_app()
    saved = []
    conn = MagicMock()
    conn.cursor.side_effect = lambda: Cursor(saved)
    db = MagicMock()
    db.return_value.__enter__.return_value = conn
    db.return_value.__exit__.return_value = False
    with app.app_context():
        token = create_access_token("u1")
    with patch.object(routes, "get_db_connection", db):
        client = app.test_client()
        yield lambda body: client.post("/api/attendance/log", json=body, headers={"Authorization": f"Bearer {token}"}), saved, conn


def test_saves_the_status_for_every_day_of_the_range(post):
    send, saved, conn = post
    r = send({"employee_id": "e1", "status_type_id": "SICK", "start_date": "2026-12-22", "end_date": "2026-12-24", "note": "חום"})
    assert r.status_code == 200 and r.get_json()["data"]["days"] == 3
    assert saved == [("e1", date(2026, 12, d), "s-sick", "חום") for d in (22, 23, 24)]
    conn.commit.assert_called_once()


def test_settings_ids_map_to_schedule_statuses(post):
    send, saved, _ = post
    send({"employee_id": "e1", "status_type_id": "COURSE", "start_date": "2026-12-22"})
    assert saved == [("e1", date(2026, 12, 22), "s-train", "")]


@pytest.mark.parametrize("body", [
    {"employee_id": "e1"},
    {"employee_id": "e1", "status_type_id": "NOPE"},
    {"employee_id": "e1", "status_type_id": "SICK", "start_date": "2026-12-24", "end_date": "2026-12-22"},
    {"employee_id": "e1", "status_type_id": "SICK", "start_date": "bad"},
])
def test_rejects_bad_requests_and_saves_nothing(post, body):
    send, saved, _ = post
    r = send(body)
    assert r.status_code == 400 and r.get_json()["success"] is False
    assert saved == []
